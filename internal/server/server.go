// Package server implements the Crish Crash HTTP(S) server: the embedded web
// client, the JSON API for configuration, game sessions and the top list,
// security headers, rate limiting and TLS certificate hot reloading.
package server

import (
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"crypto/tls"
	"encoding/hex"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"mime"
	"net"
	"net/http"
	"path"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"github.com/rom/crishcrash/internal/config"
	"github.com/rom/crishcrash/internal/scores"
)

// Version is set at build time via -ldflags "-X .../server.Version=...".
var Version = "dev"

// Server bundles the HTTP handlers and their state.
type Server struct {
	cfg     *config.Config
	log     *slog.Logger
	store   *scores.Store
	tokens  *tokenIssuer
	limiter *limiter
	static  http.Handler
	certs   *CertReloader
	started time.Time
}

// New creates a server. web is the client file tree (embedded or on disk).
func New(cfg *config.Config, web fs.FS, store *scores.Store, secret []byte, log *slog.Logger) (*Server, error) {
	s := &Server{
		cfg:     cfg,
		log:     log,
		store:   store,
		tokens:  newTokenIssuer(secret),
		limiter: newLimiter(cfg.RateLimit.RequestsPerMinute, cfg.RateLimit.Burst),
		started: time.Now(),
	}
	if cfg.StaticDir != "" {
		s.static = noDirListing(http.FileServer(http.FS(web)))
	} else {
		h, err := newMemStatic(web)
		if err != nil {
			return nil, err
		}
		s.static = h
	}
	if cfg.TLS.Enabled {
		cr, err := NewCertReloader(cfg.TLS.CertFile, cfg.TLS.KeyFile)
		if err != nil {
			return nil, err
		}
		s.certs = cr
	}
	return s, nil
}

// Certs returns the TLS certificate reloader (nil without TLS).
func (s *Server) Certs() *CertReloader { return s.certs }

// Handler returns the complete HTTP handler.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		_, _ = w.Write([]byte("ok\n"))
	})
	mux.HandleFunc("GET /api/config", s.handleConfig)
	mux.Handle("POST /api/session", s.rateLimited(http.HandlerFunc(s.handleSession)))
	mux.Handle("GET /api/scores", s.rateLimited(http.HandlerFunc(s.handleTop)))
	mux.Handle("POST /api/scores", s.rateLimited(http.HandlerFunc(s.handleSubmit)))
	mux.HandleFunc("GET /api/", func(w http.ResponseWriter, _ *http.Request) {
		writeError(w, http.StatusNotFound, "not found")
	})
	// Everything else is the static client; other methods get 405 from the mux.
	mux.Handle("GET /", s.static)
	var h http.Handler = mux
	h = s.securityHeaders(h)
	if s.cfg.AccessLog {
		h = s.accessLog(h)
	}
	h = s.recoverer(h)
	return h
}

// TLSConfig returns the hardened TLS configuration.
func (s *Server) TLSConfig() *tls.Config {
	minV := uint16(tls.VersionTLS12)
	if s.cfg.TLS.MinVersion == "1.3" {
		minV = tls.VersionTLS13
	}
	return &tls.Config{
		MinVersion:     minV,
		GetCertificate: s.certs.GetCertificate,
		CurvePreferences: []tls.CurveID{
			tls.X25519MLKEM768, tls.X25519, tls.CurveP256, tls.CurveP384,
		},
		CipherSuites: []uint16{ // TLS 1.2 only; 1.3 suites are not configurable
			tls.TLS_ECDHE_ECDSA_WITH_AES_256_GCM_SHA384,
			tls.TLS_ECDHE_RSA_WITH_AES_256_GCM_SHA384,
			tls.TLS_ECDHE_ECDSA_WITH_CHACHA20_POLY1305,
			tls.TLS_ECDHE_RSA_WITH_CHACHA20_POLY1305,
			tls.TLS_ECDHE_ECDSA_WITH_AES_128_GCM_SHA256,
			tls.TLS_ECDHE_RSA_WITH_AES_128_GCM_SHA256,
		},
	}
}

