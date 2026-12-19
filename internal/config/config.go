// Package config loads the Cat Conflict server configuration from built-in
// defaults, an optional JSON file, CATCONFLICT_* environment variables and
// command line flags, in that order of precedence (flags win).
package config

import (
	"bytes"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"net/netip"
	"net/url"
	"os"
	"reflect"
	"sort"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/rom/catconflict/internal/rules"
)

// Config is the complete server configuration. Every field can be set in
// the JSON file (camelCase key), as an environment variable
// (CATCONFLICT_UPPER_SNAKE) and as a flag (-kebab-case).
type Config struct {
	Listen string `json:"listen" help:"address to listen on (0.0.0.0 = all IPv4, :: = all)"`
	Port   int    `json:"port" help:"TCP port of the game"`

	DataDir   string `json:"dataDir" help:"directory for scores.json (the top lists)"`
	StaticDir string `json:"staticDir" help:"serve the web client from this directory instead of the embedded copy (development)"`

	TLSCert          string `json:"tlsCert" help:"TLS certificate (PEM, full chain); enables HTTPS together with tlsKey"`
	TLSKey           string `json:"tlsKey" help:"TLS private key (PEM)"`
	HTTPRedirectPort int    `json:"httpRedirectPort" help:"with TLS: plain HTTP port that redirects to HTTPS and serves ACME challenges (0 = off)"`
	ACMEWebroot      string `json:"acmeWebroot" help:"directory served at /.well-known/acme-challenge/ on the redirect port (certbot --webroot)"`

	TrustedProxies string `json:"trustedProxies" help:"comma or space separated IPs/CIDRs of reverse proxies whose X-Forwarded-For is trusted (e.g. the arcade launcher: 127.0.0.1/32,::1/128)"`
	FrameAncestors string `json:"frameAncestors" help:"space separated origins allowed to frame the game (CSP frame-ancestors); the arcade launcher rewrites it for itself"`

	LogLevel  string `json:"logLevel" help:"debug, info, warn or error"`
	LogFormat string `json:"logFormat" help:"text or json"`

	RateLimit      float64 `json:"rateLimit" help:"API requests per second allowed per client address (burst = 4x)"`
	ScoreRateLimit float64 `json:"scoreRateLimit" help:"score submissions per minute allowed per client address"`
	ScoreBurst     int     `json:"scoreBurst" help:"score submissions a client may send in a quick burst"`
	MaxScores      int     `json:"maxScores" help:"high score entries kept per difficulty"`
	AllowScores    bool    `json:"allowScores" help:"accept new high score submissions (false = top lists are read-only)"`

	Title             string `json:"title" help:"name of the game shown in the browser and on the title screen"`
	MOTD              string `json:"motd" help:"short message shown on the title screen (max 200 characters)"`
	DefaultDifficulty string `json:"defaultDifficulty" help:"preselected difficulty: super-easy, easy, normal, hard, super-hard or insane"`
	DemoIdle          int    `json:"demoIdle" help:"seconds of idle on the title screen before the demo starts (0 = never)"`
	UnlockAllLevels   bool   `json:"unlockAllLevels" help:"all 40 levels can be played without winning the ones before"`
	MusicVolume       int    `json:"musicVolume" help:"default music volume, 0-100"`
	SFXVolume         int    `json:"sfxVolume" help:"default sound effects volume, 0-100"`
	DefaultTheme      string `json:"defaultTheme" help:"default colour theme: classic, midnight, candy, desert, jungle or high-contrast"`
	DefaultLanguage   string `json:"defaultLanguage" help:"language for players whose browser prefers none we have: auto (browser, then English), en or sv"`
	ExitURL           string `json:"exitUrl" help:"where Quit goes when the game is not running inside the arcade launcher (empty = no Quit button)"`

	Sandbox       bool   `json:"sandbox" help:"confine the process (master switch for the options below)"`
	SandboxStrict bool   `json:"sandboxStrict" help:"refuse to start if any sandbox mechanism cannot be applied"`
	Landlock      bool   `json:"landlock" help:"restrict file system and network access with Landlock"`
	Seccomp       bool   `json:"seccomp" help:"install a seccomp filter against dangerous system calls"`
	DropCaps      bool   `json:"dropCaps" help:"drop all Linux capabilities after the listeners are open"`
	NoNewPrivs    bool   `json:"noNewPrivs" help:"set no_new_privs"`
	User          string `json:"user" help:"when started as root: switch to this user after opening the listeners"`
	Group         string `json:"group" help:"group for -user (default: the user's primary group)"`
}

