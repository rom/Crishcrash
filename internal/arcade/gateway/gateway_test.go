package gateway

import (
	"bytes"
	"compress/gzip"
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/rom/crishcrash/internal/arcade/config"
	"github.com/rom/crishcrash/internal/arcade/supervisor"
)

const page = `<!doctype html><html><head><meta charset="utf-8"><title>T</title></head><body><header>x</header></body></html>`

// upstream is a fake game server that records what it receives.
type upstream struct {
	srv  *httptest.Server
	last *http.Request
}

func newUpstream(t *testing.T) *upstream {
	u := &upstream{}
	u.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		u.last = r.Clone(context.Background())
		switch r.URL.Path {
		case "/health":
			io.WriteString(w, "ok")
		case "/":
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			w.Header().Set("X-Frame-Options", "DENY")
			w.Header().Set("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'")
			w.Header().Set("Cross-Origin-Opener-Policy", "same-origin")
			w.Header().Set("ETag", `"abc"`)
			w.Header().Add("Set-Cookie", "arcade_sid=stolen; Path=/")
			w.Header().Add("Set-Cookie", "game_pref=1; Path=/")
			io.WriteString(w, page)
		case "/gz":
			w.Header().Set("Content-Type", "text/html")
			w.Header().Set("Content-Encoding", "gzip")
			zw := gzip.NewWriter(w)
			io.WriteString(zw, page)
			zw.Close()
		case "/app.js":
			w.Header().Set("Content-Type", "text/javascript")
			io.WriteString(w, "console.log(1)")
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(u.srv.Close)
	return u
}

func setup(t *testing.T) (*Handler, *upstream) {
	t.Helper()
	u := newUpstream(t)
	cfg := config.Default()
	cfg.Games = []config.Game{{
		ID: "demo", Title: "Demo", Mode: "external", Upstream: strings.TrimPrefix(u.srv.URL, "http://"),
		HealthPath: "/health", StartTimeout: config.Duration{Duration: time.Second},
		HighScores: &config.HighScores{SubmitPath: "/api/scores"},
		Keys:       map[string]string{"a": "Space"},
	}}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	sup := supervisor.New(cfg, "", nil, log)
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(func() {
		cancel()
		sctx, c2 := context.WithTimeout(context.Background(), time.Second)
		defer c2()
		sup.Shutdown(sctx)
	})
	sup.Start(ctx)
	g, _ := sup.Game("demo")
	deadline := time.Now().Add(3 * time.Second)
	for !g.IsRunning() {
		if time.Now().After(deadline) {
			t.Fatal("external game never became healthy")
		}
		time.Sleep(10 * time.Millisecond)
	}
	return New(cfg, 0, g, []byte("/*bridge*/"), "arcade_sid", log), u
}

func get(h http.Handler, path string, hdr map[string]string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(http.MethodGet, "http://arcade.lan:8081"+path, nil)
	for k, v := range hdr {
		r.Header.Set(k, v)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

func TestPageIsRewritten(t *testing.T) {
	h, u := setup(t)
	w := get(h, "/", map[string]string{
		"Sec-Fetch-Dest": "iframe", "Accept-Encoding": "gzip", "If-None-Match": `"abc"`,
		"Cookie": "arcade_sid=secret; game_pref=1; __Host-arcade_sid=secret2",
	})
	if w.Code != 200 {
		t.Fatalf("status %d", w.Code)
	}
	body := w.Body.String()
	if !strings.HasPrefix(body, `<!doctype html><html><head><script src="/__arcade/bridge.js"></script><meta`) {
		t.Errorf("bridge not injected first in <head>: %s", body)
	}
	if strings.Count(body, "bridge.js") != 1 {
		t.Errorf("bridge injected more than once (e.g. into <header>)")
	}
	hd := w.Result().Header
	if hd.Get("X-Frame-Options") != "" || hd.Get("Cross-Origin-Opener-Policy") != "" || hd.Get("ETag") != "" {
		t.Errorf("framing/caching headers kept: %v", hd)
	}
	if csp := hd.Get("Content-Security-Policy"); csp != "default-src 'self'; frame-ancestors http://arcade.lan:8080" {
		t.Errorf("CSP = %q", csp)
	}
	for _, c := range hd.Values("Set-Cookie") {
		if strings.HasPrefix(c, "arcade_sid=") {
			t.Errorf("game may set the launcher cookie: %q", c)
		}
	}
	if len(hd.Values("Set-Cookie")) != 1 {
		t.Errorf("game cookie dropped: %v", hd.Values("Set-Cookie"))
	}
	// what the game saw
	if c := u.last.Header.Get("Cookie"); c != "game_pref=1" {
		t.Errorf("game received cookies %q", c)
	}
	if u.last.Header.Get("Accept-Encoding") != "" || u.last.Header.Get("If-None-Match") != "" {
		t.Errorf("conditional/encoding headers forwarded on a document request")
	}
	if u.last.Host != "arcade.lan:8081" {
		t.Errorf("Host not preserved: %q", u.last.Host)
	}
	if u.last.Header.Get("X-Forwarded-For") == "" {
		t.Errorf("X-Forwarded-For missing")
	}
}

func TestGzipPageIsRewritten(t *testing.T) {
	h, _ := setup(t)
	w := get(h, "/gz", map[string]string{"Accept": "text/html"})
	if w.Header().Get("Content-Encoding") != "" {
		t.Errorf("still encoded")
	}
	if !bytes.Contains(w.Body.Bytes(), []byte("/__arcade/bridge.js")) {
		t.Errorf("bridge not injected into gzip page: %q", w.Body.String())
	}
}

func TestAssetsPassThrough(t *testing.T) {
	h, _ := setup(t)
	w := get(h, "/app.js", map[string]string{"Sec-Fetch-Dest": "script"})
	if w.Body.String() != "console.log(1)" {
		t.Errorf("asset changed: %q", w.Body.String())
	}
	if csp := w.Header().Get("Content-Security-Policy"); csp != "frame-ancestors http://arcade.lan:8080" {
		t.Errorf("CSP for asset = %q", csp)
	}
}

func TestBridgeScript(t *testing.T) {
	h, _ := setup(t)
	w := get(h, BridgePath, nil)
	body := w.Body.String()
	for _, want := range []string{`"launcher":"http://arcade.lan:8080"`, `"submitPath":"/api/scores"`, `"a":"Space"`, "/*bridge*/"} {
		if !strings.Contains(body, want) {
			t.Errorf("bridge script misses %s: %s", want, body)
		}
	}
	if w.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Errorf("nosniff missing")
	}
	if w2 := get(h, "/__arcade/other", nil); w2.Code != http.StatusNotFound {
		t.Errorf("reserved path reaches the game: %d", w2.Code)
	}
}
