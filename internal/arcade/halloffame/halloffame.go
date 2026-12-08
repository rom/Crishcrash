// Package halloffame builds the arcade's shared high score table.
//
// Scores are not reported by browsers (that would be trivial to forge).
// Instead the launcher reads each game's own top list over loopback. The
// games validate submissions themselves (session tokens, plausibility
// checks), so the hall of fame is exactly as trustworthy as the games.
package halloffame

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/rom/crishcrash/internal/arcade/config"
	"github.com/rom/crishcrash/internal/arcade/hub"
)

// Entry is one score of the hall of fame.
type Entry struct {
	Name   string    `json:"name"`
	Score  int64     `json:"score"`
	Detail string    `json:"detail,omitempty"`
	Date   time.Time `json:"date,omitempty"`
}

// Champion is a player's medal count over all games.
type Champion struct {
	Name   string   `json:"name"`
	Points int      `json:"points"` // gold 3, silver 2, bronze 1
	Gold   int      `json:"gold"`
	Silver int      `json:"silver"`
	Bronze int      `json:"bronze"`
	Games  []string `json:"games"` // games with a medal
}

// Board is the complete hall of fame.
type Board struct {
	Games     map[string][]Entry `json:"games"`
	Champions []Champion         `json:"champions"`
	Updated   time.Time          `json:"updated"`
}

// Source is a game the poller reads.
type Source struct {
	ID       string
	Title    string
	Upstream func() (string, bool) // host:port and whether the game is up
	Spec     config.HighScores
	Host     string // Host header to send
}

// HoF polls the games and keeps the merged table.
type HoF struct {
	dir      string
	keep     int
	interval time.Duration
	sources  []Source
	log      *slog.Logger
	cli      *http.Client
	onRecord func(game, title string, e Entry)
	onUpdate func()

	mu      sync.Mutex
	games   map[string][]Entry
	updated time.Time
	kick    chan string
	lastReq map[string]time.Time
}

// New creates the hall of fame.
func New(dir string, keep int, interval time.Duration, sources []Source, log *slog.Logger) *HoF {
	h := &HoF{
		dir: dir, keep: keep, interval: interval, sources: sources, log: log,
		games: map[string][]Entry{}, kick: make(chan string, 16), lastReq: map[string]time.Time{},
		cli: &http.Client{
			Timeout:       5 * time.Second,
			Transport:     &http.Transport{Proxy: nil, MaxIdleConnsPerHost: 2},
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		},
	}
	h.load()
	return h
}

// OnRecord is called when a game gets a new top score.
func (h *HoF) OnRecord(f func(game, title string, e Entry)) { h.onRecord = f }

// OnUpdate is called when the table changed.
func (h *HoF) OnUpdate(f func()) { h.onUpdate = f }

// Refresh asks for an early poll of one game (rate limited per game).
func (h *HoF) Refresh(id string) bool {
	h.mu.Lock()
	if time.Since(h.lastReq[id]) < 3*time.Second {
		h.mu.Unlock()
		return false
	}
	h.lastReq[id] = time.Now()
	h.mu.Unlock()
	select {
	case h.kick <- id:
		return true
	default:
		return false
	}
}

// Run polls until ctx ends.
func (h *HoF) Run(ctx context.Context) {
	t := time.NewTicker(h.interval)
	defer t.Stop()
	first := time.NewTimer(5 * time.Second) // give the games time to start
	defer first.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-first.C:
			h.pollAll(ctx)
		case <-t.C:
			h.pollAll(ctx)
		case id := <-h.kick:
			// a game just submitted a score; give it a moment to store it
			select {
			case <-time.After(750 * time.Millisecond):
			case <-ctx.Done():
				return
			}
			for _, s := range h.sources {
				if s.ID == id {
					h.poll(ctx, s)
				}
			}
		}
	}
}

func (h *HoF) pollAll(ctx context.Context) {
	for _, s := range h.sources {
		if ctx.Err() != nil {
			return
		}
		h.poll(ctx, s)
	}
}

