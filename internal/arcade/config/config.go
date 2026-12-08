// Package config loads and validates the arcade launcher configuration.
//
// Sources, later ones win: built-in defaults, the JSON configuration file,
// ARCADE_* environment variables, command line flags.
package config

import (
	"bytes"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// Duration is a time.Duration that (un)marshals as a Go duration string.
type Duration struct{ time.Duration }

// UnmarshalJSON accepts "15s" style strings and plain numbers (seconds).
func (d *Duration) UnmarshalJSON(b []byte) error {
	var s string
	if err := json.Unmarshal(b, &s); err == nil {
		v, err := time.ParseDuration(s)
		if err != nil {
			return err
		}
		d.Duration = v
		return nil
	}
	var n float64
	if err := json.Unmarshal(b, &n); err != nil {
		return fmt.Errorf("duration must be a string like \"15s\" or a number of seconds")
	}
	d.Duration = time.Duration(n * float64(time.Second))
	return nil
}

// MarshalJSON writes the duration as a string.
func (d Duration) MarshalJSON() ([]byte, error) { return json.Marshal(d.String()) }

// Config is the complete launcher configuration.
type Config struct {
	Address string `json:"address"` // listen address of the launcher
	Port    int    `json:"port"`    // listen port of the launcher

	// PublicHost is the host name players use (optional). When empty the
	// Host header of each request is used (port routing) or Routing.Domain.
	PublicHost string `json:"publicHost"`
	// PublicPort is the port players use to reach the launcher when it
	// differs from Port (port forwarding). 0 = Port.
	PublicPort int `json:"publicPort"`

	Routing Routing `json:"routing"`
	TLS     TLS     `json:"tls"`

	DataDir   string `json:"dataDir"`   // launcher state; game data lives in DataDir/games/<id>
	GamesDir  string `json:"gamesDir"`  // directory holding the game binaries
	StaticDir string `json:"staticDir"` // serve the launcher UI from disk (development)

	LogLevel  string `json:"logLevel"`
	LogFormat string `json:"logFormat"`

	TrustProxyHeaders bool `json:"trustProxyHeaders"`

	ReadHeaderTimeout Duration `json:"readHeaderTimeout"`
	IdleTimeout       Duration `json:"idleTimeout"`
	ShutdownTimeout   Duration `json:"shutdownTimeout"`
	MaxHeaderBytes    int      `json:"maxHeaderBytes"`
	MaxBodyBytes      int64    `json:"maxBodyBytes"`
	RateLimit         Rate     `json:"rateLimit"`

	Access  Access  `json:"access"`
	Chat    Chat    `json:"chat"`
	Scores  Scores  `json:"scores"`
	Sandbox Sandbox `json:"sandbox"`

	Games []Game `json:"games"`

	base string // directory of the configuration file
}

// Routing decides how every game gets its own browser origin. Games use
// absolute URLs (/api/..., /js/...) and keep state in localStorage, so they
// cannot share a path prefix of one origin.
type Routing struct {
	// Mode "port": game N is served on its own public port (BasePort+N).
	// Mode "subdomain": game "tetrox" is served on tetrox.<Domain> through
	// the launcher's own port.
	Mode     string `json:"mode"`
	BasePort int    `json:"basePort"`
	Domain   string `json:"domain"`
	// InternalBasePort: managed games listen on 127.0.0.1:InternalBasePort+N.
	InternalBasePort int `json:"internalBasePort"`
}

// TLS settings (shared by the launcher and all game origins).
type TLS struct {
	Enabled          bool   `json:"enabled"`
	CertFile         string `json:"certFile"`
	KeyFile          string `json:"keyFile"`
	MinVersion       string `json:"minVersion"`
	RedirectHTTPPort int    `json:"redirectHttpPort"`
	ACMEWebroot      string `json:"acmeWebroot"`
	HSTS             bool   `json:"hsts"`
}

// Rate is a token bucket per client IP.
type Rate struct {
	PerMinute int `json:"perMinute"`
	Burst     int `json:"burst"`
}

// Access controls who may enter the arcade.
type Access struct {
	// Passphrase, when set, must be entered once per browser to join
	// (handy for LAN parties). Compare with PassphraseFile for secrets.
	Passphrase     string `json:"passphrase"`
	PassphraseFile string `json:"passphraseFile"`
	// AdminTokenFile holds the token for moderation endpoints. Empty
	// disables them.
	AdminTokenFile string   `json:"adminTokenFile"`
	SessionTTL     Duration `json:"sessionTtl"`
	MaxSessions    int      `json:"maxSessions"`
	ReservedNames  []string `json:"reservedNames"`
}

// Chat settings.
type Chat struct {
	Enabled       bool `json:"enabled"`
	History       int  `json:"history"`       // messages kept for newcomers
	MaxLength     int  `json:"maxLength"`     // characters per message
	PerMinute     int  `json:"perMinute"`     // messages per player
	MaxStreams    int  `json:"maxStreams"`    // concurrent event streams
	PersistToDisk bool `json:"persistToDisk"` // keep history across restarts
}

// Scores settings of the shared hall of fame.
type Scores struct {
	PollInterval Duration `json:"pollInterval"`
	KeepPerGame  int      `json:"keepPerGame"`
}

// Sandbox settings of the launcher and of the games it starts.
type Sandbox struct {
	Enabled          bool     `json:"enabled"`
	User             string   `json:"user"`
	Group            string   `json:"group"`
	NoNewPrivs       bool     `json:"noNewPrivs"`
	Landlock         bool     `json:"landlock"`
	Seccomp          bool     `json:"seccomp"`
	DropCapabilities bool     `json:"dropCapabilities"`
	Strict           bool     `json:"strict"`
	ExtraReadPaths   []string `json:"extraReadPaths"`
	// SandboxGames confines each game process separately (Landlock limited
	// to its own binary and data directory, seccomp, rlimits).
	SandboxGames bool `json:"sandboxGames"`
	// GameMemoryMB / GameOpenFiles are per game rlimits (0 = inherit).
	GameMemoryMB  int `json:"gameMemoryMB"`
	GameOpenFiles int `json:"gameOpenFiles"`
}

// Game describes one game of the catalog.
type Game struct {
	ID          string   `json:"id"`
	Title       string   `json:"title"`
	Tagline     string   `json:"tagline"`
	Description string   `json:"description"`
	Genre       string   `json:"genre"`
	Year        int      `json:"year,omitempty"`
	Color       string   `json:"color"`   // accent colour, #rrggbb
	Cover       string   `json:"cover"`   // image under the UI's img/covers, optional
	Players     string   `json:"players"` // e.g. "1", "1-2", "1-4 online"
	Disabled    bool     `json:"disabled,omitempty"`
	Tags        []string `json:"tags,omitempty"`

	// Mode "managed": the launcher starts and supervises the game process.
	// Mode "external": the game runs elsewhere (e.g. its own systemd unit);
	// Upstream is its address.
	Mode string `json:"mode"`
	// Command is relative to the game's directory GamesDir/<id> unless
	// absolute. In Args and Env, {port} {address} {data} {dir} and {id}
	// are expanded (internal port, 127.0.0.1, data dir, game dir, id).
	Command  string            `json:"command"`
	Args     []string          `json:"args"`
	Env      map[string]string `json:"env,omitempty"`
	Upstream string            `json:"upstream,omitempty"` // host:port for external games

	// Extra paths the sandboxed game may read / write (relative to the
	// game's directory). The game directory itself is always readable.
	ReadPaths  []string `json:"readPaths,omitempty"`
	WritePaths []string `json:"writePaths,omitempty"`

	HealthPath   string   `json:"healthPath"`
	StartTimeout Duration `json:"startTimeout"`
	// IdleStop stops a managed game after this long without traffic (0 =
	// keep running). It is started again on the next visit.
	IdleStop Duration `json:"idleStop"`

	HighScores *HighScores `json:"highScores,omitempty"`
	Controls   []Control   `json:"controls,omitempty"`
	// NativeGamepad: the game reads the Gamepad API itself, so the bridge
	// does not translate gamepad input into key presses.
	NativeGamepad bool `json:"nativeGamepad,omitempty"`
	// Keys maps the arcade's virtual buttons (up, down, left, right, a, b,
	// x, y, start, select) to the KeyboardEvent.code the game expects.
	Keys map[string]string `json:"keys,omitempty"`

	// Source is used by scripts/build-games.sh.
	Source *Source `json:"source,omitempty"`
}

// HighScores tells the launcher how to read a game's top list.
type HighScores struct {
	// URL paths (with query) on the game, e.g. "/api/scores?limit=10".
	// Several paths are merged (e.g. one per table or difficulty).
	Paths []string `json:"paths"`
	// List is the dotted path to the array in the JSON response ("" = the
	// response itself is the array), e.g. "scores" or "data.entries". A
	// "*" segment flattens all values of an object ("tables.*").
	List string `json:"list"`
	// Field names inside each entry (dotted paths, e.g. "score.points").
	Name   string `json:"name"`
	Score  string `json:"score"`
	Date   string `json:"date,omitempty"`
	Detail string `json:"detail,omitempty"` // shown next to the score (level, difficulty, ...)
	// DetailPrefix is put in front of the detail, e.g. "Level ".
	DetailPrefix string `json:"detailPrefix,omitempty"`
	// SubmitPath is the path the game POSTs new scores to. The bridge
	// script watches it to notice that a round is over.
	SubmitPath string `json:"submitPath,omitempty"`
	// Lower is better (e.g. times).
	Ascending bool `json:"ascending,omitempty"`
}

// Control is a line of the controls help shown on the game card.
type Control struct {
	Keys   string `json:"keys"`
	Action string `json:"action"`
}

// Source describes where a game's code comes from and how to build it.
type Source struct {
	Repo  string `json:"repo"`  // git URL, or "." for this repository
	Ref   string `json:"ref"`   // branch, tag or commit ("" = default branch)
	Build string `json:"build"` // shell command run in the checkout
	// Install lists "source:destination" pairs copied from the checkout
	// into GamesDir/<id> after the build.
	Install []string `json:"install"`
}

// Options are command line switches that are not configuration.
type Options struct {
	ConfigFile  string
	PrintConfig bool
	CheckConfig bool
	Version     bool
	ListBuild   bool
}

// Default returns the built-in defaults.
func Default() *Config {
	return &Config{
		Address: "127.0.0.1",
		Port:    8080,
		Routing: Routing{Mode: "port", BasePort: 8081, InternalBasePort: 19100},
		TLS:     TLS{MinVersion: "1.2", HSTS: true},
		DataDir: "data/arcade", GamesDir: "games",
		LogLevel: "info", LogFormat: "text",
		ReadHeaderTimeout: Duration{10 * time.Second},
		IdleTimeout:       Duration{120 * time.Second},
		ShutdownTimeout:   Duration{10 * time.Second},
		MaxHeaderBytes:    16 << 10,
		MaxBodyBytes:      16 << 10,
		RateLimit:         Rate{PerMinute: 600, Burst: 120},
		Access: Access{
			SessionTTL: Duration{30 * 24 * time.Hour}, MaxSessions: 5000,
			ReservedNames: []string{"admin", "arcade", "system", "moderator", "root", "server"},
		},
		Chat:   Chat{Enabled: true, History: 100, MaxLength: 280, PerMinute: 20, MaxStreams: 1000, PersistToDisk: true},
		Scores: Scores{PollInterval: Duration{60 * time.Second}, KeepPerGame: 50},
		Sandbox: Sandbox{
			Enabled: true, User: "arcade", Group: "arcade", NoNewPrivs: true, Landlock: true,
			Seccomp: true, DropCapabilities: true, SandboxGames: true, GameMemoryMB: 0, GameOpenFiles: 1024,
		},
	}
}

var idRe = regexp.MustCompile(`^[a-z][a-z0-9-]{0,30}$`)
var colorRe = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)
var keyCodeRe = regexp.MustCompile(`^[A-Za-z0-9]{1,24}$`)

