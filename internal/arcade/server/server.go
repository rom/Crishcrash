// Package server is the arcade launcher's HTTP front end: the launcher UI,
// its JSON API, the event stream, and the dispatch of game origins to the
// gateway.
package server

import (
	"context"
	"crypto/subtle"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"os"
	"path"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"github.com/rom/crishcrash/internal/arcade/config"
	"github.com/rom/crishcrash/internal/arcade/gateway"
	"github.com/rom/crishcrash/internal/arcade/halloffame"
	"github.com/rom/crishcrash/internal/arcade/hub"
	"github.com/rom/crishcrash/internal/arcade/supervisor"
)

// Version is set at build time.
var Version = "dev"

// Server bundles everything the HTTP layer needs.
type Server struct {
	cfg        *config.Config
	ui         fs.FS
	hub        *hub.Hub
	hof        *halloffame.HoF
	sup        *supervisor.Supervisor
	gateways   []*gateway.Handler // by catalog index (nil for disabled games)
	log        *slog.Logger
	limiter    *limiter
	chatLim    *limiter
	joinLim    *limiter
	adminLim   *limiter
	certs      *CertReloader
	passphrase []byte
	adminToken []byte
	cookieName string
	started    time.Time
	streams    atomic.Int64
}

// Options for New.
type Options struct {
	Config     *config.Config
	UI         fs.FS
	Hub        *hub.Hub
	HoF        *halloffame.HoF
	Supervisor *supervisor.Supervisor
	Log        *slog.Logger
	Passphrase string
	AdminToken string
}

// CookieName returns the session cookie name for a configuration.
func CookieName(cfg *config.Config) string {
	if cfg.TLS.Enabled {
		return "__Host-arcade_sid"
	}
	return "arcade_sid"
}

// New creates the server.
func New(o Options) (*Server, error) {
	s := &Server{
		cfg: o.Config, ui: o.UI, hub: o.Hub, hof: o.HoF, sup: o.Supervisor, log: o.Log,
		limiter:    newLimiter(o.Config.RateLimit.PerMinute, o.Config.RateLimit.Burst),
		joinLim:    newLimiter(10, 5),
		adminLim:   newLimiter(30, 10),
		chatLim:    newLimiter(60, 20),
		passphrase: []byte(o.Passphrase),
		adminToken: []byte(o.AdminToken),
		cookieName: CookieName(o.Config),
		started:    time.Now(),
	}
	if o.Config.TLS.Enabled {
		c, err := NewCertReloader(o.Config.TLS.CertFile, o.Config.TLS.KeyFile)
		if err != nil {
			return nil, err
		}
		s.certs = c
	}
	return s, nil
}

// SetGateways installs the per-game proxies (index = catalog index).
func (s *Server) SetGateways(g []*gateway.Handler) { s.gateways = g }

// Certs returns the certificate reloader (nil without TLS).
func (s *Server) Certs() *CertReloader { return s.certs }

// LauncherHandler serves the launcher's listener. In subdomain routing it
// also dispatches game host names to the gateways.
func (s *Server) LauncherHandler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		io.WriteString(w, "ok\n")
	})
	api := http.NewServeMux()
	api.HandleFunc("GET /api/config", s.handleConfig)
	api.HandleFunc("GET /api/games", s.handleGames)
	api.HandleFunc("GET /api/scores", s.handleScores)
	api.HandleFunc("GET /api/me", s.handleMe)
	api.HandleFunc("POST /api/session", s.handleJoin)
	api.HandleFunc("POST /api/me", s.withPlayer(s.handleRename))
	api.HandleFunc("POST /api/logout", s.withPlayer(s.handleLogout))
	api.HandleFunc("GET /api/events", s.withPlayer(s.handleEvents))
	api.HandleFunc("POST /api/chat", s.withPlayer(s.handleChat))
	api.HandleFunc("POST /api/presence", s.withPlayer(s.handlePresence))
	api.HandleFunc("POST /api/games/{id}/start", s.withPlayer(s.handleStart))
	api.HandleFunc("POST /api/games/{id}/played", s.withPlayer(s.handlePlayed))
	api.HandleFunc("GET /api/admin/status", s.withAdmin(s.handleAdminStatus))
	api.HandleFunc("GET /api/admin/games/{id}/logs", s.withAdmin(s.handleAdminLogs))
	api.HandleFunc("POST /api/admin/games/{id}/restart", s.withAdmin(s.handleAdminRestart))
	api.HandleFunc("POST /api/admin/announce", s.withAdmin(s.handleAdminAnnounce))
	api.HandleFunc("POST /api/admin/mute", s.withAdmin(s.handleAdminMute))
	api.HandleFunc("POST /api/admin/kick", s.withAdmin(s.handleAdminKick))
	api.HandleFunc("POST /api/admin/chat/clear", s.withAdmin(s.handleAdminClearChat))
	api.HandleFunc("/api/", func(w http.ResponseWriter, r *http.Request) {
		writeError(w, http.StatusNotFound, "not found")
	})
	mux.Handle("/api/", s.rateLimited(s.csrf(api)))
	mux.Handle("/", s.static())

	launcher := s.launcherHeaders(mux)
	var h http.Handler = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !s.cfg.HostAllowed(r.Host) {
			http.Error(w, "unknown host", http.StatusMisdirectedRequest)
			return
		}
		if s.cfg.Routing.Mode == "subdomain" {
			if i := s.cfg.GameForHost(r.Host); i >= 0 && s.gateways[i] != nil {
				s.gateways[i].ServeHTTP(w, r)
				return
			}
		}
		launcher.ServeHTTP(w, r)
	})
	return s.recoverer(s.accessLog(h))
}

