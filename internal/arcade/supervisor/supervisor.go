// Package supervisor starts, watches and restarts the game servers.
//
// Every managed game runs as a child process listening on its own loopback
// port. The supervisor restarts crashed games with exponential back-off,
// stops games that have been idle (when configured) and starts them again
// on demand. External games (run by systemd or elsewhere) are only health
// checked.
package supervisor

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/rom/crishcrash/internal/arcade/config"
	"github.com/rom/crishcrash/internal/arcade/spawn"
)

// State of a game process.
type State string

// States.
const (
	Stopped  State = "stopped"  // not running (idle or not started yet)
	Starting State = "starting" // process started, waiting for health
	Running  State = "running"  // healthy
	Crashed  State = "crashed"  // exited unexpectedly, restart pending
	Failed   State = "failed"   // crash loop or missing binary; retried later
)

// Status is a snapshot of a game's process state.
type Status struct {
	ID        string    `json:"id"`
	State     State     `json:"state"`
	Mode      string    `json:"mode"`
	PID       int       `json:"pid,omitempty"`
	Since     time.Time `json:"since"`
	Restarts  int       `json:"restarts"`
	LastError string    `json:"lastError,omitempty"`
}

// Game is one supervised game.
type Game struct {
	cfg      config.Game
	upstream string // host:port
	port     int    // internal port (managed games)
	sup      *Supervisor

	mu        sync.Mutex
	state     State
	since     time.Time
	cmd       *exec.Cmd
	exited    chan struct{}
	wantUp    bool
	restarts  int
	failures  []time.Time
	lastErr   string
	lastUsed  time.Time
	ready     chan struct{} // closed when Running is reached (per start)
	logs      *ring
	healthCli *http.Client
}

// Supervisor manages all games.
type Supervisor struct {
	cfg     *config.Config
	self    string
	devNull *os.File
	log     *slog.Logger
	games   map[string]*Game
	order   []string

	ctx    context.Context
	cancel context.CancelFunc
	wg     sync.WaitGroup

	onChange func(Status)
}

// New creates the supervisor. self is the launcher's executable (used to
// run the sandbox helper); devNull is an open /dev/null used as the games'
// standard input.
func New(cfg *config.Config, self string, devNull *os.File, log *slog.Logger) *Supervisor {
	s := &Supervisor{cfg: cfg, self: self, devNull: devNull, log: log, games: map[string]*Game{}}
	for i, gc := range cfg.Games {
		if gc.Disabled {
			continue
		}
		g := &Game{
			cfg: gc, sup: s, state: Stopped, since: time.Now(), logs: newRing(300),
			healthCli: &http.Client{
				Timeout:       3 * time.Second,
				CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
				Transport:     &http.Transport{Proxy: nil, DisableKeepAlives: true},
			},
		}
		if gc.Mode == "external" {
			g.upstream = gc.Upstream
		} else {
			g.port = cfg.InternalPort(i)
			g.upstream = net.JoinHostPort("127.0.0.1", strconv.Itoa(g.port))
		}
		s.games[gc.ID] = g
		s.order = append(s.order, gc.ID)
	}
	return s
}

// OnChange registers a callback for state changes (called without locks).
func (s *Supervisor) OnChange(f func(Status)) { s.onChange = f }

// Game returns the game with the given id.
func (s *Supervisor) Game(id string) (*Game, bool) {
	g, ok := s.games[id]
	return g, ok
}

// Statuses returns all games' status in catalog order.
func (s *Supervisor) Statuses() []Status {
	out := make([]Status, 0, len(s.order))
	for _, id := range s.order {
		out = append(out, s.games[id].Status())
	}
	return out
}

// Start launches all managed games and the watchdog. It returns at once.
func (s *Supervisor) Start(ctx context.Context) {
	s.ctx, s.cancel = context.WithCancel(ctx)
	for _, id := range s.order {
		g := s.games[id]
		if g.cfg.Mode == "managed" {
			g.mu.Lock()
			g.wantUp = true
			g.lastUsed = time.Now()
			g.mu.Unlock()
			g.launch()
		} else {
			go g.checkExternal() // first health check now, not at the first tick
		}
	}
	s.wg.Add(1)
	go s.watchdog()
}

// Shutdown stops all games and waits for them (bounded by ctx).
func (s *Supervisor) Shutdown(ctx context.Context) {
	if s.cancel != nil {
		s.cancel()
	}
	var wg sync.WaitGroup
	for _, g := range s.games {
		wg.Add(1)
		go func(g *Game) { defer wg.Done(); g.stop(ctx) }(g)
	}
	wg.Wait()
	s.wg.Wait()
}