// VirtualButtons are the buttons of the arcade's input layer.
var VirtualButtons = []string{"up", "down", "left", "right", "a", "b", "x", "y", "start", "select"}

// Load reads the configuration from all sources.
func Load(args []string, env func(string) (string, bool), stderr io.Writer) (*Config, Options, error) {
	var o Options
	cfg := Default()

	fs := flag.NewFlagSet("arcade", flag.ContinueOnError)
	fs.SetOutput(stderr)
	fs.StringVar(&o.ConfigFile, "config", "", "JSON configuration file (env ARCADE_CONFIG)")
	fs.BoolVar(&o.PrintConfig, "print-config", false, "print the effective configuration and exit")
	fs.BoolVar(&o.CheckConfig, "check-config", false, "validate the configuration and exit")
	fs.BoolVar(&o.Version, "version", false, "print the version and exit")
	fs.BoolVar(&o.ListBuild, "list-build", false, "print the build table used by scripts/build-games.sh and exit")
	address := fs.String("address", "", "listen address (env ARCADE_ADDRESS)")
	port := fs.Int("port", 0, "listen port (env ARCADE_PORT)")
	routing := fs.String("routing", "", "game routing: port or subdomain (env ARCADE_ROUTING)")
	basePort := fs.Int("base-port", 0, "first public game port in port routing (env ARCADE_BASE_PORT)")
	domain := fs.String("domain", "", "base domain in subdomain routing (env ARCADE_DOMAIN)")
	dataDir := fs.String("data-dir", "", "state directory (env ARCADE_DATA_DIR)")
	gamesDir := fs.String("games-dir", "", "directory with the game binaries (env ARCADE_GAMES_DIR)")
	staticDir := fs.String("static-dir", "", "serve the UI from this directory instead of the embedded copy")
	logLevel := fs.String("log-level", "", "debug, info, warn or error (env ARCADE_LOG_LEVEL)")
	tlsOn := fs.Bool("tls", false, "enable TLS")
	tlsCert := fs.String("tls-cert", "", "certificate chain (PEM)")
	tlsKey := fs.String("tls-key", "", "private key (PEM)")
	noSandbox := fs.Bool("no-sandbox", false, "disable the sandbox (development only)")
	if err := fs.Parse(args); err != nil {
		return nil, o, err
	}
	if fs.NArg() > 0 {
		return nil, o, fmt.Errorf("unexpected arguments: %v", fs.Args())
	}
	if o.ConfigFile == "" {
		if v, ok := env("ARCADE_CONFIG"); ok {
			o.ConfigFile = v
		}
	}
	if o.ConfigFile != "" {
		b, err := os.ReadFile(o.ConfigFile)
		if err != nil {
			return nil, o, err
		}
		dec := json.NewDecoder(bytes.NewReader(b))
		dec.DisallowUnknownFields()
		if err := dec.Decode(cfg); err != nil {
			return nil, o, fmt.Errorf("%s: %w", o.ConfigFile, err)
		}
		abs, _ := filepath.Abs(o.ConfigFile)
		cfg.base = filepath.Dir(abs)
	}

	str := func(dst *string, envName, flagVal string) {
		if v, ok := env(envName); ok && v != "" {
			*dst = v
		}
		if flagVal != "" {
			*dst = flagVal
		}
	}
	num := func(dst *int, envName string, flagVal int) error {
		if v, ok := env(envName); ok && v != "" {
			n, err := strconv.Atoi(v)
			if err != nil {
				return fmt.Errorf("%s: %w", envName, err)
			}
			*dst = n
		}
		if flagVal != 0 {
			*dst = flagVal
		}
		return nil
	}
	str(&cfg.Address, "ARCADE_ADDRESS", *address)
	if err := num(&cfg.Port, "ARCADE_PORT", *port); err != nil {
		return nil, o, err
	}
	if err := num(&cfg.Routing.BasePort, "ARCADE_BASE_PORT", *basePort); err != nil {
		return nil, o, err
	}
	str(&cfg.Routing.Mode, "ARCADE_ROUTING", *routing)
	str(&cfg.Routing.Domain, "ARCADE_DOMAIN", *domain)
	str(&cfg.DataDir, "ARCADE_DATA_DIR", *dataDir)
	str(&cfg.GamesDir, "ARCADE_GAMES_DIR", *gamesDir)
	str(&cfg.LogLevel, "ARCADE_LOG_LEVEL", *logLevel)
	if *staticDir != "" {
		cfg.StaticDir = *staticDir
	}
	if *tlsOn {
		cfg.TLS.Enabled = true
	}
	if *tlsCert != "" {
		cfg.TLS.CertFile = *tlsCert
	}
	if *tlsKey != "" {
		cfg.TLS.KeyFile = *tlsKey
	}
	if *noSandbox {
		cfg.Sandbox.Enabled = false
	}
	cfg.resolvePaths()
	return cfg, o, nil
}

