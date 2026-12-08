// Package gateway is the reverse proxy in front of every game.
//
// Each game is served on its own browser origin. The gateway
//
//   - starts idle games on demand and waits until they are healthy,
//   - forwards requests to the game's loopback port, keeping the original
//     Host header (some games compare Origin and Host) and adding
//     X-Forwarded-For so per-player rate limits keep working,
//   - removes the launcher's session cookie, so games never see it,
//   - lets the launcher (and only the launcher) frame the game: it drops
//     X-Frame-Options and rewrites the CSP frame-ancestors directive,
//   - injects the bridge script (/__arcade/bridge.js) into HTML pages. The
//     bridge connects the game with the launcher: exit hot keys, game-over
//     notification, shared input mapping and gamepad support.
package gateway

import (
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/rom/crishcrash/internal/arcade/config"
	"github.com/rom/crishcrash/internal/arcade/supervisor"
)

// BridgePath is the reserved path of the bridge script on every game
// origin. Requests below /__arcade/ never reach the game.
const BridgePath = "/__arcade/bridge.js"

// maxHTML bounds the size of an HTML page the gateway rewrites.
const maxHTML = 8 << 20

// Handler proxies one game.
type Handler struct {
	cfg        *config.Config
	index      int
	game       *supervisor.Game
	bridgeJS   []byte
	cookieName string
	log        *slog.Logger
	proxy      *httputil.ReverseProxy
}

// New returns the handler for catalog game index i. bridgeJS is the bridge
// script; cookieName the launcher's session cookie name.
func New(cfg *config.Config, i int, g *supervisor.Game, bridgeJS []byte, cookieName string, log *slog.Logger) *Handler {
	h := &Handler{cfg: cfg, index: i, game: g, bridgeJS: bridgeJS, cookieName: cookieName, log: log.With("game", g.ID())}
	target := &url.URL{Scheme: "http", Host: g.Upstream()}
	h.proxy = &httputil.ReverseProxy{
		Rewrite: func(pr *httputil.ProxyRequest) {
			pr.SetURL(target)
			pr.Out.Host = pr.In.Host // keep the public host name
			pr.SetXForwarded()
			if !cfg.TrustProxyHeaders {
				// Do not pass on addresses the client claims: games rate
				// limit by X-Forwarded-For.
				if ip, _, err := net.SplitHostPort(pr.In.RemoteAddr); err == nil {
					pr.Out.Header.Set("X-Forwarded-For", ip)
				}
			}
			h.scrubRequest(pr.Out)
		},
		Transport: &http.Transport{
			Proxy:                 nil, // never use HTTP(S)_PROXY for loopback games
			MaxIdleConnsPerHost:   64,
			IdleConnTimeout:       90 * time.Second,
			ResponseHeaderTimeout: 60 * time.Second,
			DisableCompression:    true,
		},
		FlushInterval:  -1, // stream server-sent events immediately
		ModifyResponse: h.modifyResponse,
		ErrorHandler: func(w http.ResponseWriter, r *http.Request, err error) {
			if errors.Is(err, context.Canceled) {
				return
			}
			h.log.Warn("proxy error", "path", r.URL.Path, "err", err)
			h.errorPage(w, r, http.StatusBadGateway, "The game server did not answer.")
		},
		ErrorLog: slog.NewLogLogger(log.Handler(), slog.LevelDebug),
	}
	return h
}

func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path == BridgePath {
		h.serveBridge(w, r)
		return
	}
	if strings.HasPrefix(r.URL.Path, "/__arcade/") {
		http.NotFound(w, r)
		return
	}
	h.game.Touch()
	if !h.game.IsRunning() {
		ctx, cancel := context.WithTimeout(r.Context(), h.game.Config().StartTimeout.Duration+2*time.Second)
		err := h.game.Ensure(ctx)
		cancel()
		if err != nil {
			st := h.game.Status()
			msg := "The game is starting. Please try again in a moment."
			if st.State == supervisor.Failed {
				msg = "The game is currently unavailable."
			}
			w.Header().Set("Retry-After", "3")
			h.errorPage(w, r, http.StatusServiceUnavailable, msg)
			return
		}
	}
	h.proxy.ServeHTTP(w, r)
}

// scrubRequest removes what the game must not see and what would defeat
// the HTML rewrite.
func (h *Handler) scrubRequest(out *http.Request) {
	// Session cookie of the launcher: in port routing all origins share
	// the host name, and cookies are not isolated by port.
	if cs := out.Cookies(); len(cs) > 0 {
		out.Header.Del("Cookie")
		var keep []string
		for _, c := range cs {
			if c.Name == h.cookieName || strings.HasPrefix(c.Name, "__Host-arcade") {
				continue
			}
			keep = append(keep, c.Name+"="+c.Value)
		}
		if len(keep) > 0 {
			out.Header.Set("Cookie", strings.Join(keep, "; "))
		}
	}
	out.Header.Del("Authorization-Arcade")
	// Pages are rewritten: never let the game answer 304 for a page, and
	// ask for identity encoding (assets keep their compression).
	if isDocumentRequest(out) {
		out.Header.Del("If-None-Match")
		out.Header.Del("If-Modified-Since")
		out.Header.Del("Accept-Encoding")
	}
}

func isDocumentRequest(r *http.Request) bool {
	switch r.Header.Get("Sec-Fetch-Dest") {
	case "document", "iframe", "frame":
		return true
	case "":
		return strings.Contains(r.Header.Get("Accept"), "text/html")
	}
	return false
}

