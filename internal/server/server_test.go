package server

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/rom/catconflict/internal/config"
	"github.com/rom/catconflict/internal/store"
)

var bigJS = "// " + strings.Repeat("meow meow purr hiss ", 200) + "\nexport const x = 1;\n"

func testFS() fstest.MapFS {
	return fstest.MapFS{
		"index.html":           {Data: []byte("<!DOCTYPE html><title>Cat Conflict</title>")},
		"js/main.js":           {Data: []byte(bigJS)},
		"js/tiny.mjs":          {Data: []byte("export {}")},
		"css/game.css":         {Data: []byte("body{}")},
		"favicon.svg":          {Data: []byte("<svg/>")},
		"manifest.webmanifest": {Data: []byte("{}")},
		"fonts/a.woff2":        {Data: []byte("wOF2")},
		"audio/song.ogg":       {Data: []byte("OggS0123456789")},
		"embed.go":             {Data: []byte("package web")},
		".secret":              {Data: []byte("x")},
	}
}

func newTestServer(t *testing.T, mod func(*config.Config)) (*httptest.Server, *Server) {
	t.Helper()
	cfg := config.Default()
	cfg.DataDir = t.TempDir()
	cfg.RateLimit = 10000
	cfg.ScoreRateLimit = 10000
	cfg.ScoreBurst = 1000
	if mod != nil {
		mod(&cfg)
	}
	quiet := slog.New(slog.NewTextHandler(io.Discard, nil))
	st, err := store.Open(cfg.DataDir, cfg.MaxScores, quiet)
	if err != nil {
		t.Fatal(err)
	}
	s, err := New(cfg, testFS(), false, st, quiet)
	if err != nil {
		t.Fatal(err)
	}
	ts := httptest.NewServer(s.Handler())
	t.Cleanup(ts.Close)
	return ts, s
}

