// Command arcade is the arcade launcher: it starts and supervises the game
// servers, serves every game on its own origin through a reverse proxy, and
// serves the shared launcher UI (menu, hall of fame, chat, who is online,
// input settings).
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"mime"
	"net"
	"net/url"
	"os"
	"os/signal"
	"os/user"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/rom/crishcrash/arcade/web"
	"github.com/rom/crishcrash/internal/arcade/config"
	"github.com/rom/crishcrash/internal/arcade/gateway"
	"github.com/rom/crishcrash/internal/arcade/halloffame"
	"github.com/rom/crishcrash/internal/arcade/hub"
	"github.com/rom/crishcrash/internal/arcade/server"
	"github.com/rom/crishcrash/internal/arcade/spawn"
	"github.com/rom/crishcrash/internal/arcade/supervisor"
	"github.com/rom/crishcrash/internal/sandbox"
)

func main() {
	if len(os.Args) > 1 && os.Args[1] == spawn.Subcommand {
		spawn.Main() // sandbox helper; never returns
	}
	if err := run(); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			os.Exit(0)
		}
		fmt.Fprintln(os.Stderr, "arcade:", err)
		os.Exit(1)
	}
}

func run() error {
	cfg, opts, err := config.Load(os.Args[1:], os.LookupEnv, os.Stderr)
	if err != nil {
		return err
	}
	if opts.Version {
		fmt.Println("arcade", server.Version)
		return nil
	}
	if opts.ListBuild {
		return listBuild(cfg)
	}
	if err := cfg.Validate(); err != nil {
		return fmt.Errorf("invalid configuration:\n%w", err)
	}
	if opts.PrintConfig {
		c := *cfg
		if c.Access.Passphrase != "" {
			c.Access.Passphrase = "********"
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

	passphrase := cfg.Access.Passphrase
	if cfg.Access.PassphraseFile != "" {
		if passphrase, err = server.ReadSecretFile(cfg.Access.PassphraseFile); err != nil {
			return fmt.Errorf("passphrase: %w", err)
		}
	}
	adminToken, err := server.ReadSecretFile(cfg.Access.AdminTokenFile)
	if err != nil {
		return fmt.Errorf("admin token: %w", err)
	}
	if adminToken != "" && len(adminToken) < 24 {
		return errors.New("admin token must be at least 24 characters")
	}

	// --- state directories (created before the sandbox locks paths) ------
	owner := sandboxOwner(cfg, log)
	mk := func(p string) error {
		if err := os.MkdirAll(p, 0o700); err != nil {
			return err
		}
		if owner != nil {
			return os.Lchown(p, owner[0], owner[1])
		}
		return nil
	}
	if err := mk(cfg.DataDir); err != nil {
		return fmt.Errorf("data dir: %w", err)
	}
	if err := mk(filepath.Join(cfg.DataDir, "games")); err != nil {
		return err
	}
	for _, g := range cfg.Games {
		if err := mk(cfg.GameDataDir(g.ID)); err != nil {
			return err
		}
	}

	self, err := os.Executable()
	if err != nil {
		return err
	}
	self, _ = filepath.EvalSymlinks(self)
	devNull, err := os.Open(os.DevNull)
	if err != nil {
		return err
	}

	var ui = web.FS()
	if cfg.StaticDir != "" {
		ui = os.DirFS(cfg.StaticDir)
	}
	bridgeJS, err := web.Bridge()
	if err != nil {
		return err
	}
	if cfg.StaticDir != "" {
		if b, err := os.ReadFile(filepath.Join(cfg.StaticDir, "bridge", "bridge.js")); err == nil {
			bridgeJS = b
		}
	}

	// Warm up lazily loaded tables before the sandbox hides their files.
	_ = mime.TypeByExtension(".html")
	_ = time.Now().Local().String()

	// --- core components -----------------------------------------------------
	h := hub.New(hub.Options{
		Dir: cfg.DataDir, History: cfg.Chat.History, MaxLength: cfg.Chat.MaxLength,
		PerMinute: cfg.Chat.PerMinute, MaxStreams: cfg.Chat.MaxStreams, MaxSessions: cfg.Access.MaxSessions,
		SessionTTL: cfg.Access.SessionTTL.Duration, Reserved: cfg.Access.ReservedNames,
		PersistChat: cfg.Chat.PersistToDisk, Log: log.With("component", "hub"),
	})
	sup := supervisor.New(cfg, self, devNull, log.With("component", "supervisor"))

	var sources []halloffame.Source
	for _, g := range cfg.Games {
		if g.Disabled || g.HighScores == nil {
			continue
		}
		pg, _ := sup.Game(g.ID)
		host := ""
		if cfg.PublicHost != "" {
			host = cfg.PublicHost
		}
		sources = append(sources, halloffame.Source{
			ID: g.ID, Title: g.Title, Spec: *g.HighScores, Host: host,
			Upstream: func() (string, bool) { return pg.Upstream(), pg.IsRunning() },
		})
	}
	hof := halloffame.New(cfg.DataDir, cfg.Scores.KeepPerGame, cfg.Scores.PollInterval.Duration, sources, log.With("component", "halloffame"))
	hof.OnRecord(func(game, title string, e halloffame.Entry) {
		h.System(fmt.Sprintf("🏆 %s set a new arcade record in %s: %s", e.Name, title, groupThousands(e.Score)), game)
	})
	hof.OnUpdate(func() { h.Publish(hub.Event{Type: "scores", Data: nil}) })
	sup.OnChange(func(st supervisor.Status) { h.Publish(hub.Event{Type: "game", Data: st}) })

	srv, err := server.New(server.Options{
		Config: cfg, UI: ui, Hub: h, HoF: hof, Supervisor: sup, Log: log,
		Passphrase: passphrase, AdminToken: adminToken,
	})
	if err != nil {
		return err
	}
	gws := make([]*gateway.Handler, len(cfg.Games))
	for i, g := range cfg.Games {
		if pg, ok := sup.Game(g.ID); ok {
			gws[i] = gateway.New(cfg, i, pg, bridgeJS, server.CookieName(cfg), log.With("component", "gateway"))
		}
	}
	srv.SetGateways(gws)

	// --- listeners (while we may still hold CAP_NET_BIND_SERVICE) --------
	var ls server.Listeners
	var bindPorts []int
	listen := func(addr string) (net.Listener, error) {
		ln, err := net.Listen("tcp", addr)
		if err != nil {
			return nil, fmt.Errorf("listen %s: %w", addr, err)
		}
		bindPorts = append(bindPorts, ln.Addr().(*net.TCPAddr).Port)
		return ln, nil
	}
	if ls.Launcher, err = listen(cfg.Addr()); err != nil {
		return err
	}
	if cfg.TLS.Enabled && cfg.TLS.RedirectHTTPPort != 0 {
		if ls.Redirect, err = listen(cfg.RedirectAddr()); err != nil {
			return err
		}
	}
	if cfg.Routing.Mode == "port" {
		ls.Games = make([]net.Listener, len(cfg.Games))
		for i, g := range cfg.Games {
			if g.Disabled {
				continue
			}
			addr := net.JoinHostPort(cfg.Address, strconv.Itoa(cfg.GamePort(i)))
			if ls.Games[i], err = listen(addr); err != nil {
				return err
			}
		}
	}

	// --- sandbox of the launcher (a superset of every game's sandbox) -----
	if cfg.Sandbox.Enabled {
		if err := applySandbox(cfg, sup, self, bindPorts, log); err != nil {
			return err
		}
	} else {
		log.Warn("sandbox disabled by configuration")
	}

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

	sup.Start(ctx)
	go hof.Run(ctx)
	go func() { // persist hub state
		t := time.NewTicker(30 * time.Second)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
				if err := h.Save(); err != nil {
					log.Warn("saving hub state failed", "err", err)
				}
			}
		}
	}()

	log.Info("arcade listening", "version", server.Version, "addr", ls.Launcher.Addr().String(),
		"origin", cfg.LauncherOrigin(cfg.Addr()), "routing", cfg.Routing.Mode, "games", len(cfg.Games))

	err = srv.Serve(ctx, ls)
	stop()
	sctx, cancel := context.WithTimeout(context.Background(), cfg.ShutdownTimeout.Duration)
	defer cancel()
	sup.Shutdown(sctx)
	if serr := h.Save(); serr != nil {
		log.Warn("saving hub state failed", "err", serr)
	}
	log.Info("arcade stopped")
	return err
}

