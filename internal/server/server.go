// Package server serves the Cat Conflict web client and its small JSON API:
// the client configuration and the high score tables. The game itself runs
// entirely in the browser.
package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"mime"
	"net"
	"net/http"
	"net/netip"
	"strconv"
	"strings"
	"time"

	"github.com/rom/catconflict/internal/config"
	"github.com/rom/catconflict/internal/rules"
	"github.com/rom/catconflict/internal/store"
)

// Version is set at build time.
var Version = "dev"

// MaxBody is the largest JSON request body accepted.
const MaxBody = 4 << 10

// DefaultTop and MaxTop bound the "limit" of GET /api/scores.
const (
	DefaultTop = 10
	MaxTop     = 50
)

// apiMethods are the methods of each API path, for 405 answers.
var apiMethods = map[string]string{"/api/config": "GET, HEAD", "/api/scores": "GET, HEAD, POST"}

// Server is the HTTP application.
type Server struct {
	cfg     config.Config
	log     *slog.Logger
	static  *assets
	store   *store.Store
	limiter *limiter // every API request
	scores  *limiter // score submissions
	proxies []netip.Prefix
	csp     string
	mux     *http.ServeMux
}

// New builds the server. static is the web client (embedded or a
// directory); dev disables long-lived caching (for -static-dir).
func New(cfg config.Config, static fs.FS, dev bool, st *store.Store, log *slog.Logger) (*Server, error) {
	if err := cfg.Validate(); err != nil {
		return nil, err
	}
	proxies, err := cfg.ProxyPrefixes()
	if err != nil {
		return nil, err
	}
	s := &Server{cfg: cfg, log: log, static: newAssets(static, dev), store: st, proxies: proxies,
		limiter: newLimiter(cfg.RateLimit, cfg.RateLimit*4),
		scores:  newLimiter(cfg.ScoreRateLimit/60, float64(cfg.ScoreBurst))}
	fa := strings.TrimSpace(cfg.FrameAncestors)
	if fa == "" {
		fa = "'none'"
	}
	s.csp = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; " +
		"connect-src 'self'; media-src 'self' blob: data:; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; " +
		"form-action 'self'; frame-ancestors " + fa

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		io.WriteString(w, "ok\n")
	})
	mux.HandleFunc("GET /api/config", s.api(s.handleConfig))
	mux.HandleFunc("GET /api/scores", s.api(s.handleScores))
	mux.HandleFunc("POST /api/scores", s.api(s.handleSubmit))
	mux.HandleFunc("/api/", func(w http.ResponseWriter, r *http.Request) {
		if allow, ok := apiMethods[r.URL.Path]; ok {
			w.Header().Set("Allow", allow)
			writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
			return
		}
		writeErr(w, http.StatusNotFound, "no such API")
	})
	mux.HandleFunc("/healthz", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Allow", "GET, HEAD")
		writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
	})
	mux.Handle("/", s.static)
	s.mux = mux
	return s, nil
}

// Handler returns the root handler with the security middleware.
func (s *Server) Handler() http.Handler {
	return s.securityHeaders(s.mux)
}

// Janitor forgets idle rate limiter buckets until stop is closed.
func (s *Server) Janitor(stop <-chan struct{}) {
	t := time.NewTicker(time.Minute)
	defer t.Stop()
	for {
		select {
		case <-stop:
			return
		case <-t.C:
			s.limiter.sweep()
			s.scores.sweep()
		}
	}
}

// permissionsPolicy denies every powerful feature the game does not use.
// Gamepads, full screen, autoplay of music and the screen wake lock (demo
// mode on a TV) stay available to the game's own origin.
const permissionsPolicy = "accelerometer=(), camera=(), display-capture=(), geolocation=(), gyroscope=(), hid=(), " +
	"magnetometer=(), microphone=(), midi=(), payment=(), publickey-credentials-get=(), serial=(), usb=(), " +
	"xr-spatial-tracking=(), autoplay=(self), fullscreen=(self), gamepad=(self), screen-wake-lock=(self)"

func (s *Server) securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Content-Security-Policy", s.csp)
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Cross-Origin-Resource-Policy", "same-origin")
		h.Set("Cross-Origin-Opener-Policy", "same-origin")
		h.Set("Permissions-Policy", permissionsPolicy)
		// No X-Frame-Options: the arcade launcher frames the game, and CSP
		// frame-ancestors (which it rewrites to its own origin) decides.
		if s.cfg.TLS() {
			h.Set("Strict-Transport-Security", "max-age=31536000")
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead && r.Method != http.MethodPost {
			h.Set("Allow", "GET, HEAD, POST")
			writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
			return
		}
		next.ServeHTTP(w, r)
	})
}