// watchdog performs health checks of external games and idle stops.
func (s *Supervisor) watchdog() {
	defer s.wg.Done()
	t := time.NewTicker(5 * time.Second)
	defer t.Stop()
	for {
		select {
		case <-s.ctx.Done():
			return
		case <-t.C:
		}
		for _, id := range s.order {
			g := s.games[id]
			if g.cfg.Mode == "external" {
				g.checkExternal()
				continue
			}
			g.mu.Lock()
			idle := g.cfg.IdleStop.Duration
			stopIt := idle > 0 && g.state == Running && time.Since(g.lastUsed) > idle
			if stopIt {
				g.wantUp = false
			}
			retry := g.wantUp && g.state == Failed && time.Since(g.since) > 2*time.Minute
			g.mu.Unlock()
			if stopIt {
				s.log.Info("stopping idle game", "game", id, "idle", idle)
				ctx, cancel := context.WithTimeout(s.ctx, 10*time.Second)
				g.stop(ctx)
				cancel()
			}
			if retry {
				s.log.Info("retrying failed game", "game", id)
				g.mu.Lock()
				g.failures = nil
				g.mu.Unlock()
				g.launch()
			}
		}
	}
}

// --- Game ------------------------------------------------------------------

// checkExternal updates an external game's state from its health check.
func (g *Game) checkExternal() {
	ok := g.healthy()
	g.mu.Lock()
	defer g.mu.Unlock()
	switch {
	case ok && g.state != Running:
		g.setState(Running, "")
	case !ok && g.state == Running:
		g.setState(Failed, "health check failed")
	case !ok && g.state == Stopped:
		g.setState(Failed, "unreachable")
	}
}

// ID returns the game id.
func (g *Game) ID() string { return g.cfg.ID }

// Upstream returns host:port of the game server.
func (g *Game) Upstream() string { return g.upstream }

// Config returns the game's configuration.
func (g *Game) Config() config.Game { return g.cfg }

// Status returns a snapshot.
func (g *Game) Status() Status {
	g.mu.Lock()
	defer g.mu.Unlock()
	st := Status{ID: g.cfg.ID, State: g.state, Mode: g.cfg.Mode, Since: g.since, Restarts: g.restarts, LastError: g.lastErr}
	if g.cmd != nil && g.cmd.Process != nil {
		st.PID = g.cmd.Process.Pid
	}
	return st
}

// Logs returns the most recent output lines of the game.
func (g *Game) Logs() []string { return g.logs.lines() }

// Touch records activity (keeps an idle-stopping game alive).
func (g *Game) Touch() {
	g.mu.Lock()
	g.lastUsed = time.Now()
	g.mu.Unlock()
}

// IsRunning reports whether the game is healthy.
func (g *Game) IsRunning() bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.state == Running
}