// resolvePaths makes relative paths of the configuration file relative to
// the file's directory (paths given on the command line stay relative to
// the working directory, which is what users expect).
func (c *Config) resolvePaths() {
	abs := func(p *string) {
		if *p == "" || filepath.IsAbs(*p) {
			return
		}
		if a, err := filepath.Abs(*p); err == nil {
			*p = a
		}
	}
	abs(&c.DataDir)
	abs(&c.GamesDir)
	abs(&c.StaticDir)
	abs(&c.TLS.CertFile)
	abs(&c.TLS.KeyFile)
	abs(&c.TLS.ACMEWebroot)
	abs(&c.Access.PassphraseFile)
	abs(&c.Access.AdminTokenFile)
	for i := range c.Sandbox.ExtraReadPaths {
		abs(&c.Sandbox.ExtraReadPaths[i])
	}
	for i := range c.Games {
		g := &c.Games[i]
		if g.Mode == "" {
			g.Mode = "managed"
		}
		dir := c.GameDir(g.ID)
		rel := func(p *string) {
			if *p != "" && !filepath.IsAbs(*p) {
				*p = filepath.Join(dir, *p)
			}
		}
		rel(&g.Command)
		for j := range g.ReadPaths {
			rel(&g.ReadPaths[j])
		}
		for j := range g.WritePaths {
			rel(&g.WritePaths[j])
		}
		if g.HealthPath == "" {
			g.HealthPath = "/"
		}
		if g.StartTimeout.Duration == 0 {
			g.StartTimeout.Duration = 20 * time.Second
		}
	}
}