// HTTPServer returns a configured *http.Server for the main listener.
func (s *Server) HTTPServer() *http.Server {
	srv := &http.Server{
		Handler:           s.Handler(),
		ReadTimeout:       s.cfg.ReadTimeout.Duration,
		ReadHeaderTimeout: s.cfg.ReadHeaderTimeout.Duration,
		WriteTimeout:      s.cfg.WriteTimeout.Duration,
		IdleTimeout:       s.cfg.IdleTimeout.Duration,
		MaxHeaderBytes:    s.cfg.MaxHeaderBytes,
		ErrorLog:          slog.NewLogLogger(s.log.Handler(), slog.LevelDebug),
	}
	if s.cfg.TLS.Enabled {
		srv.TLSConfig = s.TLSConfig()
	}
	return srv
}

// RedirectServer returns the plain HTTP server that redirects to HTTPS and
// optionally serves ACME http-01 challenges.
func (s *Server) RedirectServer() *http.Server {
	mux := http.NewServeMux()
	if s.cfg.TLS.ACMEWebroot != "" {
		const p = "/.well-known/acme-challenge/"
		fsrv := http.StripPrefix(p, noDirListing(http.FileServer(http.Dir(path.Join(s.cfg.TLS.ACMEWebroot, p)))))
		mux.Handle("GET "+p, fsrv)
	}
	port := s.cfg.Port
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		host := r.Host
		if h, _, err := net.SplitHostPort(host); err == nil {
			host = h
		}
		if host == "" || strings.ContainsAny(host, "/\\@ ") {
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
		target += r.URL.RequestURI()
		http.Redirect(w, r, target, http.StatusMovedPermanently)
	})
	return &http.Server{
		Handler:           mux,
		ReadTimeout:       5 * time.Second,
		ReadHeaderTimeout: 5 * time.Second,
		WriteTimeout:      10 * time.Second,
		IdleTimeout:       30 * time.Second,
		MaxHeaderBytes:    8 << 10,
	}
}

// Serve runs the main server (and redirector) on already opened listeners
// until ctx is cancelled, then shuts down gracefully.
func (s *Server) Serve(ctx context.Context, main, redirect net.Listener) error {
	srv := s.HTTPServer()
	errc := make(chan error, 2)
	go func() {
		var err error
		if s.cfg.TLS.Enabled {
			err = srv.ServeTLS(main, "", "")
		} else {
			err = srv.Serve(main)
		}
		errc <- err
	}()
	var rsrv *http.Server
	if redirect != nil {
		rsrv = s.RedirectServer()
		go func() { errc <- rsrv.Serve(redirect) }()
	}
	select {
	case <-ctx.Done():
	case err := <-errc:
		if !errors.Is(err, http.ErrServerClosed) {
			return err
		}
	}
	sctx, cancel := context.WithTimeout(context.Background(), s.cfg.ShutdownTimeout.Duration)
	defer cancel()
	err := srv.Shutdown(sctx)
	if rsrv != nil {
		err = errors.Join(err, rsrv.Shutdown(sctx))
	}
	return err
}

// --- middleware ------------------------------------------------------------

func (s *Server) securityHeaders(next http.Handler) http.Handler {
	const csp = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; " +
		"media-src 'self' blob: data:; connect-src 'self'; font-src 'self'; object-src 'none'; " +
		"base-uri 'none'; frame-ancestors 'none'; form-action 'self'; worker-src 'self' blob:; manifest-src 'self'"
	hsts := s.cfg.TLS.Enabled && s.cfg.TLS.HSTS
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Content-Security-Policy", csp)
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Cross-Origin-Opener-Policy", "same-origin")
		h.Set("Cross-Origin-Resource-Policy", "same-origin")
		h.Set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()")
		if hsts {
			h.Set("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) rateLimited(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !s.limiter.Allow(clientIP(r, s.cfg.TrustProxyHeaders)) {
			w.Header().Set("Retry-After", "10")
			writeError(w, http.StatusTooManyRequests, "too many requests")
			return
		}
		next.ServeHTTP(w, r)
	})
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

func (s *Server) accessLog(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		sw := &statusWriter{ResponseWriter: w}
		next.ServeHTTP(sw, r)
		s.log.Info("http", "method", r.Method, "path", r.URL.Path, "status", sw.status,
			"bytes", sw.n, "dur", time.Since(start).Round(time.Microsecond),
			"ip", clientIP(r, s.cfg.TrustProxyHeaders))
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

func noDirListing(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "/") && r.URL.Path != "/" {
			http.NotFound(w, r)
			return
		}
		next.ServeHTTP(w, r)
	})
}