func (h *HoF) poll(ctx context.Context, s Source) {
	up, ok := s.Upstream()
	if !ok {
		return // do not wake idle games just to read their scores
	}
	var all []Entry
	for _, p := range s.Spec.Paths {
		es, err := h.fetch(ctx, up, s, p)
		if err != nil {
			h.log.Debug("hall of fame: poll failed", "game", s.ID, "path", p, "err", err)
			return
		}
		all = append(all, es...)
	}
	h.merge(s, all)
}

func (h *HoF) fetch(ctx context.Context, upstream string, s Source, path string) ([]Entry, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "http://"+upstream+path, nil)
	if err != nil {
		return nil, err
	}
	if s.Host != "" {
		req.Host = s.Host
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "arcade-halloffame")
	req.Header.Set("X-Forwarded-For", "127.0.0.1")
	resp, err := h.cli.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	b, err := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if err != nil {
		return nil, err
	}
	return Extract(b, s.Spec)
}

// Extract reads the entries of a game's JSON score list.
func Extract(b []byte, spec config.HighScores) ([]Entry, error) {
	var doc any
	if err := json.Unmarshal(b, &doc); err != nil {
		return nil, err
	}
	items := listAt(doc, splitPath(spec.List))
	var out []Entry
	for _, it := range items {
		name, _ := lookup(it, spec.Name).(string)
		name = hub.CleanText(name, 24)
		score, ok := toInt(lookup(it, spec.Score))
		if !ok || name == "" {
			continue
		}
		e := Entry{Name: name, Score: score}
		if spec.Detail != "" {
			if d := hub.CleanText(toString(lookup(it, spec.Detail)), 32); d != "" {
				e.Detail = spec.DetailPrefix + d
			}
		}
		if spec.Date != "" {
			e.Date = toTime(lookup(it, spec.Date))
		}
		out = append(out, e)
	}
	if items == nil {
		return nil, errors.New("score list not found in response")
	}
	return out, nil
}

func splitPath(p string) []string {
	if p == "" {
		return nil
	}
	return strings.Split(p, ".")
}

// listAt walks a dotted path; "*" flattens object values or arrays.
func listAt(v any, path []string) []any {
	if len(path) == 0 {
		if a, ok := v.([]any); ok {
			return a
		}
		return nil
	}
	seg := path[0]
	switch t := v.(type) {
	case map[string]any:
		if seg == "*" {
			keys := make([]string, 0, len(t))
			for k := range t {
				keys = append(keys, k)
			}
			sort.Strings(keys)
			out := []any{}
			for _, k := range keys {
				out = append(out, listAt(t[k], path[1:])...)
			}
			return out
		}
		return listAt(t[seg], path[1:])
	case []any:
		if seg == "*" {
			out := []any{}
			for _, x := range t {
				out = append(out, listAt(x, path[1:])...)
			}
			return out
		}
	}
	return nil
}

func lookup(v any, path string) any {
	for _, seg := range splitPath(path) {
		m, ok := v.(map[string]any)
		if !ok {
			return nil
		}
		v = m[seg]
	}
	return v
}

func toInt(v any) (int64, bool) {
	switch t := v.(type) {
	case float64:
		if t < -1e15 || t > 1e15 {
			return 0, false
		}
		return int64(t), true
	case string:
		n, err := strconv.ParseInt(t, 10, 64)
		return n, err == nil
	}
	return 0, false
}

func toString(v any) string {
	switch t := v.(type) {
	case string:
		return t
	case float64:
		return strconv.FormatFloat(t, 'f', -1, 64)
	case bool:
		if t {
			return "yes"
		}
		return ""
	}
	return ""
}

func toTime(v any) time.Time {
	switch t := v.(type) {
	case string:
		if tm, err := time.Parse(time.RFC3339Nano, t); err == nil {
			return tm.UTC()
		}
	case float64:
		if t > 1e12 { // milliseconds
			return time.UnixMilli(int64(t)).UTC()
		}
		if t > 0 {
			return time.Unix(int64(t), 0).UTC()
		}
	}
	return time.Time{}
}

