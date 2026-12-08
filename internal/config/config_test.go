package config

import (
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func env(m map[string]string) func(string) (string, bool) {
	return func(k string) (string, bool) { v, ok := m[k]; return v, ok }
}

func TestDefaultsValid(t *testing.T) {
	if err := Default().Validate(); err != nil {
		t.Fatal(err)
	}
}

func TestPrecedence(t *testing.T) {
	dir := t.TempDir()
	f := filepath.Join(dir, "c.json")
	if err := os.WriteFile(f, []byte(`{"port": 9000, "logLevel": "debug", "game": {"motd": "file"}, "readTimeout": "3s"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	cfg, _, err := Load([]string{"-config", f, "-port", "9100"},
		env(map[string]string{"CRISHCRASH_PORT": "9050", "CRISHCRASH_MOTD": "env"}), io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Port != 9100 {
		t.Errorf("flag should win: port=%d", cfg.Port)
	}
	if cfg.Game.Motd != "env" {
		t.Errorf("env should beat file: motd=%q", cfg.Game.Motd)
	}
	if cfg.LogLevel != "debug" {
		t.Errorf("file should beat default: %q", cfg.LogLevel)
	}
	if cfg.ReadTimeout.Duration != 3*time.Second {
		t.Errorf("duration from file: %v", cfg.ReadTimeout)
	}
}

func TestConfigFromEnvAndEqualsSyntax(t *testing.T) {
	dir := t.TempDir()
	f := filepath.Join(dir, "c.json")
	_ = os.WriteFile(f, []byte(`{"port": 7000}`), 0o600)
	cfg, _, err := Load([]string{"--config=" + f, "--tls=false"}, env(map[string]string{}), io.Discard)
	if err != nil || cfg.Port != 7000 {
		t.Fatalf("cfg=%v err=%v", cfg, err)
	}
	cfg, _, err = Load(nil, env(map[string]string{"CRISHCRASH_CONFIG": f}), io.Discard)
	if err != nil || cfg.Port != 7000 {
		t.Fatalf("env config: cfg=%v err=%v", cfg, err)
	}
}

func TestUnknownKeyRejected(t *testing.T) {
	f := filepath.Join(t.TempDir(), "c.json")
	_ = os.WriteFile(f, []byte(`{"prot": 1}`), 0o600)
	if _, _, err := Load([]string{"-config", f}, env(nil), io.Discard); err == nil {
		t.Fatal("expected error for unknown key")
	}
}

func TestValidate(t *testing.T) {
	c := Default()
	c.Port = 70000
	c.TLS.Enabled = true
	c.Game.DefaultDifficulty = "impossible"
	err := c.Validate()
	if err == nil {
		t.Fatal("expected errors")
	}
	for _, want := range []string{"port", "certFile", "defaultDifficulty"} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("missing %q in %v", want, err)
		}
	}
}

func TestAddr(t *testing.T) {
	c := Default()
	c.Listen = "::1"
	c.Port = 443
	if c.Addr() != "[::1]:443" {
		t.Fatal(c.Addr())
	}
}
