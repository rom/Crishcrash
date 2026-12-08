package config

import (
	"io"
	"strings"
	"testing"
)

func noEnv(string) (string, bool) { return "", false }

func load(t *testing.T, args ...string) *Config {
	t.Helper()
	cfg, _, err := Load(args, noEnv, io.Discard)
	if err != nil {
		t.Fatalf("Load(%v): %v", args, err)
	}
	return cfg
}

func TestShippedConfigIsValid(t *testing.T) {
	cfg := load(t, "-config", "../../../configs/arcade.json")
	if len(cfg.Games) != 10 {
		t.Fatalf("want 10 games, got %d", len(cfg.Games))
	}
	for _, g := range cfg.Games {
		if g.HighScores == nil || len(g.HighScores.Paths) == 0 {
			t.Errorf("%s: no high score source", g.ID)
		}
		if len(g.Keys) == 0 {
			t.Errorf("%s: no key mapping", g.ID)
		}
		if g.Source == nil || g.Source.Repo == "" {
			t.Errorf("%s: no build source", g.ID)
		}
	}
}

func TestFlagsOverrideFile(t *testing.T) {
	cfg := load(t, "-config", "../../../configs/arcade.json", "-port", "9000", "-base-port", "9001", "-log-level", "debug")
	if cfg.Port != 9000 || cfg.Routing.BasePort != 9001 || cfg.LogLevel != "debug" {
		t.Fatalf("flags not applied: port=%d base=%d level=%s", cfg.Port, cfg.Routing.BasePort, cfg.LogLevel)
	}
	if got := cfg.GamePort(2); got != 9003 {
		t.Fatalf("GamePort(2) = %d, want 9003", got)
	}
}

func TestEnvOverride(t *testing.T) {
	env := func(k string) (string, bool) {
		if k == "ARCADE_PORT" {
			return "7000", true
		}
		return "", false
	}
	cfg, _, err := Load([]string{"-config", "../../../configs/arcade.json"}, env, io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Port != 7000 {
		t.Fatalf("ARCADE_PORT ignored: %d", cfg.Port)
	}
}

func validConfig() *Config {
	c := Default()
	c.Games = []Game{
		{ID: "one", Title: "One", Mode: "managed", Command: "one", HealthPath: "/"},
		{ID: "two", Title: "Two", Mode: "external", Upstream: "127.0.0.1:9999", HealthPath: "/"},
	}
	return c
}

func TestValidate(t *testing.T) {
	if err := validConfig().Validate(); err != nil {
		t.Fatalf("valid config rejected: %v", err)
	}
	cases := map[string]func(c *Config){
		"duplicate id":        func(c *Config) { c.Games[1].ID = "one" },
		"bad id":              func(c *Config) { c.Games[0].ID = "../etc" },
		"bad color":           func(c *Config) { c.Games[0].Color = "red" },
		"cover with path":     func(c *Config) { c.Games[0].Cover = "../x.jpg" },
		"overlapping ports":   func(c *Config) { c.Routing.BasePort = c.Port },
		"bad routing":         func(c *Config) { c.Routing.Mode = "magic" },
		"subdomain no domain": func(c *Config) { c.Routing.Mode = "subdomain" },
		"tls without files":   func(c *Config) { c.TLS.Enabled = true },
		"external no port":    func(c *Config) { c.Games[1].Upstream = "localhost" },
		"no command":          func(c *Config) { c.Games[0].Command = "" },
		"command escapes":     func(c *Config) { c.Games[0].Command = "../two/one" },
		"absolute command":    func(c *Config) { c.Games[0].Command = "/bin/sh" },
		"bad address":         func(c *Config) { c.Address = "example.com" },
		"no games":            func(c *Config) { c.Games = nil },
	}
	for name, mutate := range cases {
		c := validConfig()
		mutate(c)
		if err := c.Validate(); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}

func TestUnknownFieldsRejected(t *testing.T) {
	_, _, err := Load([]string{"-config", "testdata/unknown.json"}, noEnv, io.Discard)
	if err == nil || !strings.Contains(err.Error(), "unknown field") {
		t.Fatalf("want unknown field error, got %v", err)
	}
}

func TestOriginsPortRouting(t *testing.T) {
	c := validConfig()
	if got := c.LauncherOrigin("arcade.lan:8080"); got != "http://arcade.lan:8080" {
		t.Errorf("launcher origin %q", got)
	}
	if got := c.GameOrigin(1, "arcade.lan:8080"); got != "http://arcade.lan:8082" {
		t.Errorf("game origin %q", got)
	}
	if !c.HostAllowed("anything.example:8080") {
		t.Errorf("port routing without publicHost must accept any host")
	}
	c.PublicHost = "arcade.example.com"
	if c.HostAllowed("evil.example:8080") {
		t.Errorf("foreign host accepted with publicHost set")
	}
	for _, h := range []string{"arcade.example.com", "ARCADE.example.com:8080", "localhost:8080", "127.0.0.1", "[::1]:8080"} {
		if !c.HostAllowed(h) {
			t.Errorf("%s refused", h)
		}
	}
	if c.HostAllowed("") {
		t.Errorf("empty host accepted")
	}
}

func TestOriginsSubdomainRouting(t *testing.T) {
	c := validConfig()
	c.Routing.Mode = "subdomain"
	c.Routing.Domain = "arcade.example.com"
	c.TLS.Enabled = true
	c.Port = 443
	if got := c.GameOrigin(0, "x"); got != "https://one.arcade.example.com" {
		t.Errorf("game origin %q", got)
	}
	if got := c.LauncherOrigin("x"); got != "https://arcade.example.com" {
		t.Errorf("launcher origin %q", got)
	}
	if i := c.GameForHost("two.arcade.example.com:443"); i != 1 {
		t.Errorf("GameForHost = %d, want 1", i)
	}
	if i := c.GameForHost("arcade.example.com"); i != -1 {
		t.Errorf("launcher host mapped to game %d", i)
	}
	if i := c.GameForHost("one.evil.com"); i != -1 {
		t.Errorf("foreign host mapped to game %d", i)
	}
	if c.HostAllowed("arcade.example.com.evil.com") {
		t.Errorf("suffix trick accepted")
	}
}
