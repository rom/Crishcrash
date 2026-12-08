package server

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"time"

	"github.com/rom/crishcrash/internal/arcade/config"
	"github.com/rom/crishcrash/internal/arcade/halloffame"
	"github.com/rom/crishcrash/internal/arcade/hub"
	"github.com/rom/crishcrash/internal/arcade/supervisor"
)

// GameInfo is a catalog entry as the launcher UI sees it.
type GameInfo struct {
	ID            string            `json:"id"`
	Title         string            `json:"title"`
	Tagline       string            `json:"tagline"`
	Description   string            `json:"description"`
	Genre         string            `json:"genre"`
	Year          int               `json:"year,omitempty"`
	Color         string            `json:"color"`
	Cover         string            `json:"cover,omitempty"`
	Players       string            `json:"players"`
	Tags          []string          `json:"tags,omitempty"`
	Controls      []config.Control  `json:"controls,omitempty"`
	Keys          map[string]string `json:"keys,omitempty"`
	NativeGamepad bool              `json:"nativeGamepad"`
	URL           string            `json:"url"`
	Origin        string            `json:"origin"`
	State         supervisor.State  `json:"state"`
	HasScores     bool              `json:"hasScores"`
	Best          *halloffame.Entry `json:"best,omitempty"`
	Playing       int               `json:"playing"`
}

func (s *Server) handleConfig(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"version":        Version,
		"chat":           s.cfg.Chat.Enabled,
		"chatMaxLength":  s.cfg.Chat.MaxLength,
		"needPassphrase": len(s.passphrase) > 0,
		"buttons":        config.VirtualButtons,
		"routing":        s.cfg.Routing.Mode,
		"origin":         s.cfg.LauncherOrigin(r.Host),
	})
}

func (s *Server) games(r *http.Request) []GameInfo {
	board := s.hof.Board(1)
	playing := map[string]int{}
	for _, p := range s.hub.Online() {
		if p.Game != "" {
			playing[p.Game]++
		}
	}
	var out []GameInfo
	for i, g := range s.cfg.Games {
		if g.Disabled {
			continue
		}
		gi := GameInfo{
			ID: g.ID, Title: g.Title, Tagline: g.Tagline, Description: g.Description, Genre: g.Genre,
			Year: g.Year, Color: g.Color, Cover: g.Cover, Players: g.Players, Tags: g.Tags,
			Controls: g.Controls, Keys: g.Keys, NativeGamepad: g.NativeGamepad,
			Origin: s.cfg.GameOrigin(i, r.Host), HasScores: g.HighScores != nil,
			Playing: playing[g.ID],
		}
		gi.URL = gi.Origin + "/"
		if pg, ok := s.sup.Game(g.ID); ok {
			gi.State = pg.Status().State
		}
		if es := board.Games[g.ID]; len(es) > 0 {
			e := es[0]
			gi.Best = &e
		}
		out = append(out, gi)
	}
	return out
}

func (s *Server) handleGames(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"games": s.games(r)})
}

func (s *Server) handleScores(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.hof.Board(10))
}

func (s *Server) handleMe(w http.ResponseWriter, r *http.Request) {
	p, ok := s.hub.Lookup(s.token(r))
	if !ok {
		writeJSON(w, http.StatusOK, map[string]any{"player": nil, "needPassphrase": len(s.passphrase) > 0})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"player": p})
}

func (s *Server) setCookie(w http.ResponseWriter, tok string, maxAge int) {
	http.SetCookie(w, &http.Cookie{
		Name: s.cookieName, Value: tok, Path: "/", MaxAge: maxAge,
		HttpOnly: true, Secure: s.cfg.TLS.Enabled, SameSite: http.SameSiteStrictMode,
	})
}

func (s *Server) handleJoin(w http.ResponseWriter, r *http.Request) {
	if !s.joinLim.Allow(clientIP(r, s.cfg.TrustProxyHeaders)) {
		writeError(w, http.StatusTooManyRequests, "too many attempts, try again in a minute")
		return
	}
	var req struct {
		Name       string `json:"name"`
		Passphrase string `json:"passphrase"`
	}
	if err := readJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if len(s.passphrase) > 0 {
		a := sha256.Sum256([]byte(req.Passphrase))
		b := sha256.Sum256(s.passphrase)
		if subtle.ConstantTimeCompare(a[:], b[:]) != 1 {
			writeError(w, http.StatusForbidden, "wrong passphrase")
			return
		}
	}
	if old := s.token(r); old != "" {
		s.hub.Leave(old)
	}
	tok, p, err := s.hub.Join(req.Name)
	if err != nil {
		code := http.StatusBadRequest
		if errors.Is(err, hub.ErrNameTaken) {
			code = http.StatusConflict
		}
		writeError(w, code, err.Error())
		return
	}
	s.setCookie(w, tok, int(s.cfg.Access.SessionTTL.Seconds()))
	s.log.Info("player joined", "name", p.Name, "ip", clientIP(r, s.cfg.TrustProxyHeaders))
	writeJSON(w, http.StatusOK, map[string]any{"player": p})
}

func (s *Server) handleRename(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name string `json:"name"`
	}
	if err := readJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	p, err := s.hub.Rename(tokenOf(r), req.Name)
	if err != nil {
		code := http.StatusBadRequest
		if errors.Is(err, hub.ErrNameTaken) {
			code = http.StatusConflict
		}
		writeError(w, code, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"player": p})
}