// Default returns the built-in defaults.
func Default() Config {
	return Config{
		Listen: "0.0.0.0", Port: 8080, DataDir: "data",
		FrameAncestors: "'self'",
		LogLevel:       "info", LogFormat: "text",
		RateLimit: 20, ScoreRateLimit: 6, ScoreBurst: 3, MaxScores: 100, AllowScores: true,
		Title: "Cat Conflict", DefaultDifficulty: "normal", DemoIdle: 45,
		MusicVolume: 70, SFXVolume: 80, DefaultTheme: "classic", DefaultLanguage: "auto",
		Sandbox: true, Landlock: true, Seccomp: true, DropCaps: true, NoNewPrivs: true,
	}
}

// Options describe how Load was called.
type Options struct {
	CheckOnly   bool
	PrintConfig bool
	Version     bool
	ConfigPath  string
}

// kebab converts "unlockAllLevels" to "unlock-all-levels".
func kebab(s string) string {
	var b strings.Builder
	for i, r := range s {
		if r >= 'A' && r <= 'Z' {
			if i > 0 {
				b.WriteByte('-')
			}
			b.WriteRune(r + 'a' - 'A')
		} else {
			b.WriteRune(r)
		}
	}
	return b.String()
}

type field struct {
	key  string // json key
	help string
	v    reflect.Value
}

func fields(c *Config) []field {
	rv := reflect.ValueOf(c).Elem()
	rt := rv.Type()
	var out []field
	for i := 0; i < rt.NumField(); i++ {
		f := rt.Field(i)
		out = append(out, field{key: strings.Split(f.Tag.Get("json"), ",")[0], help: f.Tag.Get("help"), v: rv.Field(i)})
	}
	return out
}

// EnvName is the environment variable for a JSON key.
func EnvName(key string) string {
	return "CATCONFLICT_" + strings.ToUpper(strings.ReplaceAll(kebab(key), "-", "_"))
}

func setString(v reflect.Value, s string) error {
	switch p := v.Addr().Interface().(type) {
	case *string:
		*p = s
	case *int:
		n, err := strconv.Atoi(s)
		if err != nil {
			return err
		}
		*p = n
	case *int64:
		n, err := strconv.ParseInt(s, 10, 64)
		if err != nil {
			return err
		}
		*p = n
	case *float64:
		n, err := strconv.ParseFloat(s, 64)
		if err != nil {
			return err
		}
		*p = n
	case *bool:
		b, err := strconv.ParseBool(s)
		if err != nil {
			return err
		}
		*p = b
	default:
		return fmt.Errorf("unsupported type %T", p)
	}
	return nil
}

