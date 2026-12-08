package server

import (
	"bytes"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/rom/crishcrash/internal/config"
	"github.com/rom/crishcrash/internal/scores"
)

func newTestServer(t *testing.T) (*Server, http.Handler) {
	t.Helper()
	cfg := config.Default()
	cfg.RateLimit.RequestsPerMinute = 0
	store, err := scores.Open(filepath.Join(t.TempDir(), "s.json"), 100)
	if err != nil {
		t.Fatal(err)
	}
	web := fstest.MapFS{
		"index.html": {Data: []byte("<!doctype html><title>x</title>" + strings.Repeat(" ", 2000))},
		"js/a.js":    {Data: []byte(strings.Repeat("console.log(1);\n", 100))},
	}
	s, err := New(cfg, web, store, []byte("0123456789abcdef0123456789abcdef"), slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	return s, s.Handler()
}

func do(h http.Handler, method, path string, body any) *httptest.ResponseRecorder {
	var r io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		r = bytes.NewReader(b)
	}
	req := httptest.NewRequest(method, path, r)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, req)
	return w
}

func TestStaticAndHeaders(t *testing.T) {
	_, h := newTestServer(t)
	w := do(h, "GET", "/", nil)
	if w.Code != 200 || !strings.Contains(w.Body.String(), "<title>") {
		t.Fatalf("index: %d", w.Code)
	}
	for _, hd := range []string{"Content-Security-Policy", "X-Content-Type-Options", "X-Frame-Options", "Referrer-Policy"} {
		if w.Header().Get(hd) == "" {
			t.Errorf("missing header %s", hd)
		}
	}
	req := httptest.NewRequest("GET", "/js/a.js", nil)
	req.Header.Set("Accept-Encoding", "gzip, br")
	rw := httptest.NewRecorder()
	h.ServeHTTP(rw, req)
	if rw.Header().Get("Content-Encoding") != "gzip" {
		t.Error("expected gzip")
	}
	etag := rw.Header().Get("ETag")
	req = httptest.NewRequest("GET", "/js/a.js", nil)
	req.Header.Set("If-None-Match", etag)
	rw = httptest.NewRecorder()
	h.ServeHTTP(rw, req)
	if rw.Code != http.StatusNotModified {
		t.Errorf("etag: %d", rw.Code)
	}
	if do(h, "GET", "/nope", nil).Code != 404 {
		t.Error("missing file should 404")
	}
	if do(h, "DELETE", "/", nil).Code != 405 {
		t.Error("DELETE should be 405")
	}
}

func TestScoreFlow(t *testing.T) {
	s, h := newTestServer(t)
	base := time.Now()
	s.tokens.now = func() time.Time { return base }
	w := do(h, "POST", "/api/session", map[string]string{"difficulty": "hard"})
	if w.Code != 200 {
		t.Fatalf("session: %d %s", w.Code, w.Body)
	}
	var tok struct{ Token string }
	_ = json.Unmarshal(w.Body.Bytes(), &tok)

	s.tokens.now = func() time.Time { return base.Add(10 * time.Minute) }
	sub := map[string]any{"token": tok.Token, "name": " Ann ", "score": 5000, "level": 3, "difficulty": "hard"}

	bad := map[string]any{"token": tok.Token, "name": "Ann", "score": 5000, "level": 3, "difficulty": "easy"}
	if w := do(h, "POST", "/api/scores", bad); w.Code != 403 {
		t.Fatalf("difficulty mismatch accepted: %d", w.Code)
	}
	w = do(h, "POST", "/api/scores", sub)
	if w.Code != 200 {
		t.Fatalf("submit: %d %s", w.Code, w.Body)
	}
	var res submitResponse
	_ = json.Unmarshal(w.Body.Bytes(), &res)
	if res.Rank != 1 || res.Entries[0].Name != "Ann" {
		t.Fatalf("result: %+v", res)
	}
	if w := do(h, "POST", "/api/scores", sub); w.Code != 403 {
		t.Fatalf("token reuse accepted: %d", w.Code)
	}
	w = do(h, "GET", "/api/scores?difficulty=hard", nil)
	if !strings.Contains(w.Body.String(), `"Ann"`) {
		t.Fatalf("top list: %s", w.Body)
	}
	if w := do(h, "GET", "/api/scores?difficulty=bogus", nil); w.Code != 400 {
		t.Fatalf("bogus difficulty: %d", w.Code)
	}
}