func applySandbox(cfg *config.Config, sup *supervisor.Supervisor, self string, bindPorts []int, log *slog.Logger) error {
	ro := append([]string{}, cfg.Sandbox.ExtraReadPaths...)
	ro = append(ro, supervisor.SystemReadPaths...)
	if cfg.StaticDir != "" {
		ro = append(ro, cfg.StaticDir)
	}
	if cfg.TLS.Enabled {
		ro = append(ro, cfg.TLS.CertFile, cfg.TLS.KeyFile, filepath.Dir(cfg.TLS.CertFile), filepath.Dir(cfg.TLS.KeyFile))
	}
	if cfg.TLS.ACMEWebroot != "" {
		ro = append(ro, cfg.TLS.ACMEWebroot)
	}
	rw := []string{cfg.DataDir}
	exec := []string{self}
	var connect []int
	for i, g := range cfg.Games {
		if g.Disabled {
			continue
		}
		if g.Mode == "managed" {
			// The game inherits this domain: it must be able to bind its
			// port, read and run its files and write its data.
			bindPorts = append(bindPorts, cfg.InternalPort(i))
			connect = append(connect, cfg.InternalPort(i))
			exec = append(exec, cfg.GameDir(g.ID))
			ro = append(ro, g.ReadPaths...)
			rw = append(rw, g.WritePaths...)
		} else if _, p, err := net.SplitHostPort(g.Upstream); err == nil {
			if n, err := strconv.Atoi(p); err == nil {
				connect = append(connect, n)
			}
		}
	}
	rep, err := sandbox.Apply(sandbox.Options{
		User: cfg.Sandbox.User, Group: cfg.Sandbox.Group,
		NoNewPrivs: cfg.Sandbox.NoNewPrivs, Landlock: cfg.Sandbox.Landlock, Seccomp: cfg.Sandbox.Seccomp,
		DropCaps: cfg.Sandbox.DropCapabilities, AllowSpawn: true,
		ReadOnly: ro, ReadWrite: rw, Execute: exec, BindPorts: bindPorts, ConnectPorts: connect,
		Strict: cfg.Sandbox.Strict, Log: log,
	})
	if err != nil {
		return fmt.Errorf("sandbox: %w", err)
	}
	log.Info("sandbox active", "userSwitched", rep.UserSwitched, "noNewPrivs", rep.NoNewPrivs,
		"landlockABI", rep.LandlockABI, "capsDropped", rep.CapsDropped, "seccomp", rep.Seccomp,
		"gamesSandboxed", cfg.Sandbox.SandboxGames)
	return nil
}