var frameAncestorsRe = regexp.MustCompile(`(?i)frame-ancestors[^;]*`)

func (h *Handler) modifyResponse(resp *http.Response) error {
	hd := resp.Header
	launcher := h.cfg.LauncherOrigin(resp.Request.Host)

	// Allow framing by the launcher only.
	hd.Del("X-Frame-Options")
	fa := "frame-ancestors " + launcher
	if csp := hd.Values("Content-Security-Policy"); len(csp) > 0 {
		hd.Del("Content-Security-Policy")
		for _, v := range csp {
			if frameAncestorsRe.MatchString(v) {
				v = frameAncestorsRe.ReplaceAllString(v, fa)
			} else {
				v = strings.TrimRight(v, "; ") + "; " + fa
			}
			hd.Add("Content-Security-Policy", v)
		}
	} else {
		hd.Set("Content-Security-Policy", fa)
	}
	// Cross-Origin-Opener-Policy is meaningless in a frame; keep CORP and
	// COEP (the bridge is same-origin).
	hd.Del("Cross-Origin-Opener-Policy")
	// Games must not set cookies for the launcher's name.
	if cs := hd.Values("Set-Cookie"); len(cs) > 0 {
		hd.Del("Set-Cookie")
		for _, c := range cs {
			name, _, _ := strings.Cut(c, "=")
			name = strings.TrimSpace(name)
			if name == h.cookieName || strings.HasPrefix(name, "__Host-arcade") {
				continue
			}
			hd.Add("Set-Cookie", c)
		}
	}
	if h.cfg.TLS.Enabled && h.cfg.TLS.HSTS && hd.Get("Strict-Transport-Security") == "" {
		hd.Set("Strict-Transport-Security", "max-age=31536000")
	}

	ct := strings.ToLower(hd.Get("Content-Type"))
	if resp.StatusCode != http.StatusOK || !strings.HasPrefix(ct, "text/html") || resp.Request.Method == http.MethodHead {
		return nil
	}
	return h.injectBridge(resp)
}

var headRe = regexp.MustCompile(`(?i)<head(\s[^>]*)?>`)

// injectBridge inserts the bridge <script> as the first element of <head>,
// before any game script runs.
func (h *Handler) injectBridge(resp *http.Response) error {
	var r io.Reader = resp.Body
	switch strings.ToLower(resp.Header.Get("Content-Encoding")) {
	case "", "identity":
	case "gzip":
		zr, err := gzip.NewReader(resp.Body)
		if err != nil {
			return err
		}
		defer zr.Close()
		r = zr
	default:
		return nil // unknown encoding: pass the page through unchanged
	}
	body, err := io.ReadAll(io.LimitReader(r, maxHTML+1))
	resp.Body.Close()
	if err != nil {
		return err
	}
	if len(body) > maxHTML {
		return fmt.Errorf("HTML page larger than %d bytes", maxHTML)
	}
	tag := []byte(`<script src="` + BridgePath + `"></script>`)
	if loc := headRe.FindIndex(body); loc != nil {
		body = append(body[:loc[1]:loc[1]], append(tag, body[loc[1]:]...)...)
	} else {
		body = append(tag, body...)
	}
	hd := resp.Header
	hd.Del("Content-Encoding")
	hd.Del("Content-Length")
	hd.Del("ETag")
	hd.Del("Last-Modified")
	hd.Set("Cache-Control", "no-store")
	resp.Body = io.NopCloser(bytes.NewReader(body))
	resp.ContentLength = int64(len(body))
	return nil
}

// BridgeConfig is passed to the bridge script.
type BridgeConfig struct {
	Launcher      string            `json:"launcher"` // origin allowed to talk to the game
	Game          string            `json:"game"`
	Title         string            `json:"title"`
	SubmitPath    string            `json:"submitPath,omitempty"`
	NativeGamepad bool              `json:"nativeGamepad"`
	Keys          map[string]string `json:"keys"`
}

func (h *Handler) serveBridge(w http.ResponseWriter, r *http.Request) {
	g := h.game.Config()
	bc := BridgeConfig{
		Launcher: h.cfg.LauncherOrigin(r.Host), Game: g.ID, Title: g.Title,
		NativeGamepad: g.NativeGamepad, Keys: g.Keys,
	}
	if g.HighScores != nil {
		bc.SubmitPath = g.HighScores.SubmitPath
	}
	if bc.Keys == nil {
		bc.Keys = map[string]string{}
	}
	b, _ := json.Marshal(bc)
	w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
	fmt.Fprintf(w, "(function(){var c=%s;\n", b)
	w.Write(h.bridgeJS)
	io.WriteString(w, "\n})();\n")
}

func (h *Handler) errorPage(w http.ResponseWriter, r *http.Request, code int, msg string) {
	w.Header().Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors "+h.cfg.LauncherOrigin(r.Host))
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(code)
	title := html.EscapeString(h.game.Config().Title)
	fmt.Fprintf(w, `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>%s</title><style>html,body{height:100%%;margin:0;background:#07051a;color:#e9e6ff;font:16px system-ui,sans-serif;display:grid;place-items:center;text-align:center}
h1{font-size:22px;letter-spacing:.1em;text-transform:uppercase;color:#ff4fd8}p{opacity:.8}</style>
<div><h1>%s</h1><p>%s</p><p>%d</p></div>`, title, title, html.EscapeString(msg), code)
}