// Validate checks the configuration for errors.
func (c *Config) Validate() error {
	var errs []error
	bad := func(format string, a ...any) { errs = append(errs, fmt.Errorf(format, a...)) }

	if ip := net.ParseIP(c.Address); c.Address != "" && ip == nil {
		bad("address %q is not an IP address", c.Address)
	}
	validPort := func(p int) bool { return p > 0 && p < 65536 }
	if !validPort(c.Port) {
		bad("port %d out of range", c.Port)
	}
	switch c.Routing.Mode {
	case "port":
		if !validPort(c.Routing.BasePort) || !validPort(c.Routing.BasePort+len(c.Games)) {
			bad("routing.basePort %d out of range", c.Routing.BasePort)
		}
		if c.Routing.BasePort <= c.Port && c.Port < c.Routing.BasePort+len(c.Games) {
			bad("routing.basePort range %d-%d overlaps the launcher port %d", c.Routing.BasePort, c.Routing.BasePort+len(c.Games)-1, c.Port)
		}
	case "subdomain":
		if !validHost(c.Routing.Domain) {
			bad("routing.domain %q must be a DNS name (e.g. arcade.example.com or localhost)", c.Routing.Domain)
		}
	default:
		bad("routing.mode must be \"port\" or \"subdomain\", not %q", c.Routing.Mode)
	}
	if !validPort(c.Routing.InternalBasePort) || !validPort(c.Routing.InternalBasePort+len(c.Games)) {
		bad("routing.internalBasePort %d out of range", c.Routing.InternalBasePort)
	}
	if c.PublicHost != "" && !validHost(c.PublicHost) {
		bad("publicHost %q is not a host name", c.PublicHost)
	}
	if c.TLS.Enabled {
		if c.TLS.CertFile == "" || c.TLS.KeyFile == "" {
			bad("tls.certFile and tls.keyFile are required when TLS is enabled")
		}
		if c.TLS.MinVersion != "1.2" && c.TLS.MinVersion != "1.3" {
			bad("tls.minVersion must be 1.2 or 1.3")
		}
		if c.TLS.RedirectHTTPPort != 0 && !validPort(c.TLS.RedirectHTTPPort) {
			bad("tls.redirectHttpPort out of range")
		}
	}
	if c.DataDir == "" {
		bad("dataDir is required")
	}
	switch strings.ToLower(c.LogLevel) {
	case "debug", "info", "warn", "error":
	default:
		bad("logLevel must be debug, info, warn or error")
	}
	if c.LogFormat != "text" && c.LogFormat != "json" {
		bad("logFormat must be text or json")
	}
	if c.MaxBodyBytes < 1024 || c.MaxBodyBytes > 1<<20 {
		bad("maxBodyBytes must be between 1 KiB and 1 MiB")
	}
	if c.Chat.MaxLength < 1 || c.Chat.MaxLength > 2000 {
		bad("chat.maxLength must be 1..2000")
	}
	if c.Chat.History < 0 || c.Chat.History > 10000 {
		bad("chat.history must be 0..10000")
	}
	if c.Scores.PollInterval.Duration < 5*time.Second {
		bad("scores.pollInterval must be at least 5s")
	}
	if len(c.Games) == 0 {
		bad("no games configured")
	}

	seen := map[string]bool{}
	ports := map[int]string{}
	for i, g := range c.Games {
		where := fmt.Sprintf("games[%d] (%s)", i, g.ID)
		if !idRe.MatchString(g.ID) {
			bad("%s: id must match %s", where, idRe)
		}
		if seen[g.ID] {
			bad("%s: duplicate id", where)
		}
		seen[g.ID] = true
		if g.Title == "" {
			bad("%s: title is required", where)
		}
		if g.Color != "" && !colorRe.MatchString(g.Color) {
			bad("%s: color must be #rrggbb", where)
		}
		if g.Cover != "" && (strings.Contains(g.Cover, "/") || strings.Contains(g.Cover, "..")) {
			bad("%s: cover must be a plain file name", where)
		}
		switch g.Mode {
		case "managed":
			if g.Command == "" {
				bad("%s: command is required for managed games", where)
			} else if !insideDir(c.GameDir(g.ID), g.Command) {
				bad("%s: command must be a file inside %s", where, c.GameDir(g.ID))
			}
		case "external":
			if _, p, err := net.SplitHostPort(g.Upstream); err != nil || p == "" {
				bad("%s: upstream must be host:port for external games", where)
			}
		default:
			bad("%s: mode must be managed or external", where)
		}
		if !strings.HasPrefix(g.HealthPath, "/") {
			bad("%s: healthPath must start with /", where)
		}
		if hs := g.HighScores; hs != nil {
			if len(hs.Paths) == 0 || hs.Name == "" || hs.Score == "" {
				bad("%s: highScores needs paths, name and score", where)
			}
			for _, p := range hs.Paths {
				if !strings.HasPrefix(p, "/") || strings.HasPrefix(p, "//") {
					bad("%s: highScores path %q must start with a single /", where, p)
				}
			}
			if hs.SubmitPath != "" && !strings.HasPrefix(hs.SubmitPath, "/") {
				bad("%s: highScores.submitPath must start with /", where)
			}
		}
		for k, v := range g.Keys {
			if !isButton(k) {
				bad("%s: keys: unknown button %q (use %v)", where, k, VirtualButtons)
			}
			if !keyCodeRe.MatchString(v) {
				bad("%s: keys.%s: %q is not a KeyboardEvent.code", where, k, v)
			}
		}
		if c.Routing.Mode == "port" {
			p := c.Routing.BasePort + i
			if other, ok := ports[p]; ok {
				bad("%s: public port %d already used by %s", where, p, other)
			}
			ports[p] = g.ID
		}
	}
	return errors.Join(errs...)
}