// sandboxOwner returns uid/gid of the sandbox user when running as root,
// so that state directories are created with the right owner.
func sandboxOwner(cfg *config.Config, log *slog.Logger) []int {
	if os.Geteuid() != 0 || !cfg.Sandbox.Enabled || cfg.Sandbox.User == "" {
		return nil
	}
	u, err := user.Lookup(cfg.Sandbox.User)
	if err != nil {
		log.Warn("sandbox user not found", "user", cfg.Sandbox.User, "err", err)
		return nil
	}
	uid, _ := strconv.Atoi(u.Uid)
	gid, _ := strconv.Atoi(u.Gid)
	if cfg.Sandbox.Group != "" {
		if g, err := user.LookupGroup(cfg.Sandbox.Group); err == nil {
			gid, _ = strconv.Atoi(g.Gid)
		}
	}
	return []int{uid, gid}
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

func groupThousands(n int64) string {
	s := strconv.FormatInt(n, 10)
	neg := strings.HasPrefix(s, "-")
	s = strings.TrimPrefix(s, "-")
	var b strings.Builder
	for i, c := range s {
		if i > 0 && (len(s)-i)%3 == 0 {
			b.WriteByte(',')
		}
		b.WriteRune(c)
	}
	if neg {
		return "-" + b.String()
	}
	return b.String()
}

// listBuild prints one tab separated line per game for
// scripts/build-games.sh: id, repo, ref, build command, install pairs.
func listBuild(cfg *config.Config) error {
	for _, g := range cfg.Games {
		if g.Source == nil {
			continue
		}
		s := g.Source
		if strings.ContainsAny(s.Repo+s.Ref+s.Build+strings.Join(s.Install, ""), "\t\n") {
			return fmt.Errorf("game %s: source fields must not contain tabs or newlines", g.ID)
		}
		if s.Repo != "." {
			if u, err := url.Parse(s.Repo); err != nil || u.Scheme != "https" {
				return fmt.Errorf("game %s: source.repo must be an https URL or \".\"", g.ID)
			}
		}
		ref := s.Ref
		if ref == "" {
			ref = "-" // bash's read collapses empty tab separated fields
		}
		fmt.Printf("%s\t%s\t%s\t%s\t%s\n", g.ID, s.Repo, ref, s.Build, strings.Join(s.Install, " "))
	}
	return nil
}