// Load builds the configuration from args (without the program name) and
// the environment.
func Load(args []string, env func(string) (string, bool), stderr io.Writer) (Config, Options, error) {
	cfg := Default()
	var opt Options

	fs := flag.NewFlagSet("catconflict", flag.ContinueOnError)
	fs.SetOutput(stderr)
	fs.StringVar(&opt.ConfigPath, "config", "", "JSON configuration file")
	fs.BoolVar(&opt.CheckOnly, "check-config", false, "validate the configuration and exit")
	fs.BoolVar(&opt.PrintConfig, "print-config", false, "print the effective configuration as JSON and exit")
	fs.BoolVar(&opt.Version, "version", false, "print the version and exit")

	// Flags write into a scratch copy so that we can apply them last.
	var flagCfg Config = cfg
	flagFields := fields(&flagCfg)
	for _, f := range flagFields {
		name := kebab(f.key)
		help := f.help + " (env " + EnvName(f.key) + ")"
		switch p := f.v.Addr().Interface().(type) {
		case *string:
			fs.StringVar(p, name, *p, help)
		case *int:
			fs.IntVar(p, name, *p, help)
		case *int64:
			fs.Int64Var(p, name, *p, help)
		case *float64:
			fs.Float64Var(p, name, *p, help)
		case *bool:
			fs.BoolVar(p, name, *p, help)
		}
	}
	fs.Usage = func() {
		fmt.Fprintf(fs.Output(), "Usage: catconflict [flags]\n\nSettings are read from the defaults, then -config FILE (JSON), then\nCATCONFLICT_* environment variables, then flags.\n\n")
		fs.PrintDefaults()
	}
	if err := fs.Parse(args); err != nil {
		return cfg, opt, err
	}
	if fs.NArg() > 0 {
		return cfg, opt, fmt.Errorf("unexpected argument %q", fs.Arg(0))
	}
	if opt.ConfigPath == "" {
		if v, ok := env("CATCONFLICT_CONFIG"); ok {
			opt.ConfigPath = v
		}
	}

	// 1. file
	if opt.ConfigPath != "" {
		b, err := os.ReadFile(opt.ConfigPath)
		if err != nil {
			return cfg, opt, err
		}
		dec := json.NewDecoder(bytes.NewReader(stripComments(b)))
		dec.DisallowUnknownFields()
		if err := dec.Decode(&cfg); err != nil {
			return cfg, opt, fmt.Errorf("%s: %w", opt.ConfigPath, err)
		}
	}
	// 2. environment
	for _, f := range fields(&cfg) {
		if v, ok := env(EnvName(f.key)); ok {
			if err := setString(f.v, v); err != nil {
				return cfg, opt, fmt.Errorf("%s: %w", EnvName(f.key), err)
			}
		}
	}
	// 3. flags that were given explicitly
	set := map[string]bool{}
	fs.Visit(func(f *flag.Flag) { set[f.Name] = true })
	dst := fields(&cfg)
	for i, f := range flagFields {
		if set[kebab(f.key)] {
			dst[i].v.Set(f.v)
		}
	}
	return cfg, opt, cfg.Validate()
}

// stripComments removes // line comments outside strings, so the example
// configuration can be documented.
func stripComments(b []byte) []byte {
	var out []byte
	inStr, esc := false, false
	for i := 0; i < len(b); i++ {
		c := b[i]
		if inStr {
			out = append(out, c)
			switch {
			case esc:
				esc = false
			case c == '\\':
				esc = true
			case c == '"':
				inStr = false
			}
			continue
		}
		if c == '"' {
			inStr = true
		}
		if c == '/' && i+1 < len(b) && b[i+1] == '/' {
			for i < len(b) && b[i] != '\n' {
				i++
			}
			out = append(out, '\n')
			continue
		}
		out = append(out, c)
	}
	return out
}

// MaxMOTD is the longest message of the day, in characters.
const MaxMOTD = 200

func oneOf(name, v string, list []string) error {
	for _, x := range list {
		if x == v {
			return nil
		}
	}
	return fmt.Errorf("%s must be one of %s, not %q", name, strings.Join(list, ", "), v)
}

// plainText reports whether s is valid UTF-8 without control, format
// (bidi, zero-width) or line/paragraph separator characters.
func plainText(s string) bool {
	if !utf8.ValidString(s) {
		return false
	}
	for _, r := range s {
		if unicode.IsControl(r) || unicode.Is(unicode.Cf, r) || unicode.Is(unicode.Zl, r) || unicode.Is(unicode.Zp, r) {
			return false
		}
	}
	return true
}