// Ensure starts the game if needed and waits until it is healthy or ctx
// ends.
func (g *Game) Ensure(ctx context.Context) error {
	g.mu.Lock()
	g.lastUsed = time.Now()
	if g.state == Running {
		g.mu.Unlock()
		return nil
	}
	if g.cfg.Mode == "external" {
		g.mu.Unlock()
		return errors.New("game server is not reachable")
	}
	g.wantUp = true
	needLaunch := g.state == Stopped || g.state == Failed
	if g.state == Failed {
		g.failures = nil
	}
	g.mu.Unlock()
	if needLaunch {
		g.launch()
	}
	g.mu.Lock()
	ready := g.ready
	g.mu.Unlock()
	if ready == nil {
		return errors.New("game is not starting")
	}
	select {
	case <-ready:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

// Restart stops and starts a managed game.
func (g *Game) Restart(ctx context.Context) {
	if g.cfg.Mode != "managed" {
		return
	}
	g.stop(ctx)
	g.mu.Lock()
	g.wantUp = true
	g.failures = nil
	g.mu.Unlock()
	g.launch()
}

// setState must be called with g.mu held.
func (g *Game) setState(s State, errText string) {
	if g.state == s && g.lastErr == errText {
		return
	}
	g.state = s
	g.since = time.Now()
	if errText != "" || s == Running {
		g.lastErr = errText
	}
	if s == Running && g.ready != nil {
		select {
		case <-g.ready:
		default:
			close(g.ready)
		}
	}
	if cb := g.sup.onChange; cb != nil {
		st := Status{ID: g.cfg.ID, State: g.state, Mode: g.cfg.Mode, Since: g.since, Restarts: g.restarts, LastError: g.lastErr}
		go cb(st)
	}
}

func (g *Game) expand(s string) string {
	return strings.NewReplacer(
		"{port}", strconv.Itoa(g.port),
		"{address}", "127.0.0.1",
		"{data}", g.sup.cfg.GameDataDir(g.cfg.ID),
		"{dir}", g.sup.cfg.GameDir(g.cfg.ID),
		"{id}", g.cfg.ID,
	).Replace(s)
}

// launch starts the process (if it is not running) and a goroutine that
// waits for health and for exit.
func (g *Game) launch() {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.cmd != nil || !g.wantUp {
		return
	}
	s := g.sup
	cfg := s.cfg
	if g.ready == nil || isClosed(g.ready) {
		// waiters of an earlier, crashed start keep waiting for this one
		g.ready = make(chan struct{})
	}

	if _, err := os.Stat(g.cfg.Command); err != nil {
		g.setState(Failed, "game binary missing: run scripts/build-games.sh ("+err.Error()+")")
		s.log.Error("game binary missing", "game", g.cfg.ID, "path", g.cfg.Command)
		return
	}
	dataDir := cfg.GameDataDir(g.cfg.ID)
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		g.setState(Failed, err.Error())
		return
	}

	args := []string{g.cfg.Command}
	for _, a := range g.cfg.Args {
		args = append(args, g.expand(a))
	}
	env := []string{
		"PATH=/usr/local/bin:/usr/bin:/bin",
		"HOME=" + dataDir,
		"TMPDIR=" + dataDir,
		"LANG=C.UTF-8",
	}
	if tz, ok := os.LookupEnv("TZ"); ok {
		env = append(env, "TZ="+tz)
	}
	for k, v := range g.cfg.Env {
		env = append(env, k+"="+g.expand(v))
	}

	ro := append([]string{cfg.GameDir(g.cfg.ID)}, g.cfg.ReadPaths...)
	ro = append(ro, SystemReadPaths...)
	rw := append([]string{dataDir}, g.cfg.WritePaths...)
	spec := spawn.Spec{
		Path: g.cfg.Command, Args: args, Env: env, Dir: dataDir,
		Sandbox:  cfg.Sandbox.Enabled && cfg.Sandbox.SandboxGames,
		ReadOnly: ro, ReadWrite: rw, BindPorts: []int{g.port},
		MemoryMB: cfg.Sandbox.GameMemoryMB, OpenFiles: cfg.Sandbox.GameOpenFiles,
	}
	cmd, err := spawn.Command(s.self, spec)
	if err != nil {
		g.setState(Failed, err.Error())
		return
	}
	cmd.Stdin = s.devNull
	pr, pw, err := os.Pipe()
	if err != nil {
		g.setState(Failed, err.Error())
		return
	}
	cmd.Stdout, cmd.Stderr = pw, pw
	if err := cmd.Start(); err != nil {
		pr.Close()
		pw.Close()
		g.setState(Failed, err.Error())
		s.log.Error("starting game failed", "game", g.cfg.ID, "err", err)
		return
	}
	pw.Close()
	g.cmd = cmd
	g.exited = make(chan struct{})
	g.setState(Starting, "")
	s.log.Info("game started", "game", g.cfg.ID, "pid", cmd.Process.Pid, "port", g.port, "sandboxed", spec.Sandbox)

	go g.pump(pr)
	go g.wait(cmd, g.exited)
	go g.waitHealthy(cmd, g.exited)
}

func (g *Game) pump(r io.ReadCloser) {
	defer r.Close()
	sc := bufio.NewScanner(r)
	sc.Buffer(make([]byte, 0, 4096), 64<<10)
	for sc.Scan() {
		line := sc.Text()
		g.logs.add(line)
		g.sup.log.Debug("game output", "game", g.cfg.ID, "line", line)
	}
}

func (g *Game) waitHealthy(cmd *exec.Cmd, exited chan struct{}) {
	deadline := time.Now().Add(g.cfg.StartTimeout.Duration)
	delay := 100 * time.Millisecond
	for time.Now().Before(deadline) {
		select {
		case <-exited:
			return
		case <-time.After(delay):
		}
		if delay < time.Second {
			delay *= 2
		}
		if g.healthy() {
			g.mu.Lock()
			if g.cmd == cmd {
				g.setState(Running, "")
			}
			g.mu.Unlock()
			g.sup.log.Info("game ready", "game", g.cfg.ID)
			return
		}
	}
	g.sup.log.Warn("game did not become healthy in time, restarting", "game", g.cfg.ID)
	g.mu.Lock()
	if g.cmd == cmd {
		g.lastErr = "start timeout"
	}
	g.mu.Unlock()
	g.signal(cmd, syscall.SIGKILL)
}

func (g *Game) wait(cmd *exec.Cmd, exited chan struct{}) {
	err := cmd.Wait()
	close(exited)
	g.mu.Lock()
	g.cmd = nil
	if !g.wantUp {
		g.setState(Stopped, "")
		g.mu.Unlock()
		g.sup.log.Info("game stopped", "game", g.cfg.ID)
		return
	}
	msg := "exited"
	if err != nil {
		msg = err.Error()
	}
	if tail := g.logs.lines(); len(tail) > 0 {
		msg += ": " + tail[len(tail)-1]
	}
	now := time.Now()
	g.failures = append(g.failures, now)
	recent := g.failures[:0]
	for _, t := range g.failures {
		if now.Sub(t) < 2*time.Minute {
			recent = append(recent, t)
		}
	}
	g.failures = recent
	g.restarts++
	n := len(recent)
	if n >= 5 {
		g.setState(Failed, "crash loop: "+msg)
		g.mu.Unlock()
		g.sup.log.Error("game keeps crashing; giving up for now", "game", g.cfg.ID, "err", msg)
		return
	}
	g.setState(Crashed, msg)
	g.mu.Unlock()
	backoff := time.Duration(1<<uint(n-1)) * time.Second
	g.sup.log.Warn("game exited, restarting", "game", g.cfg.ID, "err", msg, "in", backoff)
	select {
	case <-time.After(backoff):
	case <-g.sup.ctx.Done():
		return
	}
	g.launch()
}

// stop terminates the process group: SIGTERM, then SIGKILL after a grace
// period.
func (g *Game) stop(ctx context.Context) {
	g.mu.Lock()
	g.wantUp = false
	cmd, exited := g.cmd, g.exited
	if cmd == nil {
		if g.cfg.Mode == "managed" {
			g.setState(Stopped, "")
		}
		g.mu.Unlock()
		return
	}
	g.mu.Unlock()
	g.signal(cmd, syscall.SIGTERM)
	grace := time.NewTimer(5 * time.Second)
	defer grace.Stop()
	select {
	case <-exited:
		return
	case <-grace.C:
	case <-ctx.Done():
	}
	g.signal(cmd, syscall.SIGKILL)
	select {
	case <-exited:
	case <-time.After(5 * time.Second):
		g.sup.log.Error("game did not exit after SIGKILL", "game", g.cfg.ID, "pid", cmd.Process.Pid)
	}
}

// signal sends sig to the game's process group (the game and anything it
// started) and to the game process itself.
func (g *Game) signal(cmd *exec.Cmd, sig syscall.Signal) {
	pid := cmd.Process.Pid
	if err := syscall.Kill(-pid, sig); err != nil && err != syscall.ESRCH {
		g.sup.log.Warn("signalling game process group failed", "game", g.cfg.ID, "signal", sig, "err", err)
	}
	if err := syscall.Kill(pid, sig); err != nil && err != syscall.ESRCH {
		g.sup.log.Warn("signalling game failed", "game", g.cfg.ID, "signal", sig, "err", err)
	}
}

func (g *Game) healthy() bool {
	req, err := http.NewRequest(http.MethodGet, "http://"+g.upstream+g.cfg.HealthPath, nil)
	if err != nil {
		return false
	}
	req.Header.Set("User-Agent", "arcade-healthcheck")
	resp, err := g.healthCli.Do(req)
	if err != nil {
		return false
	}
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 64<<10))
	resp.Body.Close()
	return resp.StatusCode < 500
}

