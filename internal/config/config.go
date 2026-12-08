// Package config holds the server configuration and knows how to build it
// from (in increasing order of precedence) built-in defaults, a JSON
// configuration file, CRISHCRASH_* environment variables and command line
// flags.
package config

import (
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// Duration is a time.Duration that marshals to / from a Go duration string
// ("15s", "2m30s") in JSON. Plain numbers are interpreted as seconds.
type Duration struct{ time.Duration }

// MarshalJSON implements json.Marshaler.
func (d Duration) MarshalJSON() ([]byte, error) { return json.Marshal(d.String()) }

// UnmarshalJSON implements json.Unmarshaler.
func (d *Duration) UnmarshalJSON(b []byte) error {
	var v any
	if err := json.Unmarshal(b, &v); err != nil {
		return err
	}
	switch t := v.(type) {
	case float64:
		d.Duration = time.Duration(t * float64(time.Second))
	case string:
		p, err := time.ParseDuration(t)
		if err != nil {
			return err
		}
		d.Duration = p
	default:
		return fmt.Errorf("invalid duration %s", string(b))
	}
	return nil
}

// TLS configures HTTPS.
type TLS struct {
	Enabled bool `json:"enabled"`
	// CertFile and KeyFile are PEM files. They are re-read on SIGHUP so
	// renewed (e.g. Let's Encrypt) certificates are picked up without restart.
	CertFile string `json:"certFile"`
	KeyFile  string `json:"keyFile"`
	// MinVersion is "1.2" or "1.3".
	MinVersion string `json:"minVersion"`
	// HSTS sends Strict-Transport-Security when TLS is enabled.
	HSTS bool `json:"hsts"`
	// RedirectHTTPPort, when non-zero, starts a plain HTTP listener on that
	// port that only redirects to HTTPS (and serves ACME http-01 challenges
	// from ACMEWebroot when set).
	RedirectHTTPPort int    `json:"redirectHttpPort"`
	ACMEWebroot      string `json:"acmeWebroot"`
}

// RateLimit configures the per client IP token bucket for API calls.
type RateLimit struct {
	RequestsPerMinute int `json:"requestsPerMinute"`
	Burst             int `json:"burst"`
}

// Game holds gameplay related server settings that are exposed to clients.
type Game struct {
	DefaultDifficulty string `json:"defaultDifficulty"`
	DefaultTheme      string `json:"defaultTheme"`
	MaxNameLength     int    `json:"maxNameLength"`
	TopN              int    `json:"topN"`
	MaxScoresStored   int    `json:"maxScoresStored"`
	// MaxPointsPerSecond is a plausibility cap used when validating
	// submitted scores against the age of the game session token.
	MaxPointsPerSecond int `json:"maxPointsPerSecond"`
	// ScoreSecret is the HMAC key for session tokens. If empty a random key
	// is generated and persisted in the data directory.
	ScoreSecret string `json:"scoreSecret"`
	// Motd is shown on the title screen when non-empty.
	Motd string `json:"motd"`
}

// Sandbox configures Linux self-confinement done after the listeners are
// opened (see internal/sandbox).
type Sandbox struct {
	Enabled          bool     `json:"enabled"`
	Landlock         bool     `json:"landlock"`
	Seccomp          bool     `json:"seccomp"`
	DropCapabilities bool     `json:"dropCapabilities"`
	NoNewPrivs       bool     `json:"noNewPrivs"`
	User             string   `json:"user"`
	Group            string   `json:"group"`
	ExtraReadPaths   []string `json:"extraReadPaths"`
	// Strict makes failures to apply a requested mechanism fatal instead of
	// logging a warning (e.g. kernel without Landlock).
	Strict bool `json:"strict"`
}

// Config is the complete server configuration.
type Config struct {
	Listen            string    `json:"listen"`
	Port              int       `json:"port"`
	TLS               TLS       `json:"tls"`
	DataDir           string    `json:"dataDir"`
	ScoresFile        string    `json:"scoresFile"`
	StaticDir         string    `json:"staticDir"`
	ReadTimeout       Duration  `json:"readTimeout"`
	ReadHeaderTimeout Duration  `json:"readHeaderTimeout"`
	WriteTimeout      Duration  `json:"writeTimeout"`
	IdleTimeout       Duration  `json:"idleTimeout"`
	ShutdownTimeout   Duration  `json:"shutdownTimeout"`
	MaxBodyBytes      int64     `json:"maxBodyBytes"`
	MaxHeaderBytes    int       `json:"maxHeaderBytes"`
	TrustProxyHeaders bool      `json:"trustProxyHeaders"`
	RateLimit         RateLimit `json:"rateLimit"`
	LogLevel          string    `json:"logLevel"`
	LogFormat         string    `json:"logFormat"`
	AccessLog         bool      `json:"accessLog"`
	Game              Game      `json:"game"`
	Sandbox           Sandbox   `json:"sandbox"`
}

// Difficulties lists the valid difficulty identifiers, easiest first.
var Difficulties = []string{"super-easy", "easy", "normal", "hard", "super-hard", "insane"}

// Themes lists the built-in client themes.
var Themes = []string{"midnight", "aurora", "candy", "ocean", "forest", "retro", "contrast"}

// Default returns the built-in default configuration.
func Default() *Config {
	return &Config{
		Listen:            "",
		Port:              8080,
		TLS:               TLS{MinVersion: "1.2", HSTS: true},
		DataDir:           "./data",
		ReadTimeout:       Duration{10 * time.Second},
		ReadHeaderTimeout: Duration{5 * time.Second},
		WriteTimeout:      Duration{30 * time.Second},
		IdleTimeout:       Duration{120 * time.Second},
		ShutdownTimeout:   Duration{10 * time.Second},
		MaxBodyBytes:      8 << 10,
		MaxHeaderBytes:    16 << 10,
		RateLimit:         RateLimit{RequestsPerMinute: 30, Burst: 10},
		LogLevel:          "info",
		LogFormat:         "text",
		AccessLog:         false,
		Game: Game{
			DefaultDifficulty:  "normal",
			DefaultTheme:       "midnight",
			MaxNameLength:      16,
			TopN:               10,
			MaxScoresStored:    500,
			MaxPointsPerSecond: 2500,
		},
		Sandbox: Sandbox{
			Enabled:          true,
			Landlock:         true,
			Seccomp:          true,
			DropCapabilities: true,
			NoNewPrivs:       true,
		},
	}
}

// LoadFile merges the JSON file at path into c. Unknown keys are rejected so
// typos are noticed.
func (c *Config) LoadFile(path string) error {
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	defer f.Close()
	dec := json.NewDecoder(io.LimitReader(f, 1<<20))
	dec.DisallowUnknownFields()
	if err := dec.Decode(c); err != nil {
		return fmt.Errorf("%s: %w", path, err)
	}
	return nil
}

// ScoresPath returns the effective high score file path.
func (c *Config) ScoresPath() string {
	if c.ScoresFile != "" {
		return c.ScoresFile
	}
	return filepath.Join(c.DataDir, "scores.json")
}

// Addr returns the host:port the main listener binds to.
func (c *Config) Addr() string {
	return joinHostPort(c.Listen, c.Port)
}

func joinHostPort(h string, p int) string {
	if strings.Contains(h, ":") && !strings.HasPrefix(h, "[") {
		h = "[" + h + "]"
	}
	return h + ":" + strconv.Itoa(p)
}

// RedirectAddr returns the host:port of the optional HTTP->HTTPS redirector.
func (c *Config) RedirectAddr() string { return joinHostPort(c.Listen, c.TLS.RedirectHTTPPort) }

// Validate checks the configuration for consistency.
func (c *Config) Validate() error {
	var errs []error
	if c.Port < 0 || c.Port > 65535 {
		errs = append(errs, fmt.Errorf("port %d out of range", c.Port))
	}
	if c.TLS.RedirectHTTPPort < 0 || c.TLS.RedirectHTTPPort > 65535 {
		errs = append(errs, fmt.Errorf("tls.redirectHttpPort %d out of range", c.TLS.RedirectHTTPPort))
	}
	if c.TLS.Enabled {
		if c.TLS.CertFile == "" || c.TLS.KeyFile == "" {
			errs = append(errs, errors.New("tls.enabled requires tls.certFile and tls.keyFile"))
		}
		if c.TLS.MinVersion != "1.2" && c.TLS.MinVersion != "1.3" {
			errs = append(errs, fmt.Errorf("tls.minVersion must be 1.2 or 1.3, got %q", c.TLS.MinVersion))
		}
		if c.TLS.RedirectHTTPPort != 0 && c.TLS.RedirectHTTPPort == c.Port {
			errs = append(errs, errors.New("tls.redirectHttpPort must differ from port"))
		}
	} else if c.TLS.RedirectHTTPPort != 0 {
		errs = append(errs, errors.New("tls.redirectHttpPort requires tls.enabled"))
	}
	if c.DataDir == "" {
		errs = append(errs, errors.New("dataDir must not be empty"))
	}
	if !contains(Difficulties, c.Game.DefaultDifficulty) {
		errs = append(errs, fmt.Errorf("game.defaultDifficulty %q invalid (valid: %s)", c.Game.DefaultDifficulty, strings.Join(Difficulties, ", ")))
	}
	if !contains(Themes, c.Game.DefaultTheme) {
		errs = append(errs, fmt.Errorf("game.defaultTheme %q invalid (valid: %s)", c.Game.DefaultTheme, strings.Join(Themes, ", ")))
	}
	if c.Game.MaxNameLength < 1 || c.Game.MaxNameLength > 64 {
		errs = append(errs, errors.New("game.maxNameLength must be within 1..64"))
	}
	if c.Game.TopN < 1 || c.Game.TopN > 100 {
		errs = append(errs, errors.New("game.topN must be within 1..100"))
	}
	if c.Game.MaxScoresStored < c.Game.TopN {
		errs = append(errs, errors.New("game.maxScoresStored must be >= game.topN"))
	}
	if c.Game.MaxPointsPerSecond < 1 {
		errs = append(errs, errors.New("game.maxPointsPerSecond must be positive"))
	}
	if c.RateLimit.RequestsPerMinute < 0 || c.RateLimit.Burst < 0 {
		errs = append(errs, errors.New("rateLimit values must not be negative"))
	}
	if c.MaxBodyBytes < 256 {
		errs = append(errs, errors.New("maxBodyBytes must be at least 256"))
	}
	switch c.LogLevel {
	case "debug", "info", "warn", "error":
	default:
		errs = append(errs, fmt.Errorf("logLevel %q invalid", c.LogLevel))
	}
	switch c.LogFormat {
	case "text", "json":
	default:
		errs = append(errs, fmt.Errorf("logFormat %q invalid", c.LogFormat))
	}
	if c.Sandbox.Group != "" && c.Sandbox.User == "" {
		errs = append(errs, errors.New("sandbox.group requires sandbox.user"))
	}
	return errors.Join(errs...)
}

func contains(list []string, s string) bool {
	for _, v := range list {
		if v == s {
			return true
		}
	}
	return false
}

// option describes one setting that can be given as flag and env variable.
type option struct {
	name  string // flag name; env name is derived
	usage string
	value flag.Value
}

// Env returns the environment variable name for a flag name.
func Env(flagName string) string {
	return "CRISHCRASH_" + strings.ToUpper(strings.NewReplacer("-", "_", ".", "_").Replace(flagName))
}

func (c *Config) options() []option {
	return []option{
		{"listen", "address/interface to listen on (empty = all)", (*stringV)(&c.Listen)},
		{"port", "TCP port of the game server", (*intV)(&c.Port)},
		{"tls", "enable HTTPS", (*boolV)(&c.TLS.Enabled)},
		{"tls-cert", "TLS certificate chain (PEM)", (*stringV)(&c.TLS.CertFile)},
		{"tls-key", "TLS private key (PEM)", (*stringV)(&c.TLS.KeyFile)},
		{"tls-min-version", "minimum TLS version: 1.2 or 1.3", (*stringV)(&c.TLS.MinVersion)},
		{"hsts", "send Strict-Transport-Security header when TLS is on", (*boolV)(&c.TLS.HSTS)},
		{"redirect-http-port", "plain HTTP port that redirects to HTTPS (0 = off)", (*intV)(&c.TLS.RedirectHTTPPort)},
		{"acme-webroot", "directory served at /.well-known/acme-challenge/ on the redirect port", (*stringV)(&c.TLS.ACMEWebroot)},
		{"data-dir", "directory for persistent data (high scores, secret)", (*stringV)(&c.DataDir)},
		{"scores-file", "high score file (default <data-dir>/scores.json)", (*stringV)(&c.ScoresFile)},
		{"static-dir", "serve web client from this directory instead of the embedded copy", (*stringV)(&c.StaticDir)},
		{"read-timeout", "HTTP read timeout", (*durV)(&c.ReadTimeout)},
		{"write-timeout", "HTTP write timeout", (*durV)(&c.WriteTimeout)},
		{"idle-timeout", "HTTP keep-alive idle timeout", (*durV)(&c.IdleTimeout)},
		{"shutdown-timeout", "graceful shutdown timeout", (*durV)(&c.ShutdownTimeout)},
		{"max-body-bytes", "maximum accepted request body size", (*int64V)(&c.MaxBodyBytes)},
		{"trust-proxy-headers", "use X-Forwarded-For / X-Real-IP for client addresses", (*boolV)(&c.TrustProxyHeaders)},
		{"rate-limit", "API requests per minute per client IP (0 = unlimited)", (*intV)(&c.RateLimit.RequestsPerMinute)},
		{"rate-burst", "API request burst per client IP", (*intV)(&c.RateLimit.Burst)},
		{"log-level", "debug, info, warn or error", (*stringV)(&c.LogLevel)},
		{"log-format", "text or json", (*stringV)(&c.LogFormat)},
		{"access-log", "log every HTTP request", (*boolV)(&c.AccessLog)},
		{"default-difficulty", "default difficulty: " + strings.Join(Difficulties, ", "), (*stringV)(&c.Game.DefaultDifficulty)},
		{"default-theme", "default theme: " + strings.Join(Themes, ", "), (*stringV)(&c.Game.DefaultTheme)},
		{"max-name-length", "maximum player name length in the top list", (*intV)(&c.Game.MaxNameLength)},
		{"top-n", "number of entries shown in the top list", (*intV)(&c.Game.TopN)},
		{"max-scores", "number of high score entries kept on disk", (*intV)(&c.Game.MaxScoresStored)},
		{"max-points-per-second", "score plausibility limit", (*intV)(&c.Game.MaxPointsPerSecond)},
		{"score-secret", "HMAC secret for game session tokens (default: generated)", (*stringV)(&c.Game.ScoreSecret)},
		{"motd", "message shown on the title screen", (*stringV)(&c.Game.Motd)},
		{"sandbox", "enable Linux self-sandboxing", (*boolV)(&c.Sandbox.Enabled)},
		{"sandbox-landlock", "restrict filesystem and network with Landlock", (*boolV)(&c.Sandbox.Landlock)},
		{"sandbox-seccomp", "install a seccomp system call filter", (*boolV)(&c.Sandbox.Seccomp)},
		{"sandbox-drop-caps", "drop all Linux capabilities after binding", (*boolV)(&c.Sandbox.DropCapabilities)},
		{"sandbox-no-new-privs", "set PR_SET_NO_NEW_PRIVS", (*boolV)(&c.Sandbox.NoNewPrivs)},
		{"sandbox-strict", "fail if a sandbox mechanism is unavailable", (*boolV)(&c.Sandbox.Strict)},
		{"user", "switch to this user after binding (when started as root)", (*stringV)(&c.Sandbox.User)},
		{"group", "switch to this group after binding (when started as root)", (*stringV)(&c.Sandbox.Group)},
	}
}

// Options controls non-configuration command line results.
type Options struct {
	ConfigFile  string
	PrintConfig bool
	CheckConfig bool
	Version     bool
}

// Load builds the configuration from defaults, config file, environment and
// args (without the program name). lookupEnv is usually os.LookupEnv.
func Load(args []string, lookupEnv func(string) (string, bool), stderr io.Writer) (*Config, Options, error) {
	var opts Options
	cfg := Default()

	// Pass 1: find the config file (flag beats env).
	if v, ok := lookupEnv("CRISHCRASH_CONFIG"); ok {
		opts.ConfigFile = v
	}
	for i := 0; i < len(args); i++ {
		a := args[i]
		if a == "--" {
			break
		}
		name, val, hasVal := strings.Cut(strings.TrimLeft(a, "-"), "=")
		if !strings.HasPrefix(a, "-") || (name != "config" && name != "c") {
			continue
		}
		if !hasVal {
			if i+1 >= len(args) {
				return nil, opts, errors.New("flag -config needs a value")
			}
			val = args[i+1]
		}
		opts.ConfigFile = val
	}
	if opts.ConfigFile != "" {
		if err := cfg.LoadFile(opts.ConfigFile); err != nil {
			return nil, opts, err
		}
	}

	// Pass 2: environment.
	optsList := cfg.options()
	for _, o := range optsList {
		if v, ok := lookupEnv(Env(o.name)); ok {
			if err := o.value.Set(v); err != nil {
				return nil, opts, fmt.Errorf("%s: %w", Env(o.name), err)
			}
		}
	}

	// Pass 3: flags.
	fs := flag.NewFlagSet("crishcrash", flag.ContinueOnError)
	fs.SetOutput(stderr)
	var dummy string
	fs.StringVar(&dummy, "config", opts.ConfigFile, "JSON configuration file (env CRISHCRASH_CONFIG)")
	fs.StringVar(&dummy, "c", opts.ConfigFile, "shorthand for -config")
	fs.BoolVar(&opts.PrintConfig, "print-config", false, "print the effective configuration as JSON and exit")
	fs.BoolVar(&opts.CheckConfig, "check-config", false, "validate the configuration and exit")
	fs.BoolVar(&opts.Version, "version", false, "print version and exit")
	for _, o := range optsList {
		fs.Var(o.value, o.name, o.usage+" (env "+Env(o.name)+")")
	}
	fs.Usage = func() {
		fmt.Fprintf(fs.Output(), "Usage: crishcrash [flags]\n\nPrecedence: defaults < config file < environment < flags.\n\nFlags:\n")
		fs.PrintDefaults()
	}
	if err := fs.Parse(args); err != nil {
		return nil, opts, err
	}
	if fs.NArg() > 0 {
		return nil, opts, fmt.Errorf("unexpected arguments: %v", fs.Args())
	}
	return cfg, opts, nil
}

// --- flag.Value adapters -------------------------------------------------

type stringV string

func (v *stringV) String() string     { return string(*v) }
func (v *stringV) Set(s string) error { *v = stringV(s); return nil }

type intV int

func (v *intV) String() string { return strconv.Itoa(int(*v)) }
func (v *intV) Set(s string) error {
	n, err := strconv.Atoi(s)
	if err != nil {
		return err
	}
	*v = intV(n)
	return nil
}

type int64V int64

func (v *int64V) String() string { return strconv.FormatInt(int64(*v), 10) }
func (v *int64V) Set(s string) error {
	n, err := strconv.ParseInt(s, 10, 64)
	if err != nil {
		return err
	}
	*v = int64V(n)
	return nil
}

type boolV bool

func (v *boolV) String() string { return strconv.FormatBool(bool(*v)) }
func (v *boolV) Set(s string) error {
	b, err := strconv.ParseBool(s)
	if err != nil {
		return err
	}
	*v = boolV(b)
	return nil
}
func (v *boolV) IsBoolFlag() bool { return true }

type durV Duration

func (v *durV) String() string { return v.Duration.String() }
func (v *durV) Set(s string) error {
	d, err := time.ParseDuration(s)
	if err != nil {
		return err
	}
	v.Duration = d
	return nil
}