func TestRejects(t *testing.T) {
	s, h := newTestServer(t)
	base := time.Now()
	s.tokens.now = func() time.Time { return base }
	tok, _ := s.tokens.Issue(2)
	// implausibly high score for 1 second of play
	w := do(h, "POST", "/api/scores", map[string]any{"token": tok, "name": "x", "score": 99999999, "level": 1, "difficulty": "normal"})
	if w.Code != 403 {
		t.Fatalf("implausible accepted: %d", w.Code)
	}
	// tampered token
	tam := []byte(tok)
	tam[5] ^= 1
	w = do(h, "POST", "/api/scores", map[string]any{"token": string(tam), "name": "x", "score": 10, "level": 1, "difficulty": "normal"})
	if w.Code != 403 {
		t.Fatalf("tampered accepted: %d", w.Code)
	}
	// unknown field, wrong content type, oversize body
	req := httptest.NewRequest("POST", "/api/session", strings.NewReader(`{"difficulty":"normal","x":1}`))
	req.Header.Set("Content-Type", "application/json")
	rw := httptest.NewRecorder()
	h.ServeHTTP(rw, req)
	if rw.Code != 400 {
		t.Fatalf("unknown field: %d", rw.Code)
	}
	req = httptest.NewRequest("POST", "/api/session", strings.NewReader(`{"difficulty":"normal"}`))
	req.Header.Set("Content-Type", "text/plain")
	rw = httptest.NewRecorder()
	h.ServeHTTP(rw, req)
	if rw.Code != 415 {
		t.Fatalf("content type: %d", rw.Code)
	}
	req = httptest.NewRequest("POST", "/api/session", strings.NewReader(`{"difficulty":"`+strings.Repeat("a", 20000)+`"}`))
	req.Header.Set("Content-Type", "application/json")
	rw = httptest.NewRecorder()
	h.ServeHTTP(rw, req)
	if rw.Code != 413 {
		t.Fatalf("oversize: %d", rw.Code)
	}
	// expired token
	s.tokens.now = func() time.Time { return base.Add(13 * time.Hour) }
	w = do(h, "POST", "/api/scores", map[string]any{"token": tok, "name": "x", "score": 10, "level": 1, "difficulty": "normal"})
	if w.Code != 403 {
		t.Fatalf("expired accepted: %d", w.Code)
	}
}

func TestRateLimiter(t *testing.T) {
	l := newLimiter(60, 2)
	now := time.Now()
	l.now = func() time.Time { return now }
	if !l.Allow("a") || !l.Allow("a") || l.Allow("a") {
		t.Fatal("burst not enforced")
	}
	if !l.Allow("b") {
		t.Fatal("keys must be independent")
	}
	now = now.Add(1100 * time.Millisecond)
	if !l.Allow("a") {
		t.Fatal("refill failed")
	}
}

func TestClientIP(t *testing.T) {
	r := httptest.NewRequest("GET", "/", nil)
	r.RemoteAddr = "10.0.0.1:1234"
	r.Header.Set("X-Forwarded-For", "1.2.3.4, 10.0.0.1")
	if clientIP(r, false) != "10.0.0.1" || clientIP(r, true) != "1.2.3.4" {
		t.Fatal("clientIP")
	}
}

func TestRedirect(t *testing.T) {
	s, _ := newTestServer(t)
	s.cfg.Port = 8443
	h := s.RedirectServer().Handler
	r := httptest.NewRequest("GET", "http://game.example:80/x?y=1", nil)
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != 301 || w.Header().Get("Location") != "https://game.example:8443/x?y=1" {
		t.Fatalf("%d %s", w.Code, w.Header().Get("Location"))
	}
}