func isClosed(c chan struct{}) bool {
	select {
	case <-c:
		return true
	default:
		return false
	}
}

// SystemReadPaths are read-only paths every game may need (time zones,
// MIME types). They must also be readable by the launcher itself.
var SystemReadPaths = []string{"/etc/localtime", "/usr/share/zoneinfo", "/etc/mime.types"}

// --- log ring --------------------------------------------------------------

type ring struct {
	mu  sync.Mutex
	buf []string
	pos int
	n   int
}

func newRing(n int) *ring { return &ring{buf: make([]string, n)} }

func (r *ring) add(s string) {
	if len(s) > 1000 {
		s = s[:1000] + "…"
	}
	r.mu.Lock()
	r.buf[r.pos] = time.Now().UTC().Format("15:04:05 ") + s
	r.pos = (r.pos + 1) % len(r.buf)
	if r.n < len(r.buf) {
		r.n++
	}
	r.mu.Unlock()
}

func (r *ring) lines() []string {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := make([]string, 0, r.n)
	start := (r.pos - r.n + len(r.buf)) % len(r.buf)
	for i := 0; i < r.n; i++ {
		out = append(out, r.buf[(start+i)%len(r.buf)])
	}
	return out
}

// String implements fmt.Stringer for debugging.
func (st Status) String() string { return fmt.Sprintf("%s:%s", st.ID, st.State) }