func (s *Server) handleLogout(w http.ResponseWriter, r *http.Request) {
	s.hub.Leave(tokenOf(r))
	s.setCookie(w, "", -1)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

// handleEvents is the server-sent event stream of a launcher page.
func (s *Server) handleEvents(w http.ResponseWriter, r *http.Request) {
	tok := tokenOf(r)
	ch, cancel, err := s.hub.Subscribe(tok)
	if err != nil {
		writeError(w, http.StatusServiceUnavailable, err.Error())
		return
	}
	defer cancel()
	s.streams.Add(1)
	defer s.streams.Add(-1)

	rc := http.NewResponseController(w)
	h := w.Header()
	h.Set("Content-Type", "text/event-stream")
	h.Set("Cache-Control", "no-store")
	h.Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)

	send := func(e hub.Event) error {
		b, err := json.Marshal(e.Data)
		if err != nil {
			return err
		}
		if _, err := fmt.Fprintf(w, "event: %s\ndata: %s\n\n", e.Type, b); err != nil {
			return err
		}
		return rc.Flush()
	}
	me, _ := s.hub.Lookup(tok)
	hello := map[string]any{
		"me": me, "online": s.hub.Online(), "chat": s.hub.History(),
		"games": s.sup.Statuses(),
	}
	if err := send(hub.Event{Type: "hello", Data: hello}); err != nil {
		return
	}
	ping := time.NewTicker(25 * time.Second)
	defer ping.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case e, ok := <-ch:
			if !ok {
				_ = send(hub.Event{Type: "kicked", Data: nil})
				return
			}
			if err := send(e); err != nil {
				return
			}
		case <-ping.C:
			if _, err := fmt.Fprint(w, ": ping\n\n"); err != nil {
				return
			}
			if err := rc.Flush(); err != nil {
				return
			}
		}
	}
}

func (s *Server) handleChat(w http.ResponseWriter, r *http.Request) {
	if !s.cfg.Chat.Enabled {
		writeError(w, http.StatusForbidden, "chat is disabled")
		return
	}
	if !s.chatLim.Allow(clientIP(r, s.cfg.TrustProxyHeaders)) {
		writeError(w, http.StatusTooManyRequests, hub.ErrRate.Error())
		return
	}
	var req struct {
		Text string `json:"text"`
	}
	if err := readJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	m, err := s.hub.Say(tokenOf(r), req.Text)
	if err != nil {
		code := http.StatusBadRequest
		if errors.Is(err, hub.ErrRate) {
			code = http.StatusTooManyRequests
		} else if errors.Is(err, hub.ErrMuted) {
			code = http.StatusForbidden
		}
		writeError(w, code, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, m)
}

func (s *Server) handlePresence(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Game string `json:"game"`
	}
	if err := readJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	title := ""
	if req.Game != "" {
		i := s.cfg.GameIndex(req.Game)
		if i < 0 || s.cfg.Games[i].Disabled {
			writeError(w, http.StatusNotFound, "no such game")
			return
		}
		title = s.cfg.Games[i].Title
	}
	s.hub.SetPlaying(tokenOf(r), req.Game, title)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) gameFromPath(w http.ResponseWriter, r *http.Request) (*supervisor.Game, int, bool) {
	id := r.PathValue("id")
	i := s.cfg.GameIndex(id)
	g, ok := s.sup.Game(id)
	if i < 0 || !ok {
		writeError(w, http.StatusNotFound, "no such game")
		return nil, 0, false
	}
	return g, i, true
}

func (s *Server) handleStart(w http.ResponseWriter, r *http.Request) {
	g, i, ok := s.gameFromPath(w, r)
	if !ok {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), g.Config().StartTimeout.Duration+5*time.Second)
	defer cancel()
	if err := g.Ensure(ctx); err != nil {
		st := g.Status()
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"error": "the game could not be started", "state": st.State, "detail": st.LastError})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"url": s.cfg.GameOrigin(i, r.Host) + "/", "state": supervisor.Running})
}

// handlePlayed is called by the launcher after the bridge reported a
// finished round; the hall of fame then re-reads the game's list.
func (s *Server) handlePlayed(w http.ResponseWriter, r *http.Request) {
	g, _, ok := s.gameFromPath(w, r)
	if !ok {
		return
	}
	s.hof.Refresh(g.ID())
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

// --- administration ----------------------------------------------------------

func (s *Server) handleAdminStatus(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"version": Version, "uptime": time.Since(s.started).Round(time.Second).String(),
		"games": s.sup.Statuses(), "online": s.hub.Online(), "streams": s.streams.Load(),
	})
}

func (s *Server) handleAdminLogs(w http.ResponseWriter, r *http.Request) {
	g, _, ok := s.gameFromPath(w, r)
	if !ok {
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"id": g.ID(), "status": g.Status(), "logs": g.Logs()})
}

func (s *Server) handleAdminRestart(w http.ResponseWriter, r *http.Request) {
	g, _, ok := s.gameFromPath(w, r)
	if !ok {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	g.Restart(ctx)
	s.log.Info("game restarted by admin", "game", g.ID())
	writeJSON(w, http.StatusOK, g.Status())
}

func (s *Server) handleAdminAnnounce(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Text string `json:"text"`
	}
	if err := readJSON(r, &req); err != nil || req.Text == "" {
		writeError(w, http.StatusBadRequest, "text required")
		return
	}
	s.hub.Announce(req.Text)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleAdminMute(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name  string `json:"name"`
		Muted bool   `json:"muted"`
	}
	if err := readJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := s.hub.Mute(req.Name, req.Muted); err != nil {
		writeError(w, http.StatusNotFound, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleAdminKick(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name    string `json:"name"`
		Minutes int    `json:"minutes"`
	}
	if err := readJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if req.Minutes <= 0 {
		req.Minutes = 60
	}
	if err := s.hub.Kick(req.Name, time.Duration(req.Minutes)*time.Minute); err != nil {
		writeError(w, http.StatusNotFound, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleAdminClearChat(w http.ResponseWriter, r *http.Request) {
	s.hub.ClearChat()
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}
