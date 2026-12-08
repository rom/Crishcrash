package server

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"time"

	"github.com/rom/crishcrash/internal/config"
	"github.com/rom/crishcrash/internal/scores"
)

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

// decodeJSON decodes a size limited, strict JSON request body.
func (s *Server) decodeJSON(w http.ResponseWriter, r *http.Request, v any) bool {
	if ct := r.Header.Get("Content-Type"); ct != "application/json" && ct != "application/json; charset=utf-8" {
		writeError(w, http.StatusUnsupportedMediaType, "content type must be application/json")
		return false
	}
	r.Body = http.MaxBytesReader(w, r.Body, s.cfg.MaxBodyBytes)
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		var mbe *http.MaxBytesError
		if errors.As(err, &mbe) {
			writeError(w, http.StatusRequestEntityTooLarge, "request too large")
		} else {
			writeError(w, http.StatusBadRequest, "invalid JSON")
		}
		return false
	}
	if _, err := dec.Token(); err != io.EOF {
		writeError(w, http.StatusBadRequest, "trailing data")
		return false
	}
	return true
}

func difficultyIndex(d string) int {
	for i, v := range config.Difficulties {
		if v == d {
			return i
		}
	}
	return -1
}

type configResponse struct {
	Version           string   `json:"version"`
	Difficulties      []string `json:"difficulties"`
	Themes            []string `json:"themes"`
	DefaultDifficulty string   `json:"defaultDifficulty"`
	DefaultTheme      string   `json:"defaultTheme"`
	MaxNameLength     int      `json:"maxNameLength"`
	TopN              int      `json:"topN"`
	Motd              string   `json:"motd,omitempty"`
}

func (s *Server) handleConfig(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, configResponse{
		Version:           Version,
		Difficulties:      config.Difficulties,
		Themes:            config.Themes,
		DefaultDifficulty: s.cfg.Game.DefaultDifficulty,
		DefaultTheme:      s.cfg.Game.DefaultTheme,
		MaxNameLength:     s.cfg.Game.MaxNameLength,
		TopN:              s.cfg.Game.TopN,
		Motd:              s.cfg.Game.Motd,
	})
}

func (s *Server) handleSession(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Difficulty string `json:"difficulty"`
	}
	if !s.decodeJSON(w, r, &req) {
		return
	}
	d := difficultyIndex(req.Difficulty)
	if d < 0 {
		writeError(w, http.StatusBadRequest, "unknown difficulty")
		return
	}
	tok, err := s.tokens.Issue(d)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "cannot create session")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"token": tok})
}

type topResponse struct {
	Difficulty string         `json:"difficulty"`
	Entries    []scores.Entry `json:"entries"`
}

func (s *Server) handleTop(w http.ResponseWriter, r *http.Request) {
	d := r.URL.Query().Get("difficulty")
	if d == "" {
		d = "all"
	}
	if d != "all" && difficultyIndex(d) < 0 {
		writeError(w, http.StatusBadRequest, "unknown difficulty")
		return
	}
	writeJSON(w, http.StatusOK, topResponse{Difficulty: d, Entries: s.store.Top(s.cfg.Game.TopN, d)})
}

type submitRequest struct {
	Token      string `json:"token"`
	Name       string `json:"name"`
	Score      int64  `json:"score"`
	Level      int    `json:"level"`
	Difficulty string `json:"difficulty"`
}

type submitResponse struct {
	Rank           int            `json:"rank"`
	RankDifficulty int            `json:"rankDifficulty"`
	Entries        []scores.Entry `json:"entries"`
}

// maxLevel bounds the level number a client may report.
const maxLevel = 999

func (s *Server) handleSubmit(w http.ResponseWriter, r *http.Request) {
	var req submitRequest
	if !s.decodeJSON(w, r, &req) {
		return
	}
	d := difficultyIndex(req.Difficulty)
	if d < 0 {
		writeError(w, http.StatusBadRequest, "unknown difficulty")
		return
	}
	name := scores.SanitizeName(req.Name, s.cfg.Game.MaxNameLength)
	if name == "" {
		writeError(w, http.StatusBadRequest, "name required")
		return
	}
	if req.Score <= 0 || req.Level < 1 || req.Level > maxLevel {
		writeError(w, http.StatusBadRequest, "invalid score")
		return
	}
	ti, err := s.tokens.Parse(req.Token)
	if err != nil {
		writeError(w, http.StatusForbidden, err.Error())
		return
	}
	if ti.difficulty != d {
		writeError(w, http.StatusForbidden, "difficulty does not match session")
		return
	}
	elapsed := s.tokens.now().Sub(ti.start)
	secs := int64(elapsed / time.Second)
	if secs < 1 {
		secs = 1
	}
	if req.Score > secs*int64(s.cfg.Game.MaxPointsPerSecond)+10000 {
		s.log.Warn("implausible score rejected", "name", name, "score", req.Score, "seconds", secs,
			"ip", clientIP(r, s.cfg.TrustProxyHeaders))
		writeError(w, http.StatusForbidden, "implausible score")
		return
	}
	if err := s.tokens.Consume(ti); err != nil {
		writeError(w, http.StatusForbidden, err.Error())
		return
	}
	e := scores.Entry{
		Name: name, Score: req.Score, Level: req.Level, Difficulty: req.Difficulty,
		Seconds: secs, Date: time.Now().UTC().Truncate(time.Second),
	}
	rank, rankD, err := s.store.Add(e)
	if err != nil {
		s.log.Error("saving scores", "err", err)
		writeError(w, http.StatusInternalServerError, "cannot save score")
		return
	}
	s.log.Info("score submitted", "name", name, "score", req.Score, "level", req.Level,
		"difficulty", req.Difficulty, "rank", rank)
	writeJSON(w, http.StatusOK, submitResponse{Rank: rank, RankDifficulty: rankD, Entries: s.store.Top(s.cfg.Game.TopN, "all")})
}
