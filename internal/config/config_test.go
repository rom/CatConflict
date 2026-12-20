package config

import (
	"bytes"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func noEnv(string) (string, bool) { return "", false }

func TestDefaultsValid(t *testing.T) {
	c := Default()
	if err := c.Validate(); err != nil {
		t.Fatalf("defaults do not validate: %v", err)
	}
	if c.Port != 8080 || c.DefaultDifficulty != "normal" || c.DemoIdle != 45 || c.MusicVolume != 70 ||
		c.SFXVolume != 80 || c.DefaultTheme != "classic" || !c.AllowScores || c.MaxScores != 100 || c.Title != "Cat Conflict" {
		t.Errorf("unexpected defaults: %+v", c)
	}
}

func TestPrecedence(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "c.json")
	body := "{\n  // comment lines are allowed\n  \"port\": 7000,\n  \"defaultDifficulty\": \"hard\",\n  \"motd\": \"Meow // not a comment\",\n  \"musicVolume\": 10\n}\n"
	if err := os.WriteFile(path, []byte(body), 0o600); err != nil {
		t.Fatal(err)
	}
	env := func(k string) (string, bool) {
		switch k {
		case "CATCONFLICT_PORT":
			return "7100", true
		case "CATCONFLICT_DEFAULT_THEME":
			return "jungle", true
		case "CATCONFLICT_MUSIC_VOLUME":
			return "20", true
		case "CATCONFLICT_UNLOCK_ALL_LEVELS":
			return "true", true
		}
		return "", false
	}
	c, opt, err := Load([]string{"-config", path, "-port", "7200", "-sfx-volume", "5"}, env, io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	if opt.ConfigPath != path {
		t.Errorf("config path %q", opt.ConfigPath)
	}
	if c.Port != 7200 {
		t.Errorf("flag should win: port %d", c.Port)
	}
	if c.DefaultTheme != "jungle" || c.MusicVolume != 20 || !c.UnlockAllLevels {
		t.Errorf("env should apply: %+v", c)
	}
	if c.DefaultDifficulty != "hard" || c.MOTD != "Meow // not a comment" {
		t.Errorf("file values not applied: %+v", c)
	}
	if c.SFXVolume != 5 {
		t.Errorf("flag lost: sfx %d", c.SFXVolume)
	}
	if c.DemoIdle != 45 {
		t.Errorf("default lost: demoIdle %d", c.DemoIdle)
	}
}

func TestConfigPathFromEnv(t *testing.T) {
	path := filepath.Join(t.TempDir(), "c.json")
	os.WriteFile(path, []byte(`{"title": "Kitty Wars"}`), 0o600)
	env := func(k string) (string, bool) {
		if k == "CATCONFLICT_CONFIG" {
			return path, true
		}
		return "", false
	}
	c, _, err := Load(nil, env, io.Discard)
	if err != nil || c.Title != "Kitty Wars" {
		t.Fatalf("title %q err %v", c.Title, err)
	}
}

func TestUnknownKeyRejected(t *testing.T) {
	path := filepath.Join(t.TempDir(), "c.json")
	os.WriteFile(path, []byte(`{"prot": 1}`), 0o600)
	if _, _, err := Load([]string{"-config", path}, noEnv, io.Discard); err == nil {
		t.Fatal("typo in the config file was accepted")
	}
}

func TestValidation(t *testing.T) {
	bad := [][]string{
		{"-port", "0"},
		{"-port", "70000"},
		{"-listen", "example.com"},
		{"-default-difficulty", "godlike"},
		{"-default-difficulty", "superEasy"},
		{"-default-theme", "neon"},
		{"-default-language", "klingon"},
		{"-demo-idle", "-1"},
		{"-music-volume", "101"},
		{"-sfx-volume", "-5"},
		{"-max-scores", "0"},
		{"-motd", strings.Repeat("m", 201)},
		{"-motd", "line\nbreak"},
		{"-motd", "evil\u202eltr"},
		{"-title", ""},
		{"-exit-url", "javascript:alert(1)"},
		{"-exit-url", "//evil.example/"},
		{"-exit-url", "https://user@evil.example/"},
		{"-trusted-proxies", "not-a-cidr"},
		{"-frame-ancestors", "'self'; script-src *"},
		{"-tls-cert", "a.pem"},
		{"-http-redirect-port", "80"},
		{"-log-level", "loud"},
		{"-group", "games"},
		{"-rate-limit", "0"},
		{"-score-burst", "0"},
	}
	for _, args := range bad {
		if _, _, err := Load(args, noEnv, io.Discard); err == nil {
			t.Errorf("%q accepted", args)
		}
	}
	good := [][]string{
		{"-port", "9000", "-listen", "::"},
		{"-default-difficulty", "super-easy", "-default-theme", "high-contrast", "-default-language", "sv"},
		{"-demo-idle", "0", "-music-volume", "0", "-sfx-volume", "100"},
		{"-exit-url", "https://arcade.example/"},
		{"-exit-url", "/"},
		{"-motd", strings.Repeat("m", 200)},
		{"-trusted-proxies", "127.0.0.1/32,::1/128"},
		{"-trusted-proxies", "10.0.0.1 192.168.0.0/16"},
		{"-frame-ancestors", "'self' https://arcade.example"},
		{"-allow-scores=false", "-unlock-all-levels"},
	}
	for _, args := range good {
		if _, _, err := Load(args, noEnv, io.Discard); err != nil {
			t.Errorf("%q rejected: %v", args, err)
		}
	}
}

func TestUnexpectedArgument(t *testing.T) {
	if _, _, err := Load([]string{"extra"}, noEnv, io.Discard); err == nil {
		t.Error("positional argument accepted")
	}
}

func TestHelpListsEveryKey(t *testing.T) {
	var out bytes.Buffer
	Load([]string{"-h"}, noEnv, &out)
	for _, k := range []string{"-port", "-listen", "-demo-idle", "-unlock-all-levels", "-exit-url", "-motd", "CATCONFLICT_SFX_VOLUME", "-print-config", "-check-config", "-version"} {
		if !strings.Contains(out.String(), k) {
			t.Errorf("help lacks %s", k)
		}
	}
	if len(Keys()) != len(fields(&Config{})) {
		t.Error("Keys incomplete")
	}
}

func TestEnvName(t *testing.T) {
	if got := EnvName("unlockAllLevels"); got != "CATCONFLICT_UNLOCK_ALL_LEVELS" {
		t.Errorf("EnvName = %q", got)
	}
	if got := kebab("sfxVolume"); got != "sfx-volume" {
		t.Errorf("kebab = %q", got)
	}
}

func TestProxyPrefixes(t *testing.T) {
	c := Default()
	c.TrustedProxies = "127.0.0.1/32,::1/128 10.1.2.3, ::ffff:192.168.1.1"
	ps, err := c.ProxyPrefixes()
	if err != nil || len(ps) != 4 {
		t.Fatalf("%v %v", ps, err)
	}
	if ps[2].String() != "10.1.2.3/32" || ps[3].String() != "192.168.1.1/32" {
		t.Errorf("prefixes %v", ps)
	}
}