func postRaw(t *testing.T, ts *httptest.Server, path, ctype, origin, body string) (int, map[string]any) {
	t.Helper()
	req, _ := http.NewRequest("POST", ts.URL+path, strings.NewReader(body))
	if ctype != "" {
		req.Header.Set("Content-Type", ctype)
	}
	if origin != "" {
		req.Header.Set("Origin", origin)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	var out map[string]any
	json.NewDecoder(res.Body).Decode(&out)
	return res.StatusCode, out
}

func post(t *testing.T, ts *httptest.Server, body any) (int, map[string]any) {
	t.Helper()
	b, _ := json.Marshal(body)
	return postRaw(t, ts, "/api/scores", "application/json", ts.URL, string(b))
}

func get(t *testing.T, ts *httptest.Server, path string, v any) *http.Response {
	t.Helper()
	res, err := http.Get(ts.URL + path)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if v != nil {
		if err := json.NewDecoder(res.Body).Decode(v); err != nil {
			t.Fatalf("%s: %v", path, err)
		}
	} else {
		io.Copy(io.Discard, res.Body)
	}
	return res
}

func sub(name string, score int64, level int, diff string) map[string]any {
	return map[string]any{"name": name, "score": score, "level": level, "difficulty": diff,
		"clan": "ginger", "stars": 3, "durationSec": 120, "demo": false}
}

func TestHealthAndHeaders(t *testing.T) {
	ts, _ := newTestServer(t, nil)
	res, err := http.Get(ts.URL + "/healthz")
	if err != nil || res.StatusCode != 200 {
		t.Fatalf("healthz: %v %v", err, res)
	}
	b, _ := io.ReadAll(res.Body)
	if strings.TrimSpace(string(b)) != "ok" {
		t.Errorf("healthz body %q", b)
	}
	res = get(t, ts, "/", nil)
	want := map[string]string{
		"X-Content-Type-Options":       "nosniff",
		"Referrer-Policy":              "no-referrer",
		"Cross-Origin-Opener-Policy":   "same-origin",
		"Cross-Origin-Resource-Policy": "same-origin",
	}
	for h, v := range want {
		if got := res.Header.Get(h); got != v {
			t.Errorf("%s = %q, want %q", h, got, v)
		}
	}
	csp := res.Header.Get("Content-Security-Policy")
	for _, d := range []string{"default-src 'self'", "script-src 'self';", "frame-ancestors 'self'", "object-src 'none'",
		"base-uri 'none'", "media-src 'self' blob: data:", "worker-src 'self' blob:"} {
		if !strings.Contains(csp, d) {
			t.Errorf("CSP lacks %q: %s", d, csp)
		}
	}
	pp := res.Header.Get("Permissions-Policy")
	for _, d := range []string{"camera=()", "microphone=()", "geolocation=()", "gamepad=(self)", "fullscreen=(self)", "autoplay=(self)"} {
		if !strings.Contains(pp, d) {
			t.Errorf("Permissions-Policy lacks %q: %s", d, pp)
		}
	}
	if res.Header.Get("X-Frame-Options") != "" {
		t.Error("X-Frame-Options would stop the arcade launcher from framing the game")
	}
	if res.Header.Get("Strict-Transport-Security") != "" {
		t.Error("HSTS without TLS")
	}
}

func TestFrameAncestorsConfigurable(t *testing.T) {
	ts, _ := newTestServer(t, func(c *config.Config) { c.FrameAncestors = "'self' https://arcade.example" })
	res := get(t, ts, "/healthz", nil)
	if !strings.HasSuffix(res.Header.Get("Content-Security-Policy"), "frame-ancestors 'self' https://arcade.example") {
		t.Errorf("CSP: %s", res.Header.Get("Content-Security-Policy"))
	}
}

func TestMethods(t *testing.T) {
	ts, _ := newTestServer(t, nil)
	cases := []struct {
		method, path string
		want         int
	}{
		{"PUT", "/api/scores", 405},
		{"DELETE", "/", 405},
		{"OPTIONS", "/api/config", 405},
		{"POST", "/api/config", 405},
		{"POST", "/", 405},
		{"POST", "/healthz", 405},
		{"HEAD", "/", 200},
		{"HEAD", "/api/config", 200},
		{"GET", "/api/nope", 404},
	}
	for _, c := range cases {
		req, _ := http.NewRequest(c.method, ts.URL+c.path, strings.NewReader("{}"))
		req.Header.Set("Content-Type", "application/json")
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode != c.want {
			t.Errorf("%s %s: %d, want %d", c.method, c.path, res.StatusCode, c.want)
		}
		if c.want == 405 && res.Header.Get("Allow") == "" {
			t.Errorf("%s %s: 405 without Allow", c.method, c.path)
		}
	}
}

func TestConfigEndpoint(t *testing.T) {
	ts, _ := newTestServer(t, func(c *config.Config) {
		c.MOTD = "Free catnip on level 7!"
		c.ExitURL = "https://example.org/"
		c.DefaultDifficulty = "hard"
		c.DemoIdle = 0
		c.UnlockAllLevels = true
		c.DefaultTheme = "candy"
		c.DefaultLanguage = "sv"
	})
	var cc map[string]any
	res := get(t, ts, "/api/config", &cc)
	if res.Header.Get("Cache-Control") != "no-store" {
		t.Errorf("cache-control %q", res.Header.Get("Cache-Control"))
	}
	for _, k := range []string{"title", "version", "defaultDifficulty", "demoIdle", "unlockAllLevels", "musicVolume",
		"sfxVolume", "defaultTheme", "defaultLanguage", "languages", "exitUrl", "allowScores", "motd", "difficulties"} {
		if _, ok := cc[k]; !ok {
			t.Errorf("config lacks %q", k)
		}
	}
	if cc["title"] != "Cat Conflict" || cc["defaultDifficulty"] != "hard" || cc["demoIdle"] != 0.0 ||
		cc["unlockAllLevels"] != true || cc["musicVolume"] != 70.0 || cc["sfxVolume"] != 80.0 ||
		cc["defaultTheme"] != "candy" || cc["defaultLanguage"] != "sv" || cc["exitUrl"] != "https://example.org/" || cc["allowScores"] != true ||
		cc["motd"] != "Free catnip on level 7!" {
		t.Errorf("config: %v", cc)
	}
	if d := fmt.Sprint(cc["difficulties"]); d != "[super-easy easy normal hard super-hard insane]" {
		t.Errorf("difficulties %s", d)
	}
}

func TestScoresFlow(t *testing.T) {
	ts, _ := newTestServer(t, nil)
	var list ScoreList
	get(t, ts, "/api/scores", &list)
	if list.Difficulty != "all" || list.Entries == nil || len(list.Entries) != 0 {
		t.Fatalf("empty list: %+v", list)
	}

	code, r := post(t, ts, sub("Whiskers", 5000, 3, "normal"))
	if code != 200 || r["ok"] != true || r["rank"] != 1.0 || r["difficulty"] != "normal" {
		t.Fatalf("submit: %d %v", code, r)
	}
	post(t, ts, sub("Mittens", 9000, 3, "normal"))
	post(t, ts, sub("Tom", 100000, 5, "insane"))
	code, r = post(t, ts, map[string]any{"name": " Zoë\u200b  the\tCat ", "score": 7000, "level": 2, "difficulty": "normal"})
	if code != 200 || r["rank"] != 2.0 {
		t.Fatalf("submit: %d %v", code, r)
	}
	entries := r["entries"].([]any)
	if len(entries) != 3 {
		t.Fatalf("entries %v", entries)
	}
	second := entries[1].(map[string]any)
	if second["name"] != "Zoë the Cat" || second["clan"] != "" || second["stars"] != 0.0 {
		t.Errorf("cleaned entry %v", second)
	}

	get(t, ts, "/api/scores?difficulty=all", &list)
	if len(list.Entries) != 4 || list.Entries[0].Name != "Tom" || list.Entries[1].Name != "Mittens" {
		t.Fatalf("all: %+v", list.Entries)
	}
	var raw map[string]any
	get(t, ts, "/api/scores?difficulty=normal&limit=1", &raw)
	es := raw["entries"].([]any)
	if raw["difficulty"] != "normal" || len(es) != 1 {
		t.Fatalf("normal limit 1: %v", raw)
	}
	e := es[0].(map[string]any)
	for _, k := range []string{"name", "score", "level", "difficulty", "clan", "stars", "date"} {
		if _, ok := e[k]; !ok {
			t.Errorf("entry lacks %q: %v", k, e)
		}
	}
	if e["name"] != "Mittens" || e["clan"] != "ginger" || e["stars"] != 3.0 || e["level"] != 3.0 {
		t.Errorf("entry %v", e)
	}
	get(t, ts, "/api/scores?difficulty=easy", &list)
	if len(list.Entries) != 0 {
		t.Errorf("easy: %+v", list)
	}

	for _, q := range []string{"difficulty=godlike", "limit=abc", "limit=0", "limit=-3"} {
		if res := get(t, ts, "/api/scores?"+q, nil); res.StatusCode != 400 {
			t.Errorf("%s: %d", q, res.StatusCode)
		}
	}
	if res := get(t, ts, "/api/scores?limit=500", &list); res.StatusCode != 200 {
		t.Errorf("large limit should be capped, got %d", res.StatusCode)
	}
}

func TestLimitCappedAt50(t *testing.T) {
	ts, _ := newTestServer(t, nil)
	for i := 0; i < 60; i++ {
		if code, r := post(t, ts, sub(fmt.Sprintf("Cat %d", i), int64(i), 1, "easy")); code != 200 {
			t.Fatalf("%d %v", code, r)
		}
	}
	var list ScoreList
	get(t, ts, "/api/scores?difficulty=all&limit=500", &list)
	if len(list.Entries) != MaxTop {
		t.Errorf("%d entries", len(list.Entries))
	}
	get(t, ts, "/api/scores?difficulty=easy", &list)
	if len(list.Entries) != DefaultTop || list.Entries[0].Score != 59 {
		t.Errorf("default limit: %d entries, first %+v", len(list.Entries), list.Entries[0])
	}
}

func TestSubmitValidation(t *testing.T) {
	ts, _ := newTestServer(t, nil)
	ok := sub("Felix", 1, 1, "normal")
	with := func(k string, v any) map[string]any {
		m := map[string]any{}
		for a, b := range ok {
			m[a] = b
		}
		if v == nil {
			delete(m, k)
		} else {
			m[k] = v
		}
		return m
	}
	bad := map[string]map[string]any{
		"demo":              with("demo", true),
		"empty name":        with("name", "   "),
		"long name":         with("name", "Seventeen chars!!"),
		"html name":         with("name", "<img src=x>"),
		"level 0":           with("level", 0),
		"level 41":          with("level", 41),
		"no level":          with("level", nil),
		"difficulty":        with("difficulty", "nightmare"),
		"no difficulty":     with("difficulty", nil),
		"negative score":    with("score", -1),
		"fractional score":  with("score", 1.5),
		"string score":      with("score", "100"),
		"stars":             with("stars", 121),
		"negative stars":    with("stars", -1),
		"duration":          with("durationSec", 86401),
		"negative duration": with("durationSec", -1),
		"unknown field":     with("cheat", true),
		"score too high":    with("score", 60001),
	}
	for what, body := range bad {
		if code, r := post(t, ts, body); code != 400 {
			t.Errorf("%s: %d %v", what, code, r)
		}
	}
	// score caps per difficulty: level * 60000 * multiplier
	caps := map[string]int64{"super-easy": 30000, "easy": 45000, "normal": 60000, "hard": 90000, "super-hard": 120000, "insane": 180000}
	for d, max := range caps {
		if code, r := post(t, ts, sub("Cap", max, 1, d)); code != 200 {
			t.Errorf("%s at cap %d: %d %v", d, max, code, r)
		}
		if code, _ := post(t, ts, sub("Cap", max+1, 1, d)); code != 400 {
			t.Errorf("%s above cap accepted", d)
		}
	}
	if code, _ := post(t, ts, sub("Lvl40", 40*180000, 40, "insane")); code != 200 {
		t.Error("level 40 insane max refused")
	}
	// unknown clan is dropped, not an error
	code, r := post(t, ts, with("clan", "lion"))
	if code != 200 {
		t.Errorf("unknown clan: %d %v", code, r)
	}

	// malformed bodies
	for what, body := range map[string]string{
		"not json":      "name=x",
		"two objects":   `{"name":"a","score":1,"level":1,"difficulty":"easy"}{}`,
		"trailing junk": `{"name":"a","score":1,"level":1,"difficulty":"easy"} x`,
		"array":         `[]`,
	} {
		if code, _ := postRaw(t, ts, "/api/scores", "application/json", "", body); code != 400 {
			t.Errorf("%s: %d", what, code)
		}
	}
	huge := `{"name":"` + strings.Repeat("a", 5000) + `","score":1,"level":1,"difficulty":"easy"}`
	if code, _ := postRaw(t, ts, "/api/scores", "application/json", "", huge); code != http.StatusRequestEntityTooLarge {
		t.Errorf("5 KB body: %d", code)
	}
	if code, _ := postRaw(t, ts, "/api/scores", "application/json; charset=utf-8", "", `{"name":"Charset","score":1,"level":1,"difficulty":"easy"}`); code != 200 {
		t.Errorf("charset parameter: %d", code)
	}
}

func TestCrossOriginAndContentType(t *testing.T) {
	ts, _ := newTestServer(t, nil)
	body := `{"name":"a","score":1,"level":1,"difficulty":"easy"}`
	if code, _ := postRaw(t, ts, "/api/scores", "application/json", "https://evil.example", body); code != http.StatusForbidden {
		t.Errorf("cross-origin POST: %d", code)
	}
	if code, _ := postRaw(t, ts, "/api/scores", "application/json", "null", body); code != http.StatusForbidden {
		t.Errorf("Origin null: %d", code)
	}
	if code, _ := postRaw(t, ts, "/api/scores", "text/plain", ts.URL, body); code != http.StatusUnsupportedMediaType {
		t.Errorf("text/plain POST: %d", code)
	}
	if code, _ := postRaw(t, ts, "/api/scores", "", ts.URL, body); code != http.StatusUnsupportedMediaType {
		t.Errorf("no content type: %d", code)
	}
	req, _ := http.NewRequest("POST", ts.URL+"/api/scores", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Sec-Fetch-Site", "cross-site")
	res, _ := http.DefaultClient.Do(req)
	if res.StatusCode != http.StatusForbidden {
		t.Errorf("Sec-Fetch-Site cross-site: %d", res.StatusCode)
	}
	// no Origin at all (curl, the arcade launcher's own tests): allowed
	if code, _ := postRaw(t, ts, "/api/scores", "application/json", "", body); code != 200 {
		t.Errorf("POST without Origin: %d", code)
	}
}

func TestScoresDisabled(t *testing.T) {
	ts, _ := newTestServer(t, func(c *config.Config) { c.AllowScores = false })
	if code, _ := post(t, ts, sub("Nope", 1, 1, "easy")); code != http.StatusForbidden {
		t.Errorf("submit with allowScores=false: %d", code)
	}
	var cc ClientConfig
	get(t, ts, "/api/config", &cc)
	if cc.AllowScores {
		t.Error("config says scores are allowed")
	}
}

func TestScoreRateLimit(t *testing.T) {
	ts, _ := newTestServer(t, func(c *config.Config) { c.ScoreRateLimit = 6; c.ScoreBurst = 3 })
	for i := 0; i < 3; i++ {
		if code, r := post(t, ts, sub("Speedy", int64(i), 1, "easy")); code != 200 {
			t.Fatalf("submission %d: %d %v", i, code, r)
		}
	}
	b, _ := json.Marshal(sub("Speedy", 9, 1, "easy"))
	req, _ := http.NewRequest("POST", ts.URL+"/api/scores", bytes.NewReader(b))
	req.Header.Set("Content-Type", "application/json")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != http.StatusTooManyRequests || res.Header.Get("Retry-After") == "" {
		t.Errorf("4th quick submission: %d retry-after %q", res.StatusCode, res.Header.Get("Retry-After"))
	}
	// reading the list is not limited by the submission limiter
	if res := get(t, ts, "/api/scores", nil); res.StatusCode != 200 {
		t.Errorf("GET after limit: %d", res.StatusCode)
	}
}

func TestClientIP(t *testing.T) {
	_, s := newTestServer(t, func(c *config.Config) { c.TrustedProxies = "127.0.0.1/32,::1/128" })
	cases := []struct {
		remote, xff, want string
	}{
		{"127.0.0.1:5000", "203.0.113.9", "203.0.113.9"},
		{"127.0.0.1:5000", "198.51.100.1, 203.0.113.9", "203.0.113.9"},
		{"127.0.0.1:5000", "203.0.113.9, 127.0.0.1", "203.0.113.9"},
		{"127.0.0.1:5000", "", "127.0.0.1"},
		{"[::1]:5000", "2001:db8::1", "2001:db8::1"},
		{"192.0.2.7:5000", "203.0.113.9", "192.0.2.7"}, // untrusted: header ignored
		{"127.0.0.1:5000", "garbage", "127.0.0.1"},
	}
	for _, c := range cases {
		r := httptest.NewRequest("GET", "/", nil)
		r.RemoteAddr = c.remote
		if c.xff != "" {
			r.Header.Set("X-Forwarded-For", c.xff)
		}
		if got := s.clientIP(r); got != c.want {
			t.Errorf("%s / %q: %s, want %s", c.remote, c.xff, got, c.want)
		}
	}
}

func TestStaticFiles(t *testing.T) {
	ts, _ := newTestServer(t, nil)
	cases := []struct {
		path, ctype, cache string
	}{
		{"/", "text/html; charset=utf-8", "no-cache"},
		{"/index.html", "text/html; charset=utf-8", "no-cache"},
		{"/js/main.js", "text/javascript; charset=utf-8", "no-cache"},
		{"/js/tiny.mjs", "text/javascript; charset=utf-8", "no-cache"},
		{"/css/game.css", "text/css; charset=utf-8", "no-cache"},
		{"/favicon.svg", "image/svg+xml", "public, max-age=3600"},
		{"/manifest.webmanifest", "application/manifest+json", "no-cache"},
		{"/fonts/a.woff2", "font/woff2", "public, max-age=3600"},
		{"/audio/song.ogg", "audio/ogg", "public, max-age=3600"},
	}
	for _, c := range cases {
		res := get(t, ts, c.path, nil)
		if res.StatusCode != 200 || res.Header.Get("Content-Type") != c.ctype || res.Header.Get("Cache-Control") != c.cache {
			t.Errorf("%s: %d %q %q", c.path, res.StatusCode, res.Header.Get("Content-Type"), res.Header.Get("Cache-Control"))
		}
		if res.Header.Get("ETag") == "" {
			t.Errorf("%s: no ETag", c.path)
		}
	}
	for _, p := range []string{"/embed.go", "/.secret", "/js", "/js/", "/nope.js", "/../etc/passwd", "/%2e%2e/x"} {
		if res := get(t, ts, p, nil); res.StatusCode != 404 {
			t.Errorf("%s: %d", p, res.StatusCode)
		}
	}

	// conditional request
	res := get(t, ts, "/css/game.css", nil)
	req, _ := http.NewRequest("GET", ts.URL+"/css/game.css", nil)
	req.Header.Set("If-None-Match", res.Header.Get("ETag"))
	res2, _ := http.DefaultClient.Do(req)
	res2.Body.Close()
	if res2.StatusCode != http.StatusNotModified {
		t.Errorf("If-None-Match: %d", res2.StatusCode)
	}

	// range request (Safari needs them for audio)
	req, _ = http.NewRequest("GET", ts.URL+"/audio/song.ogg", nil)
	req.Header.Set("Range", "bytes=0-3")
	res3, _ := http.DefaultClient.Do(req)
	b, _ := io.ReadAll(res3.Body)
	res3.Body.Close()
	if res3.StatusCode != http.StatusPartialContent || string(b) != "OggS" {
		t.Errorf("range: %d %q", res3.StatusCode, b)
	}
}

func TestGzip(t *testing.T) {
	ts, _ := newTestServer(t, nil)
	tr := &http.Transport{DisableCompression: true}
	cl := &http.Client{Transport: tr}
	req, _ := http.NewRequest("GET", ts.URL+"/js/main.js", nil)
	req.Header.Set("Accept-Encoding", "gzip, br")
	res, err := cl.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if res.Header.Get("Content-Encoding") != "gzip" || res.Header.Get("Vary") != "Accept-Encoding" {
		t.Fatalf("not compressed: %v", res.Header)
	}
	zr, err := gzip.NewReader(res.Body)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := io.ReadAll(zr)
	if string(b) != bigJS {
		t.Error("gzip body differs")
	}
	// gzip;q=0 and identity clients get the plain file
	req, _ = http.NewRequest("GET", ts.URL+"/js/main.js", nil)
	req.Header.Set("Accept-Encoding", "gzip;q=0")
	res2, _ := cl.Do(req)
	b, _ = io.ReadAll(res2.Body)
	res2.Body.Close()
	if res2.Header.Get("Content-Encoding") != "" || string(b) != bigJS {
		t.Error("gzip;q=0 got a compressed answer")
	}
}

func TestDevModeNoCache(t *testing.T) {
	cfg := config.Default()
	cfg.DataDir = t.TempDir()
	quiet := slog.New(slog.NewTextHandler(io.Discard, nil))
	st, _ := store.Open(cfg.DataDir, cfg.MaxScores, quiet)
	s, err := New(cfg, testFS(), true, st, quiet)
	if err != nil {
		t.Fatal(err)
	}
	rec := httptest.NewRecorder()
	s.Handler().ServeHTTP(rec, httptest.NewRequest("GET", "/fonts/a.woff2", nil))
	if rec.Code != 200 || rec.Header().Get("Cache-Control") != "no-cache" {
		t.Errorf("dev: %d %q", rec.Code, rec.Header().Get("Cache-Control"))
	}
}

func TestHSTSWithTLS(t *testing.T) {
	cfg := config.Default()
	cfg.DataDir = t.TempDir()
	cfg.TLSCert, cfg.TLSKey = "c.pem", "k.pem" // only the flag matters here
	quiet := slog.New(slog.NewTextHandler(io.Discard, nil))
	st, _ := store.Open(cfg.DataDir, cfg.MaxScores, quiet)
	s, err := New(cfg, testFS(), false, st, quiet)
	if err != nil {
		t.Fatal(err)
	}
	rec := httptest.NewRecorder()
	s.Handler().ServeHTTP(rec, httptest.NewRequest("GET", "/healthz", nil))
	if rec.Header().Get("Strict-Transport-Security") == "" {
		t.Error("no HSTS with TLS")
	}
}

func TestRedirectHandler(t *testing.T) {
	dir := t.TempDir()
	h := RedirectHandler(8443, dir)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest("GET", "http://cats.example/play?x=1", nil))
	if rec.Code != http.StatusMovedPermanently || rec.Header().Get("Location") != "https://cats.example:8443/play?x=1" {
		t.Errorf("redirect: %d %q", rec.Code, rec.Header().Get("Location"))
	}
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest("GET", "http://cats.example/.well-known/acme-challenge/../../etc", nil))
	if rec.Code == 200 {
		t.Error("ACME path traversal")
	}
}