// clientIP returns the address of the client, honouring X-Forwarded-For
// only from trusted proxies.
func (s *Server) clientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	addr, err := netip.ParseAddr(host)
	if err != nil {
		return host
	}
	addr = addr.Unmap()
	trusted := func(a netip.Addr) bool {
		for _, p := range s.proxies {
			if p.Contains(a) {
				return true
			}
		}
		return false
	}
	if !trusted(addr) {
		return addr.String()
	}
	// walk X-Forwarded-For from the right, skipping trusted proxies
	parts := strings.Split(strings.Join(r.Header.Values("X-Forwarded-For"), ","), ",")
	for i := len(parts) - 1; i >= 0; i-- {
		a, err := netip.ParseAddr(strings.TrimSpace(parts[i]))
		if err != nil {
			break
		}
		a = a.Unmap()
		if !trusted(a) {
			return a.String()
		}
		addr = a
	}
	return addr.String()
}

type apiFunc func(w http.ResponseWriter, r *http.Request) (any, error)

type httpError struct {
	code int
	msg  string
}

func (e *httpError) Error() string { return e.msg }

func badRequest(format string, a ...any) error {
	return &httpError{http.StatusBadRequest, fmt.Sprintf(format, a...)}
}

// api wraps a JSON handler with rate limiting, CSRF checks and errors.
func (s *Server) api(fn apiFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		if !s.limiter.allow(s.clientIP(r)) {
			w.Header().Set("Retry-After", "1")
			writeErr(w, http.StatusTooManyRequests, "slow down")
			return
		}
		if r.Method == http.MethodPost {
			ct, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
			if ct != "application/json" {
				writeErr(w, http.StatusUnsupportedMediaType, "JSON expected")
				return
			}
			if !sameOrigin(r) {
				writeErr(w, http.StatusForbidden, "cross-origin request refused")
				return
			}
			r.Body = http.MaxBytesReader(w, r.Body, MaxBody)
		}
		v, err := fn(w, r)
		if err != nil {
			var he *httpError
			if errors.As(err, &he) {
				if he.code == http.StatusTooManyRequests {
					w.Header().Set("Retry-After", "10")
				}
				writeErr(w, he.code, he.msg)
				return
			}
			s.log.Error("api", "path", r.URL.Path, "err", err)
			writeErr(w, http.StatusInternalServerError, "internal error")
			return
		}
		writeJSON(w, http.StatusOK, v)
	}
}

// sameOrigin rejects browser requests sent from other sites: an Origin
// header, when present, must name this host, and Sec-Fetch-Site (sent by
// all current browsers) must not say cross-site.
func sameOrigin(r *http.Request) bool {
	if site := r.Header.Get("Sec-Fetch-Site"); site != "" && site != "same-origin" && site != "none" {
		return false
	}
	o := r.Header.Get("Origin")
	if o == "" {
		return true // not a browser, or a same-origin GET-like request
	}
	i := strings.Index(o, "://")
	return i >= 0 && strings.EqualFold(o[i+3:], r.Host)
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, code int, msg string) {
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, code, map[string]any{"ok": false, "error": msg})
}

// decode reads exactly one JSON object with known fields only.
func decode(r *http.Request, v any) error {
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		var mbe *http.MaxBytesError
		if errors.As(err, &mbe) {
			return &httpError{http.StatusRequestEntityTooLarge, "request too large"}
		}
		return badRequest("bad request: %v", err)
	}
	if _, err := dec.Token(); err != io.EOF {
		return badRequest("bad request: data after the JSON object")
	}
	return nil
}

// ---------------------------------------------------------------------------
// API

// ClientConfig is the answer of GET /api/config.
type ClientConfig struct {
	Title             string   `json:"title"`
	Version           string   `json:"version"`
	DefaultDifficulty string   `json:"defaultDifficulty"`
	DemoIdle          int      `json:"demoIdle"`
	UnlockAllLevels   bool     `json:"unlockAllLevels"`
	MusicVolume       int      `json:"musicVolume"`
	SFXVolume         int      `json:"sfxVolume"`
	DefaultTheme      string   `json:"defaultTheme"`
	DefaultLanguage   string   `json:"defaultLanguage"`
	Languages         []string `json:"languages"`
	ExitURL           string   `json:"exitUrl"`
	AllowScores       bool     `json:"allowScores"`
	MOTD              string   `json:"motd"`
	Difficulties      []string `json:"difficulties"`
	Clans             []string `json:"clans"`
	Themes            []string `json:"themes"`
	MaxLevel          int      `json:"maxLevel"`
	MaxNameLength     int      `json:"maxNameLength"`
}