// GameHandler serves the public port of game i (port routing).
func (s *Server) GameHandler(i int) http.Handler {
	g := s.gateways[i]
	h := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !s.cfg.HostAllowed(r.Host) {
			http.Error(w, "unknown host", http.StatusMisdirectedRequest)
			return
		}
		if g == nil {
			http.NotFound(w, r)
			return
		}
		g.ServeHTTP(w, r)
	})
	return s.recoverer(s.accessLog(h))
}

// --- static UI ---------------------------------------------------------------

func (s *Server) static() http.Handler {
	fsrv := http.FileServerFS(s.ui)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.Header().Set("Allow", "GET, HEAD")
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		p := path.Clean("/" + r.URL.Path)
		if p != "/" && strings.HasSuffix(r.URL.Path, "/") {
			http.NotFound(w, r)
			return
		}
		switch {
		case p == "/" || p == "/index.html" || strings.HasSuffix(p, ".js") || strings.HasSuffix(p, ".css") || strings.HasSuffix(p, ".mjs"):
			w.Header().Set("Cache-Control", "no-cache")
		case strings.HasPrefix(p, "/fonts/") || strings.HasPrefix(p, "/vendor/"):
			w.Header().Set("Cache-Control", "public, max-age=604800, immutable")
		default:
			w.Header().Set("Cache-Control", "public, max-age=3600")
		}
		if strings.HasPrefix(p, "/bridge/") {
			http.NotFound(w, r)
			return
		}
		// Single page application: unknown non-file paths get index.html.
		if p != "/" && !strings.Contains(path.Base(p), ".") {
			r2 := r.Clone(r.Context())
			r2.URL.Path = "/"
			fsrv.ServeHTTP(w, r2)
			return
		}
		fsrv.ServeHTTP(w, r)
	})
}

// --- middleware --------------------------------------------------------------

func (s *Server) launcherHeaders(next http.Handler) http.Handler {
	hsts := s.cfg.TLS.Enabled && s.cfg.TLS.HSTS
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		frames := strings.Join(s.cfg.GameOrigins(r.Host), " ")
		csp := "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; " +
			"font-src 'self'; connect-src 'self'; media-src 'self' data:; manifest-src 'self'; " +
			"frame-src " + frames + "; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'"
		h := w.Header()
		h.Set("Content-Security-Policy", csp)
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Cross-Origin-Opener-Policy", "same-origin")
		h.Set("Cross-Origin-Resource-Policy", "same-origin")
		h.Set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), interest-cohort=()")
		if hsts {
			h.Set("Strict-Transport-Security", "max-age=31536000")
		}
		next.ServeHTTP(w, r)
	})
}

// csrf: state-changing requests must come from the launcher page itself.
// The custom header cannot be sent cross-origin without a CORS preflight
// (which is never granted), and Origin, when present, must be ours. This
// matters in port routing, where games share the launcher's host name and
// therefore its cookies.
func (s *Server) csrf(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		admin := strings.HasPrefix(r.URL.Path, "/api/admin/") // bearer token, no cookies
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			r.Body = http.MaxBytesReader(w, r.Body, s.cfg.MaxBodyBytes)
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead && !admin {
			if r.Header.Get("X-Arcade") != "1" {
				writeError(w, http.StatusForbidden, "missing X-Arcade header")
				return
			}
			if o := r.Header.Get("Origin"); o != "" && o != s.cfg.LauncherOrigin(r.Host) {
				writeError(w, http.StatusForbidden, "cross-origin request refused")
				return
			}
			if sfs := r.Header.Get("Sec-Fetch-Site"); sfs != "" && sfs != "same-origin" && sfs != "none" {
				writeError(w, http.StatusForbidden, "cross-site request refused")
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) rateLimited(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/events" {
			next.ServeHTTP(w, r) // long-lived; limited by MaxStreams
			return
		}
		if !s.limiter.Allow(clientIP(r, s.cfg.TrustProxyHeaders)) {
			w.Header().Set("Retry-After", "10")
			writeError(w, http.StatusTooManyRequests, "too many requests")
			return
		}
		next.ServeHTTP(w, r)
	})
}

