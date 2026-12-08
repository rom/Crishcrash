package server

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/rom/crishcrash/arcade/web"
	"github.com/rom/crishcrash/internal/arcade/config"
	"github.com/rom/crishcrash/internal/arcade/gateway"
	"github.com/rom/crishcrash/internal/arcade/halloffame"
	"github.com/rom/crishcrash/internal/arcade/hub"
	"github.com/rom/crishcrash/internal/arcade/supervisor"
)

func newServer(t *testing.T, mutate func(*config.Config)) (*Server, http.Handler) {
	t.Helper()
	cfg := config.Default()
	cfg.Games = []config.Game{{ID: "demo", Title: "Demo", Mode: "external", Upstream: "127.0.0.1:1", HealthPath: "/"}}
	if mutate != nil {
		mutate(cfg)
	}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	h := hub.New(hub.Options{History: 10, MaxLength: 100, PerMinute: 10, MaxStreams: 5, MaxSessions: 10, SessionTTL: time.Hour, Log: log})
	s, err := New(Options{
		Config: cfg, UI: web.FS(), Hub: h, Supervisor: supervisor.New(cfg, "", nil, log),
		HoF: halloffame.New("", 10, time.Minute, nil, log), Log: log, AdminToken: "s3cret-admin-token",
	})
	if err != nil {
		t.Fatal(err)
	}
	s.SetGateways(make([]*gateway.Handler, len(cfg.Games)))
	return s, s.LauncherHandler()
}

type req struct {
	method, path, body string
	hdr                map[string]string
}

func do(h http.Handler, r req) *httptest.ResponseRecorder {
	hr := httptest.NewRequest(r.method, "http://arcade.lan:8080"+r.path, strings.NewReader(r.body))
	if r.body != "" {
		hr.Header.Set("Content-Type", "application/json")
	}
	for k, v := range r.hdr {
		hr.Header.Set(k, v)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, hr)
	return w
}

func TestJoinNeedsCSRFHeader(t *testing.T) {
	_, h := newServer(t, nil)
	body := `{"name":"Pixel Pilot"}`
	if w := do(h, req{"POST", "/api/session", body, nil}); w.Code != http.StatusForbidden {
		t.Errorf("join without X-Arcade: %d", w.Code)
	}
	if w := do(h, req{"POST", "/api/session", body, map[string]string{"X-Arcade": "1", "Origin": "http://arcade.lan:8081"}}); w.Code != http.StatusForbidden {
		t.Errorf("join from a game origin: %d", w.Code)
	}
	if w := do(h, req{"POST", "/api/session", body, map[string]string{"X-Arcade": "1", "Sec-Fetch-Site": "cross-site"}}); w.Code != http.StatusForbidden {
		t.Errorf("cross-site join: %d", w.Code)
	}
	w := do(h, req{"POST", "/api/session", body, map[string]string{"X-Arcade": "1", "Origin": "http://arcade.lan:8080", "Sec-Fetch-Site": "same-origin"}})
	if w.Code != http.StatusOK {
		t.Fatalf("join: %d %s", w.Code, w.Body)
	}
	c := w.Result().Cookies()
	if len(c) != 1 || c[0].Name != "arcade_sid" || !c[0].HttpOnly || c[0].SameSite != http.SameSiteStrictMode {
		t.Fatalf("session cookie %+v", c)
	}
	// the cookie identifies the player
	me := do(h, req{"GET", "/api/me", "", map[string]string{"Cookie": "arcade_sid=" + c[0].Value}})
	var got struct{ Player struct{ Name string } }
	json.Unmarshal(me.Body.Bytes(), &got)
	if got.Player.Name != "Pixel Pilot" {
		t.Errorf("/api/me = %s", me.Body)
	}
	// player endpoints need the cookie
	if w := do(h, req{"POST", "/api/chat", `{"text":"hi"}`, map[string]string{"X-Arcade": "1"}}); w.Code != http.StatusUnauthorized {
		t.Errorf("chat without session: %d", w.Code)
	}
	if w := do(h, req{"POST", "/api/chat", `{"text":"hi"}`, map[string]string{"X-Arcade": "1", "Cookie": "arcade_sid=" + c[0].Value}}); w.Code != http.StatusOK {
		t.Errorf("chat: %d %s", w.Code, w.Body)
	}
}