func (s *Server) clientConfig() ClientConfig {
	c := s.cfg
	return ClientConfig{Title: c.Title, Version: Version, DefaultDifficulty: c.DefaultDifficulty, DemoIdle: c.DemoIdle,
		UnlockAllLevels: c.UnlockAllLevels, MusicVolume: c.MusicVolume, SFXVolume: c.SFXVolume,
		DefaultTheme: c.DefaultTheme, DefaultLanguage: c.DefaultLanguage, Languages: rules.Languages, ExitURL: c.ExitURL, AllowScores: c.AllowScores, MOTD: c.MOTD,
		Difficulties: rules.DifficultyIDs(), Clans: rules.Clans, Themes: rules.Themes,
		MaxLevel: rules.MaxLevel, MaxNameLength: store.MaxNameLen}
}

func (s *Server) handleConfig(w http.ResponseWriter, r *http.Request) (any, error) {
	return s.clientConfig(), nil
}

// ScoreList is the answer of GET /api/scores.
type ScoreList struct {
	Difficulty string        `json:"difficulty"`
	Entries    []store.Entry `json:"entries"`
}

func (s *Server) handleScores(w http.ResponseWriter, r *http.Request) (any, error) {
	q := r.URL.Query()
	d := q.Get("difficulty")
	if d == "" {
		d = "all"
	}
	if _, ok := rules.FindDifficulty(d); !ok && d != "all" {
		return nil, badRequest("unknown difficulty")
	}
	n := DefaultTop
	if v := q.Get("limit"); v != "" {
		var err error
		if n, err = strconv.Atoi(v); err != nil || n < 1 {
			return nil, badRequest("limit must be a positive number")
		}
		n = min(n, MaxTop)
	}
	return ScoreList{Difficulty: d, Entries: s.store.Top(d, n)}, nil
}

// Submission is the body of POST /api/scores.
type Submission struct {
	Name        string `json:"name"`
	Score       int64  `json:"score"`
	Level       int    `json:"level"`
	Difficulty  string `json:"difficulty"`
	Clan        string `json:"clan"`
	Stars       int    `json:"stars"`
	DurationSec int    `json:"durationSec"`
	Demo        bool   `json:"demo"`
}

// SubmitResult is the answer of POST /api/scores.
type SubmitResult struct {
	OK         bool          `json:"ok"`
	Rank       int           `json:"rank"` // 1-based in its difficulty, 0 = not kept
	Difficulty string        `json:"difficulty"`
	Entries    []store.Entry `json:"entries"` // top 10 of that difficulty
}

// validate checks a submission and returns the entry to store.
func (sub Submission) validate() (store.Entry, error) {
	if sub.Demo {
		return store.Entry{}, badRequest("demo games do not enter the top list")
	}
	name, err := store.CleanName(sub.Name)
	if err != nil {
		return store.Entry{}, badRequest("%s", err.Error())
	}
	d, ok := rules.FindDifficulty(sub.Difficulty)
	if !ok {
		return store.Entry{}, badRequest("unknown difficulty")
	}
	if sub.Level < 1 || sub.Level > rules.MaxLevel {
		return store.Entry{}, badRequest("level must be 1-%d", rules.MaxLevel)
	}
	if sub.Score < 0 || sub.Score > d.MaxScore(sub.Level) {
		return store.Entry{}, badRequest("implausible score")
	}
	if sub.Clan != "" && !rules.ValidClan(sub.Clan) {
		sub.Clan = ""
	}
	if sub.Stars < 0 || sub.Stars > rules.MaxStars {
		return store.Entry{}, badRequest("stars must be 0-%d", rules.MaxStars)
	}
	if sub.DurationSec < 0 || sub.DurationSec > rules.MaxDurationSec {
		return store.Entry{}, badRequest("durationSec must be 0-%d", rules.MaxDurationSec)
	}
	return store.Entry{Name: name, Score: sub.Score, Level: sub.Level, Difficulty: d.ID, Clan: sub.Clan,
		Stars: sub.Stars, DurationSec: sub.DurationSec, Date: time.Now().UTC()}, nil
}

func (s *Server) handleSubmit(w http.ResponseWriter, r *http.Request) (any, error) {
	if !s.cfg.AllowScores {
		return nil, &httpError{http.StatusForbidden, "this server does not accept new scores"}
	}
	ip := s.clientIP(r)
	if !s.scores.allow(ip) {
		return nil, &httpError{http.StatusTooManyRequests, "too many scores, please wait a moment"}
	}
	var sub Submission
	if err := decode(r, &sub); err != nil {
		return nil, err
	}
	e, err := sub.validate()
	if err != nil {
		return nil, err
	}
	rank, err := s.store.Add(e)
	if err != nil {
		return nil, err
	}
	s.log.Info("score", "name", e.Name, "score", e.Score, "level", e.Level, "difficulty", e.Difficulty, "rank", rank, "ip", ip)
	return SubmitResult{OK: true, Rank: rank, Difficulty: e.Difficulty, Entries: s.store.Top(e.Difficulty, DefaultTop)}, nil
}