// Validate checks the configuration.
func (c *Config) Validate() error {
	var errs []error
	add := func(err error) {
		if err != nil {
			errs = append(errs, err)
		}
	}
	if c.Port < 1 || c.Port > 65535 {
		add(errors.New("port must be 1-65535"))
	}
	if c.Listen != "" && net.ParseIP(c.Listen) == nil && c.Listen != "localhost" {
		add(fmt.Errorf("listen must be an IP address, not %q", c.Listen))
	}
	if (c.TLSCert == "") != (c.TLSKey == "") {
		add(errors.New("tlsCert and tlsKey must be given together"))
	}
	if c.HTTPRedirectPort < 0 || c.HTTPRedirectPort > 65535 || (c.HTTPRedirectPort != 0 && c.HTTPRedirectPort == c.Port) {
		add(errors.New("httpRedirectPort must be 0 or a different port"))
	}
	if c.HTTPRedirectPort != 0 && c.TLSCert == "" {
		add(errors.New("httpRedirectPort needs TLS"))
	}
	if c.DataDir == "" {
		add(errors.New("dataDir must be set"))
	}
	if _, err := c.ProxyPrefixes(); err != nil {
		add(err)
	}
	for _, o := range strings.Fields(c.FrameAncestors) {
		if strings.ContainsAny(o, ";,\"") || !plainText(o) {
			add(fmt.Errorf("frameAncestors: bad source %q", o))
		}
	}
	if err := checkExitURL(c.ExitURL); err != nil {
		add(err)
	}
	if c.LogLevel != "debug" && c.LogLevel != "info" && c.LogLevel != "warn" && c.LogLevel != "error" {
		add(errors.New("logLevel must be debug, info, warn or error"))
	}
	if c.LogFormat != "text" && c.LogFormat != "json" {
		add(errors.New("logFormat must be text or json"))
	}
	if c.RateLimit <= 0 {
		add(errors.New("rateLimit must be > 0"))
	}
	if c.ScoreRateLimit <= 0 || c.ScoreBurst < 1 {
		add(errors.New("scoreRateLimit must be > 0 and scoreBurst >= 1"))
	}
	if c.MaxScores < 10 || c.MaxScores > 100000 {
		add(errors.New("maxScores must be 10-100000"))
	}
	if n := utf8.RuneCountInString(c.Title); n < 1 || n > 64 || !plainText(c.Title) {
		add(errors.New("title must be 1-64 printable characters"))
	}
	if utf8.RuneCountInString(c.MOTD) > MaxMOTD || !plainText(c.MOTD) {
		add(fmt.Errorf("motd must be at most %d printable characters on one line", MaxMOTD))
	}
	add(oneOf("defaultDifficulty", c.DefaultDifficulty, rules.DifficultyIDs()))
	add(oneOf("defaultTheme", c.DefaultTheme, rules.Themes))
	add(oneOf("defaultLanguage", c.DefaultLanguage, append([]string{"auto"}, rules.Languages...)))
	if c.DemoIdle < 0 || c.DemoIdle > 3600 {
		add(errors.New("demoIdle must be 0-3600 seconds (0 = no demo)"))
	}
	if c.MusicVolume < 0 || c.MusicVolume > 100 || c.SFXVolume < 0 || c.SFXVolume > 100 {
		add(errors.New("musicVolume and sfxVolume must be 0-100"))
	}
	if c.Group != "" && c.User == "" {
		add(errors.New("group needs user"))
	}
	return errors.Join(errs...)
}

// checkExitURL accepts "", an absolute http(s) URL or an absolute path on
// this origin.
func checkExitURL(s string) error {
	if s == "" {
		return nil
	}
	bad := errors.New("exitUrl must be an http(s) URL or an absolute path")
	if !plainText(s) || strings.ContainsAny(s, " \t\\") || len(s) > 2048 {
		return bad
	}
	if strings.HasPrefix(s, "/") {
		if strings.HasPrefix(s, "//") {
			return bad // scheme-relative: another host
		}
		return nil
	}
	u, err := url.Parse(s)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || u.User != nil {
		return bad
	}
	return nil
}

// ProxyPrefixes parses TrustedProxies: CIDRs or single addresses, separated
// by commas and/or spaces (the arcade launcher passes "127.0.0.1/32,::1/128").
func (c *Config) ProxyPrefixes() ([]netip.Prefix, error) {
	var out []netip.Prefix
	for _, s := range strings.FieldsFunc(c.TrustedProxies, func(r rune) bool { return r == ',' || r == ' ' || r == '\t' }) {
		if !strings.Contains(s, "/") {
			a, err := netip.ParseAddr(s)
			if err != nil {
				return nil, fmt.Errorf("trustedProxies: %w", err)
			}
			a = a.Unmap()
			out = append(out, netip.PrefixFrom(a, a.BitLen()))
			continue
		}
		p, err := netip.ParsePrefix(s)
		if err != nil {
			return nil, fmt.Errorf("trustedProxies: %w", err)
		}
		out = append(out, p.Masked())
	}
	return out, nil
}

// TLS reports whether HTTPS is configured.
func (c *Config) TLS() bool { return c.TLSCert != "" }

// Keys lists all configuration keys with their help, for documentation:
// "jsonKey<TAB>-flag<TAB>ENV_NAME<TAB>help".
func Keys() []string {
	c := Default()
	var out []string
	for _, f := range fields(&c) {
		out = append(out, fmt.Sprintf("%s\t-%s\t%s\t%s", f.key, kebab(f.key), EnvName(f.key), f.help))
	}
	sort.Strings(out)
	return out
}