func TestOversizedBodyRefused(t *testing.T) {
	_, h := newServer(t, nil)
	big := `{"name":"` + strings.Repeat("a", 20<<10) + `"}`
	if w := do(h, req{"POST", "/api/session", big, map[string]string{"X-Arcade": "1"}}); w.Code < 400 {
		t.Errorf("20 KiB body accepted: %d", w.Code)
	}
}

func TestSecurityHeaders(t *testing.T) {
	_, h := newServer(t, nil)
	w := do(h, req{"GET", "/", "", nil})
	if w.Code != 200 {
		t.Fatalf("index: %d", w.Code)
	}
	csp := w.Header().Get("Content-Security-Policy")
	for _, want := range []string{"default-src 'none'", "script-src 'self'", "frame-src http://arcade.lan:8081", "frame-ancestors 'none'"} {
		if !strings.Contains(csp, want) {
			t.Errorf("CSP misses %q: %s", want, csp)
		}
	}
	for k, v := range map[string]string{"X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer"} {
		if w.Header().Get(k) != v {
			t.Errorf("%s = %q", k, w.Header().Get(k))
		}
	}
	// the bridge source is not served from the launcher origin
	if w := do(h, req{"GET", "/bridge/bridge.js", "", nil}); w.Code != http.StatusNotFound {
		t.Errorf("bridge source served by the launcher: %d", w.Code)
	}
}

func TestHostCheck(t *testing.T) {
	_, h := newServer(t, func(c *config.Config) { c.PublicHost = "arcade.lan" })
	hr := httptest.NewRequest("GET", "http://rebind.attacker.example:8080/api/me", nil)
	w := httptest.NewRecorder()
	h.ServeHTTP(w, hr)
	if w.Code != http.StatusMisdirectedRequest {
		t.Errorf("foreign Host accepted: %d", w.Code)
	}
}

func TestAdminAuthAndThrottle(t *testing.T) {
	_, h := newServer(t, nil)
	if w := do(h, req{"GET", "/api/admin/status", "", nil}); w.Code != http.StatusUnauthorized {
		t.Errorf("no token: %d", w.Code)
	}
	if w := do(h, req{"GET", "/api/admin/status", "", map[string]string{"Authorization": "Bearer s3cret-admin-token"}}); w.Code != http.StatusOK {
		t.Errorf("valid token: %d %s", w.Code, w.Body)
	}
	limited := false
	for i := 0; i < 40; i++ {
		w := do(h, req{"GET", "/api/admin/status", "", map[string]string{"Authorization": "Bearer guess"}})
		if w.Code == http.StatusTooManyRequests {
			limited = true
			break
		}
	}
	if !limited {
		t.Fatal("token guessing is not throttled")
	}
	// once throttled, even the right token waits: guessing cannot continue
	if w := do(h, req{"GET", "/api/admin/status", "", map[string]string{"Authorization": "Bearer s3cret-admin-token"}}); w.Code != http.StatusTooManyRequests {
		t.Errorf("throttle bypassed: %d", w.Code)
	}
}

func TestClientIPUsesLastForwardedEntry(t *testing.T) {
	r := httptest.NewRequest("GET", "/", nil)
	r.RemoteAddr = "127.0.0.1:5000"
	r.Header.Set("X-Forwarded-For", "6.6.6.6, 203.0.113.7")
	if got := clientIP(r, true); got != "203.0.113.7" {
		t.Errorf("trusted proxy: %s", got)
	}
	if got := clientIP(r, false); got != "127.0.0.1" {
		t.Errorf("untrusted: %s", got)
	}
}