func (h *HoF) merge(s Source, in []Entry) {
	asc := s.Spec.Ascending
	better := func(a, b Entry) bool {
		if a.Score != b.Score {
			if asc {
				return a.Score < b.Score
			}
			return a.Score > b.Score
		}
		return a.Date.Before(b.Date)
	}
	h.mu.Lock()
	old := h.games[s.ID]
	seen := map[string]bool{}
	var merged []Entry
	add := func(e Entry) {
		k := strings.ToLower(e.Name) + "\x00" + strconv.FormatInt(e.Score, 10) + "\x00" + e.Detail + "\x00" + e.Date.Format(time.RFC3339)
		if !seen[k] {
			seen[k] = true
			merged = append(merged, e)
		}
	}
	// Games may prune or reset their lists; the hall of fame keeps what it
	// has seen.
	for _, e := range old {
		add(e)
	}
	for _, e := range in {
		add(e)
	}
	sort.SliceStable(merged, func(i, j int) bool { return better(merged[i], merged[j]) })
	if len(merged) > h.keep {
		merged = merged[:h.keep]
	}
	changed := len(merged) != len(old)
	for i := 0; !changed && i < len(merged); i++ {
		changed = merged[i] != old[i]
	}
	var record *Entry
	if len(merged) > 0 && (len(old) == 0 || merged[0] != old[0]) && len(old) > 0 {
		e := merged[0]
		record = &e
	}
	if changed {
		h.games[s.ID] = merged
		h.updated = time.Now().UTC()
	}
	h.mu.Unlock()
	if changed {
		if err := h.save(); err != nil {
			h.log.Warn("hall of fame not saved", "err", err)
		}
		if record != nil && h.onRecord != nil {
			h.onRecord(s.ID, s.Title, *record)
		}
		if h.onUpdate != nil {
			h.onUpdate()
		}
	}
}

// Board returns the current table limited to top entries per game.
func (h *HoF) Board(top int) Board {
	h.mu.Lock()
	defer h.mu.Unlock()
	b := Board{Games: map[string][]Entry{}, Updated: h.updated}
	medals := map[string]*Champion{}
	for id, es := range h.games {
		n := len(es)
		if top > 0 && n > top {
			n = top
		}
		b.Games[id] = append([]Entry(nil), es[:n]...)
		// medals: best entry per player counts
		placed := map[string]bool{}
		rank := 0
		for _, e := range es {
			k := strings.ToLower(e.Name)
			if placed[k] {
				continue
			}
			placed[k] = true
			rank++
			if rank > 3 {
				break
			}
			c := medals[k]
			if c == nil {
				c = &Champion{Name: e.Name}
				medals[k] = c
			}
			switch rank {
			case 1:
				c.Gold++
			case 2:
				c.Silver++
			case 3:
				c.Bronze++
			}
			c.Points += 4 - rank
			c.Games = append(c.Games, id)
		}
	}
	for _, c := range medals {
		sort.Strings(c.Games)
		b.Champions = append(b.Champions, *c)
	}
	sort.Slice(b.Champions, func(i, j int) bool {
		a, c := b.Champions[i], b.Champions[j]
		if a.Points != c.Points {
			return a.Points > c.Points
		}
		if a.Gold != c.Gold {
			return a.Gold > c.Gold
		}
		return strings.ToLower(a.Name) < strings.ToLower(c.Name)
	})
	if len(b.Champions) > 20 {
		b.Champions = b.Champions[:20]
	}
	return b
}

func (h *HoF) path() string { return filepath.Join(h.dir, "halloffame.json") }

type stored struct {
	Games   map[string][]Entry `json:"games"`
	Updated time.Time          `json:"updated"`
}

func (h *HoF) load() {
	if h.dir == "" {
		return
	}
	b, err := os.ReadFile(h.path())
	if err != nil {
		return
	}
	var s stored
	if err := json.Unmarshal(b, &s); err != nil {
		h.log.Warn("hall of fame not loaded", "err", err)
		return
	}
	if s.Games != nil {
		h.games = s.Games
	}
	h.updated = s.Updated
}

func (h *HoF) save() error {
	if h.dir == "" {
		return nil
	}
	h.mu.Lock()
	b, err := json.Marshal(stored{Games: h.games, Updated: h.updated})
	h.mu.Unlock()
	if err != nil {
		return err
	}
	return hub.WriteFileAtomic(h.path(), b)
}
