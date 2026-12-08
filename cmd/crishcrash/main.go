// Command crishcrash serves the Crish Crash match-three game.
package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"log/slog"
	"mime"
	"net"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"github.com/rom/crishcrash/internal/config"
	"github.com/rom/crishcrash/internal/sandbox"
	"github.com/rom/crishcrash/internal/scores"
	"github.com/rom/crishcrash/internal/server"
	"github.com/rom/crishcrash/web"
)

func main() {
	if err := run(); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			os.Exit(0)
		}
		fmt.Fprintln(os.Stderr, "crishcrash:", err)
		os.Exit(1)
	}
}

func run() error {
	cfg, opts, err := config.Load(os.Args[1:], os.LookupEnv, os.Stderr)
	if err != nil {
		return err
	}
	if opts.Version {
		fmt.Println("crishcrash", server.Version)
		return nil
	}
	if err := cfg.Validate(); err != nil {
		return fmt.Errorf("invalid configuration:\n%w", err)
	}
	if opts.PrintConfig {
		c := *cfg
		if c.Game.ScoreSecret != "" {
			c.Game.ScoreSecret = "********"
		}
		enc := json.NewEncoder(os.Stdout)
		enc.SetIndent("", "  ")
		return enc.Encode(c)
	}
	if opts.CheckConfig {
		fmt.Println("configuration OK")
		return nil
	}

	log := newLogger(cfg)
	slog.SetDefault(log)

	// Persistent state.
	if err := os.MkdirAll(cfg.DataDir, 0o700); err != nil {
		return fmt.Errorf("data dir: %w", err)
	}
	secret, err := loadSecret(cfg)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(cfg.ScoresPath()), 0o700); err != nil {
		return fmt.Errorf("scores dir: %w", err)
	}
	store, err := scores.Open(cfg.ScoresPath(), cfg.Game.MaxScoresStored)
	if err != nil {
		return fmt.Errorf("opening high scores: %w", err)
	}

	var webFS fs.FS = web.FS()
	if cfg.StaticDir != "" {
		webFS = os.DirFS(cfg.StaticDir)
	}

	// Warm up lazily initialised runtime tables that read system files, so
	// that they are loaded before the sandbox hides those files.
	_ = mime.TypeByExtension(".html")
	_ = time.Now().Local().String()

	srv, err := server.New(cfg, webFS, store, secret, log)
	if err != nil {
		return err
	}

	// Open listeners while we may still hold CAP_NET_BIND_SERVICE / root.
	ln, err := net.Listen("tcp", cfg.Addr())
	if err != nil {
		return fmt.Errorf("listen %s: %w", cfg.Addr(), err)
	}
	ports := []int{ln.Addr().(*net.TCPAddr).Port}
	var rln net.Listener
	if cfg.TLS.Enabled && cfg.TLS.RedirectHTTPPort != 0 {
		rln, err = net.Listen("tcp", cfg.RedirectAddr())
		if err != nil {
			return fmt.Errorf("listen %s: %w", cfg.RedirectAddr(), err)
		}
		ports = append(ports, cfg.TLS.RedirectHTTPPort)
	}

	if cfg.Sandbox.Enabled {
		ro := append([]string{}, cfg.Sandbox.ExtraReadPaths...)
		if cfg.StaticDir != "" {
			ro = append(ro, cfg.StaticDir)
		}
		if cfg.TLS.Enabled {
			ro = append(ro, cfg.TLS.CertFile, cfg.TLS.KeyFile,
				filepath.Dir(cfg.TLS.CertFile), filepath.Dir(cfg.TLS.KeyFile))
		}
		if cfg.TLS.ACMEWebroot != "" {
			ro = append(ro, cfg.TLS.ACMEWebroot)
		}
		rep, err := sandbox.Apply(sandbox.Options{
			User:       cfg.Sandbox.User,
			Group:      cfg.Sandbox.Group,
			NoNewPrivs: cfg.Sandbox.NoNewPrivs,
			Landlock:   cfg.Sandbox.Landlock,
			Seccomp:    cfg.Sandbox.Seccomp,
			DropCaps:   cfg.Sandbox.DropCapabilities,
			ReadOnly:   ro,
			ReadWrite:  []string{cfg.DataDir, filepath.Dir(cfg.ScoresPath())},
			BindPorts:  ports,
			Strict:     cfg.Sandbox.Strict,
			Log:        log,
		})
		if err != nil {
			return fmt.Errorf("sandbox: %w", err)
		}
		log.Info("sandbox active", "userSwitched", rep.UserSwitched, "noNewPrivs", rep.NoNewPrivs,
			"landlockABI", rep.LandlockABI, "capsDropped", rep.CapsDropped, "seccomp", rep.Seccomp)
	} else {
		log.Warn("sandbox disabled by configuration")
	}

	scheme := "http"
	if cfg.TLS.Enabled {
		scheme = "https"
	}
	log.Info("crishcrash listening", "version", server.Version, "addr", ln.Addr().String(), "scheme", scheme,
		"scores", cfg.ScoresPath(), "entries", store.Len())

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	hup := make(chan os.Signal, 1)
	signal.Notify(hup, syscall.SIGHUP)
	go func() {
		for range hup {
			if c := srv.Certs(); c != nil {
				if err := c.Reload(); err != nil {
					log.Error("certificate reload failed", "err", err)
				} else {
					log.Info("certificate reloaded")
				}
			}
		}
	}()

	err = srv.Serve(ctx, ln, rln)
	log.Info("crishcrash stopped")
	return err
}

func newLogger(cfg *config.Config) *slog.Logger {
	var lvl slog.Level
	_ = lvl.UnmarshalText([]byte(strings.ToUpper(cfg.LogLevel)))
	o := &slog.HandlerOptions{Level: lvl}
	if cfg.LogFormat == "json" {
		return slog.New(slog.NewJSONHandler(os.Stderr, o))
	}
	return slog.New(slog.NewTextHandler(os.Stderr, o))
}

// loadSecret returns the configured score secret, or reads / creates a
// random one in the data directory.
func loadSecret(cfg *config.Config) ([]byte, error) {
	if cfg.Game.ScoreSecret != "" {
		return []byte(cfg.Game.ScoreSecret), nil
	}
	p := filepath.Join(cfg.DataDir, "secret.key")
	if b, err := os.ReadFile(p); err == nil {
		k, err := hex.DecodeString(strings.TrimSpace(string(b)))
		if err == nil && len(k) >= 32 {
			return k, nil
		}
		return nil, fmt.Errorf("%s: invalid secret (delete it to regenerate)", p)
	} else if !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	k := make([]byte, 32)
	if _, err := rand.Read(k); err != nil {
		return nil, err
	}
	if err := os.WriteFile(p, []byte(hex.EncodeToString(k)+"\n"), 0o600); err != nil {
		return nil, fmt.Errorf("writing %s: %w", p, err)
	}
	return k, nil
}