func isButton(s string) bool {
	for _, b := range VirtualButtons {
		if b == s {
			return true
		}
	}
	return false
}

var hostRe = regexp.MustCompile(`^(?i)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$`)

func validHost(h string) bool { return len(h) <= 253 && hostRe.MatchString(h) }

// Addr is the launcher's listen address.
func (c *Config) Addr() string { return net.JoinHostPort(c.Address, strconv.Itoa(c.Port)) }

// RedirectAddr is the plain HTTP redirect listener's address.
func (c *Config) RedirectAddr() string {
	return net.JoinHostPort(c.Address, strconv.Itoa(c.TLS.RedirectHTTPPort))
}

// GamePort returns the public port of game i in port routing.
func (c *Config) GamePort(i int) int { return c.Routing.BasePort + i }

// InternalPort returns the loopback port of managed game i.
func (c *Config) InternalPort(i int) int { return c.Routing.InternalBasePort + i }

// GameDir is the directory holding a game's binary and assets.
func (c *Config) GameDir(id string) string { return filepath.Join(c.GamesDir, id) }

// GameDataDir is the writable directory of a game.
func (c *Config) GameDataDir(id string) string { return filepath.Join(c.DataDir, "games", id) }

// Scheme is "https" with TLS, "http" otherwise.
func (c *Config) Scheme() string {
	if c.TLS.Enabled {
		return "https"
	}
	return "http"
}

// insideDir reports whether p (relative to dir unless absolute) names a
// file below dir.
func insideDir(dir, p string) bool {
	if !filepath.IsAbs(p) {
		p = filepath.Join(dir, p)
	}
	rel, err := filepath.Rel(dir, p)
	if err != nil || rel == "." || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return false
	}
	return true
}