type ctxKey int

const tokenKey ctxKey = 1

func (s *Server) token(r *http.Request) string {
	c, err := r.Cookie(s.cookieName)
	if err != nil {
		return ""
	}
	return c.Value
}

func (s *Server) withPlayer(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		tok := s.token(r)
		if _, ok := s.hub.Lookup(tok); !ok {
			writeError(w, http.StatusUnauthorized, "please choose a player name first")
			return
		}
		next(w, r.WithContext(context.WithValue(r.Context(), tokenKey, tok)))
	}
}

func tokenOf(r *http.Request) string {
	t, _ := r.Context().Value(tokenKey).(string)
	return t
}

func (s *Server) withAdmin(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if len(s.adminToken) == 0 {
			writeError(w, http.StatusNotFound, "administration is disabled")
			return
		}
		// Every admin request costs a token, checked before the comparison,
		// so guessing is throttled whatever the outcome.
		if !s.adminLim.Allow(clientIP(r, s.cfg.TrustProxyHeaders)) {
			w.Header().Set("Retry-After", "60")
			writeError(w, http.StatusTooManyRequests, "too many requests")
			return
		}
		auth := r.Header.Get("Authorization")
		tok, ok := strings.CutPrefix(auth, "Bearer ")
		if !ok || subtle.ConstantTimeCompare([]byte(tok), s.adminToken) != 1 {
			writeError(w, http.StatusUnauthorized, "admin token required")
			return
		}
		next(w, r)
	}
}

type statusWriter struct {
	http.ResponseWriter
	status int
	n      int64
}

func (w *statusWriter) WriteHeader(code int) { w.status = code; w.ResponseWriter.WriteHeader(code) }
func (w *statusWriter) Write(b []byte) (int, error) {
	if w.status == 0 {
		w.status = http.StatusOK
	}
	n, err := w.ResponseWriter.Write(b)
	w.n += int64(n)
	return n, err
}
func (w *statusWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }
func (w *statusWriter) Flush() {
	if f, ok := w.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}

func (s *Server) accessLog(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		sw := &statusWriter{ResponseWriter: w}
		next.ServeHTTP(sw, r)
		s.log.Debug("http", "host", r.Host, "method", r.Method, "path", r.URL.Path, "status", sw.status,
			"bytes", sw.n, "dur", time.Since(start).Round(time.Microsecond), "ip", clientIP(r, s.cfg.TrustProxyHeaders))
	})
}

func (s *Server) recoverer(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if v := recover(); v != nil {
				if v == http.ErrAbortHandler {
					panic(v)
				}
				s.log.Error("panic in handler", "err", v, "path", r.URL.Path)
				http.Error(w, "internal error", http.StatusInternalServerError)
			}
		}()
		next.ServeHTTP(w, r)
	})
}

// --- helpers -----------------------------------------------------------------

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, code int, msg string) {
	writeJSON(w, code, map[string]string{"error": msg})
}

func readJSON(r *http.Request, v any) error {
	ct := r.Header.Get("Content-Type")
	if ct != "application/json" && !strings.HasPrefix(ct, "application/json;") {
		return errors.New("Content-Type must be application/json")
	}
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		return fmt.Errorf("invalid JSON: %w", err)
	}
	return nil
}

// --- serving -----------------------------------------------------------------

// TLSConfig returns the hardened TLS configuration.
func (s *Server) TLSConfig() *tls.Config {
	minV := uint16(tls.VersionTLS12)
	if s.cfg.TLS.MinVersion == "1.3" {
		minV = tls.VersionTLS13
	}
	return &tls.Config{
		MinVersion:       minV,
		GetCertificate:   s.certs.GetCertificate,
		CurvePreferences: []tls.CurveID{tls.X25519MLKEM768, tls.X25519, tls.CurveP256, tls.CurveP384},
		CipherSuites: []uint16{
			tls.TLS_ECDHE_ECDSA_WITH_AES_256_GCM_SHA384, tls.TLS_ECDHE_RSA_WITH_AES_256_GCM_SHA384,
			tls.TLS_ECDHE_ECDSA_WITH_CHACHA20_POLY1305, tls.TLS_ECDHE_RSA_WITH_CHACHA20_POLY1305,
			tls.TLS_ECDHE_ECDSA_WITH_AES_128_GCM_SHA256, tls.TLS_ECDHE_RSA_WITH_AES_128_GCM_SHA256,
		},
		NextProtos: []string{"h2", "http/1.1"},
	}
}