// --- in-memory static file server ----------------------------------------

type memFile struct {
	data  []byte
	gz    []byte
	ctype string
	etag  string
}

type memStatic struct {
	files   map[string]*memFile
	modTime time.Time
}

var compressible = map[string]bool{".html": true, ".css": true, ".js": true, ".mjs": true, ".json": true, ".svg": true, ".txt": true, ".webmanifest": true}

func newMemStatic(fsys fs.FS) (*memStatic, error) {
	m := &memStatic{files: map[string]*memFile{}, modTime: time.Now()}
	err := fs.WalkDir(fsys, ".", func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		b, err := fs.ReadFile(fsys, p)
		if err != nil {
			return err
		}
		ext := path.Ext(p)
		ct := mime.TypeByExtension(ext)
		if ext == ".webmanifest" {
			ct = "application/manifest+json"
		}
		if ct == "" {
			ct = "application/octet-stream"
		}
		sum := sha256.Sum256(b)
		f := &memFile{data: b, ctype: ct, etag: `"` + hex.EncodeToString(sum[:12]) + `"`}
		if compressible[ext] && len(b) > 512 {
			var buf bytes.Buffer
			zw, _ := gzip.NewWriterLevel(&buf, gzip.BestCompression)
			_, _ = zw.Write(b)
			_ = zw.Close()
			if buf.Len() < len(b) {
				f.gz = buf.Bytes()
			}
		}
		m.files["/"+p] = f
		return nil
	})
	if err != nil {
		return nil, err
	}
	if _, ok := m.files["/index.html"]; !ok {
		return nil, errors.New("web client has no index.html")
	}
	return m, nil
}

func (m *memStatic) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	p := r.URL.Path
	if p == "/" {
		p = "/index.html"
	}
	f, ok := m.files[p]
	if !ok {
		http.NotFound(w, r)
		return
	}
	h := w.Header()
	h.Set("Content-Type", f.ctype)
	h.Set("ETag", f.etag)
	h.Set("Vary", "Accept-Encoding")
	if p == "/index.html" || p == "/sw.js" {
		h.Set("Cache-Control", "no-cache")
	} else {
		h.Set("Cache-Control", "public, max-age=3600")
	}
	if match := r.Header.Get("If-None-Match"); match != "" && strings.Contains(match, f.etag) {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	body := f.data
	if f.gz != nil && acceptsGzip(r) {
		h.Set("Content-Encoding", "gzip")
		body = f.gz
	}
	h.Set("Content-Length", strconv.Itoa(len(body)))
	w.WriteHeader(http.StatusOK)
	if r.Method != http.MethodHead {
		_, _ = w.Write(body)
	}
}

func acceptsGzip(r *http.Request) bool {
	for _, part := range strings.Split(r.Header.Get("Accept-Encoding"), ",") {
		name, q, _ := strings.Cut(strings.TrimSpace(part), ";")
		if strings.TrimSpace(name) == "gzip" {
			switch strings.ReplaceAll(q, " ", "") {
			case "q=0", "q=0.0", "q=0.00", "q=0.000":
				return false
			}
			return true
		}
	}
	return false
}

// --- TLS certificate reloading -------------------------------------------

// CertReloader keeps the current certificate and reloads it on demand.
type CertReloader struct {
	certFile, keyFile string
	cur               atomic.Pointer[tls.Certificate]
}

// NewCertReloader loads the key pair once.
func NewCertReloader(certFile, keyFile string) (*CertReloader, error) {
	c := &CertReloader{certFile: certFile, keyFile: keyFile}
	if err := c.Reload(); err != nil {
		return nil, err
	}
	return c, nil
}

// Reload re-reads the key pair; the old certificate stays active on error.
func (c *CertReloader) Reload() error {
	kp, err := tls.LoadX509KeyPair(c.certFile, c.keyFile)
	if err != nil {
		return fmt.Errorf("loading TLS key pair: %w", err)
	}
	c.cur.Store(&kp)
	return nil
}

// GetCertificate implements tls.Config.GetCertificate.
func (c *CertReloader) GetCertificate(*tls.ClientHelloInfo) (*tls.Certificate, error) {
	return c.cur.Load(), nil
}