func (s *Server) httpServer(h http.Handler) *http.Server {
	srv := &http.Server{
		Handler:           h,
		ReadHeaderTimeout: s.cfg.ReadHeaderTimeout.Duration,
		IdleTimeout:       s.cfg.IdleTimeout.Duration,
		MaxHeaderBytes:    s.cfg.MaxHeaderBytes,
		ErrorLog:          slog.NewLogLogger(s.log.Handler(), slog.LevelDebug),
		// No ReadTimeout/WriteTimeout: game WebSockets and event streams
		// are long-lived. Slow-loris protection comes from
		// ReadHeaderTimeout, body limits and the per-IP limiter.
	}
	if s.cfg.TLS.Enabled {
		srv.TLSConfig = s.TLSConfig()
	}
	return srv
}

// Listeners groups the opened sockets.
type Listeners struct {
	Launcher net.Listener
	Redirect net.Listener   // optional
	Games    []net.Listener // port routing: by catalog index
}

// Serve runs all servers until ctx ends, then shuts them down.
func (s *Server) Serve(ctx context.Context, ls Listeners) error {
	type named struct {
		srv *http.Server
		ln  net.Listener
	}
	var all []named
	all = append(all, named{s.httpServer(s.LauncherHandler()), ls.Launcher})
	for i, ln := range ls.Games {
		if ln != nil {
			all = append(all, named{s.httpServer(s.GameHandler(i)), ln})
		}
	}
	errc := make(chan error, len(all)+1)
	for _, n := range all {
		go func(n named) {
			var err error
			if s.cfg.TLS.Enabled {
				err = n.srv.ServeTLS(n.ln, "", "")
			} else {
				err = n.srv.Serve(n.ln)
			}
			errc <- err
		}(n)
	}
	var rsrv *http.Server
	if ls.Redirect != nil {
		rsrv = s.redirectServer()
		go func() { errc <- rsrv.Serve(ls.Redirect) }()
	}
	var err error
	select {
	case <-ctx.Done():
	case err = <-errc:
		if errors.Is(err, http.ErrServerClosed) {
			err = nil
		}
	}
	sctx, cancel := context.WithTimeout(context.Background(), s.cfg.ShutdownTimeout.Duration)
	defer cancel()
	for _, n := range all {
		n.srv.RegisterOnShutdown(func() {})
		err = errors.Join(err, shutdown(sctx, n.srv))
	}
	if rsrv != nil {
		err = errors.Join(err, shutdown(sctx, rsrv))
	}
	return err
}

func shutdown(ctx context.Context, srv *http.Server) error {
	if err := srv.Shutdown(ctx); err != nil {
		return srv.Close()
	}
	return nil
}

// redirectServer answers plain HTTP: ACME challenges, otherwise a redirect
// to HTTPS on the same host name (and the matching port for game origins
// in subdomain routing).
func (s *Server) redirectServer() *http.Server {
	mux := http.NewServeMux()
	if s.cfg.TLS.ACMEWebroot != "" {
		const p = "/.well-known/acme-challenge/"
		dir := http.Dir(path.Join(s.cfg.TLS.ACMEWebroot, p))
		mux.Handle("GET "+p, http.StripPrefix(p, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path == "" || strings.Contains(r.URL.Path, "/") {
				http.NotFound(w, r)
				return
			}
			http.FileServer(dir).ServeHTTP(w, r)
		})))
	}
	port := s.cfg.Port
	if s.cfg.PublicPort != 0 {
		port = s.cfg.PublicPort
	}
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		host := config.RequestHostname(r.Host)
		if host == "" || !s.cfg.HostAllowed(host) || strings.ContainsAny(host, "/\\@ ") {
			http.Error(w, "bad request", http.StatusBadRequest)
			return
		}
		if strings.Contains(host, ":") {
			host = "[" + host + "]"
		}
		target := "https://" + host
		if port != 443 {
			target += ":" + strconv.Itoa(port)
		}
		http.Redirect(w, r, target+r.URL.RequestURI(), http.StatusMovedPermanently)
	})
	return &http.Server{
		Handler: mux, ReadTimeout: 5 * time.Second, ReadHeaderTimeout: 5 * time.Second,
		WriteTimeout: 10 * time.Second, IdleTimeout: 30 * time.Second, MaxHeaderBytes: 8 << 10,
	}
}

// ReadSecretFile reads a one-line secret (passphrase, admin token).
func ReadSecretFile(p string) (string, error) {
	if p == "" {
		return "", nil
	}
	st, err := os.Stat(p)
	if err != nil {
		return "", err
	}
	if st.Mode().Perm()&0o007 != 0 {
		return "", fmt.Errorf("%s is world accessible; chmod o-rwx it", p)
	}
	b, err := os.ReadFile(p)
	if err != nil {
		return "", err
	}
	v := strings.TrimSpace(string(b))
	if v == "" {
		return "", fmt.Errorf("%s is empty", p)
	}
	return v, nil
}
