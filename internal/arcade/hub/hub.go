// Package hub implements the arcade's shared social layer: player
// sessions, presence ("who is online and what are they playing"), the
// lobby chat and a server-sent event stream that pushes all of it (plus
// game status and hall of fame updates) to every launcher page.
package hub

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"hash/fnv"
	"log/slog"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode"
	"unicode/utf8"
)

// Errors returned to API clients.
var (
	ErrNameTaken   = errors.New("that name is already taken")
	ErrNameInvalid = errors.New("names are 2-16 letters, digits, spaces, - or _")
	ErrNameBlocked = errors.New("that name is reserved")
	ErrMuted       = errors.New("you are muted")
	ErrRate        = errors.New("slow down a little")
	ErrEmpty       = errors.New("empty message")
	ErrTooMany     = errors.New("too many players")
)

// Player is a session as clients see it.
type Player struct {
	Name    string    `json:"name"`
	Color   string    `json:"color"`
	Game    string    `json:"game,omitempty"` // game being played, "" = lobby
	Since   time.Time `json:"since"`          // in the current game / lobby since
	Online  bool      `json:"online"`
	IsAdmin bool      `json:"-"`
}

// Message is a chat line.
type Message struct {
	ID    int64     `json:"id"`
	Time  time.Time `json:"time"`
	Kind  string    `json:"kind"` // chat, system, announce
	From  string    `json:"from,omitempty"`
	Color string    `json:"color,omitempty"`
	Text  string    `json:"text"`
	Game  string    `json:"game,omitempty"`
}

// Event is pushed to streams.
type Event struct {
	Type string `json:"type"`
	Data any    `json:"data"`
}

type session struct {
	tokenHash string
	Name      string    `json:"name"`
	Created   time.Time `json:"created"`
	LastSeen  time.Time `json:"lastSeen"`
	Muted     bool      `json:"muted,omitempty"`

	game    string
	since   time.Time
	streams int
	sent    []time.Time // recent chat sends for the per-player limit
}

// Options configure the hub.
type Options struct {
	Dir         string // persistence directory ("" = memory only)
	History     int
	MaxLength   int
	PerMinute   int
	MaxStreams  int
	MaxSessions int
	SessionTTL  time.Duration
	Reserved    []string
	PersistChat bool
	Log         *slog.Logger
}

// Hub is safe for concurrent use.
type Hub struct {
	o   Options
	log *slog.Logger

	mu       sync.Mutex
	sessions map[string]*session // by token hash
	chat     []Message
	nextID   int64
	subs     map[chan Event]*session
	dirty    bool
	kicked   map[string]time.Time // lower-case name -> until
}

// New creates the hub and loads persisted state.
func New(o Options) *Hub {
	if o.Log == nil {
		o.Log = slog.Default()
	}
	h := &Hub{o: o, log: o.Log, sessions: map[string]*session{}, subs: map[chan Event]*session{}, kicked: map[string]time.Time{}}
	h.load()
	return h
}

// --- sessions ----------------------------------------------------------------

func hashToken(tok string) string {
	s := sha256.Sum256([]byte(tok))
	return hex.EncodeToString(s[:])
}

// NormalizeName validates and cleans a player name.
func NormalizeName(n string) (string, error) {
	n = strings.Join(strings.Fields(n), " ")
	if c := utf8.RuneCountInString(n); c < 2 || c > 16 {
		return "", ErrNameInvalid
	}
	for _, r := range n {
		if !(unicode.IsLetter(r) || unicode.IsDigit(r) || r == ' ' || r == '-' || r == '_') {
			return "", ErrNameInvalid
		}
	}
	return n, nil
}

func (h *Hub) reserved(n string) bool {
	l := strings.ToLower(n)
	for _, r := range h.o.Reserved {
		if strings.ToLower(r) == l {
			return true
		}
	}
	return false
}

// nameInUse must be called with h.mu held.
func (h *Hub) nameInUse(n string, except *session) bool {
	l := strings.ToLower(n)
	for _, s := range h.sessions {
		if s != except && strings.ToLower(s.Name) == l {
			return true
		}
	}
	return false
}

// Join creates a session and returns its secret token.
func (h *Hub) Join(name string) (string, Player, error) {
	n, err := NormalizeName(name)
	if err != nil {
		return "", Player{}, err
	}
	if h.reserved(n) {
		return "", Player{}, ErrNameBlocked
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if until, ok := h.kicked[strings.ToLower(n)]; ok && time.Now().Before(until) {
		return "", Player{}, ErrNameBlocked
	}
	h.expireLocked()
	if h.nameInUse(n, nil) {
		return "", Player{}, ErrNameTaken
	}
	if h.o.MaxSessions > 0 && len(h.sessions) >= h.o.MaxSessions {
		return "", Player{}, ErrTooMany
	}
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", Player{}, err
	}
	tok := hex.EncodeToString(b)
	now := time.Now()
	s := &session{tokenHash: hashToken(tok), Name: n, Created: now, LastSeen: now, since: now}
	h.sessions[s.tokenHash] = s
	h.dirty = true
	return tok, h.playerLocked(s), nil
}

// Lookup returns the player of a token.
func (h *Hub) Lookup(tok string) (Player, bool) {
	if tok == "" || len(tok) > 128 {
		return Player{}, false
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	s, ok := h.sessions[hashToken(tok)]
	if !ok {
		return Player{}, false
	}
	if time.Since(s.LastSeen) > time.Minute {
		s.LastSeen = time.Now()
		h.dirty = true
	}
	return h.playerLocked(s), true
}

// Rename changes a player's name.
func (h *Hub) Rename(tok, name string) (Player, error) {
	n, err := NormalizeName(name)
	if err != nil {
		return Player{}, err
	}
	if h.reserved(n) {
		return Player{}, ErrNameBlocked
	}
	h.mu.Lock()
	s, ok := h.sessions[hashToken(tok)]
	if !ok {
		h.mu.Unlock()
		return Player{}, errors.New("not signed in")
	}
	if h.nameInUse(n, s) {
		h.mu.Unlock()
		return Player{}, ErrNameTaken
	}
	old := s.Name
	s.Name = n
	h.dirty = true
	p := h.playerLocked(s)
	online := s.streams > 0
	h.mu.Unlock()
	if online && old != n {
		h.System(fmt.Sprintf("%s is now known as %s", old, n), "")
		h.broadcastPresence()
	}
	return p, nil
}

// Leave deletes a session.
func (h *Hub) Leave(tok string) {
	h.mu.Lock()
	delete(h.sessions, hashToken(tok))
	h.dirty = true
	h.mu.Unlock()
	h.broadcastPresence()
}

// SetPlaying records which game a player is in ("" = lobby).
func (h *Hub) SetPlaying(tok, game, gameTitle string) {
	h.mu.Lock()
	s, ok := h.sessions[hashToken(tok)]
	if !ok || s.game == game {
		h.mu.Unlock()
		return
	}
	s.game = game
	s.since = time.Now()
	name := s.Name
	h.mu.Unlock()
	if game != "" {
		h.System(fmt.Sprintf("%s started playing %s", name, gameTitle), game)
	}
	h.broadcastPresence()
}

func colorFor(name string) string {
	f := fnv.New32a()
	f.Write([]byte(strings.ToLower(name)))
	hue := f.Sum32() % 360
	return fmt.Sprintf("hsl(%d 90%% 68%%)", hue)
}

func (h *Hub) playerLocked(s *session) Player {
	return Player{Name: s.Name, Color: colorFor(s.Name), Game: s.game, Since: s.since, Online: s.streams > 0}
}

// Online returns the players with an open launcher page.
func (h *Hub) Online() []Player {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.onlineLocked()
}

func (h *Hub) onlineLocked() []Player {
	var out []Player
	for _, s := range h.sessions {
		if s.streams > 0 {
			out = append(out, h.playerLocked(s))
		}
	}
	sort.Slice(out, func(i, j int) bool { return strings.ToLower(out[i].Name) < strings.ToLower(out[j].Name) })
	return out
}

func (h *Hub) expireLocked() {
	if h.o.SessionTTL <= 0 {
		return
	}
	for k, s := range h.sessions {
		if s.streams == 0 && time.Since(s.LastSeen) > h.o.SessionTTL {
			delete(h.sessions, k)
			h.dirty = true
		}
	}
}

// --- chat --------------------------------------------------------------------

// CleanText removes control and formatting characters (including bidi
// overrides) and collapses white space.
func CleanText(s string, max int) string {
	var b strings.Builder
	n := 0
	for _, r := range s {
		if r == utf8.RuneError || unicode.IsControl(r) || unicode.Is(unicode.Cf, r) {
			if r == '\n' || r == '\t' {
				r = ' '
			} else {
				continue
			}
		}
		if n >= max {
			break
		}
		b.WriteRune(r)
		n++
	}
	return strings.Join(strings.Fields(b.String()), " ")
}

// Say posts a chat message from a player.
func (h *Hub) Say(tok, text string) (Message, error) {
	text = CleanText(text, h.o.MaxLength)
	if text == "" {
		return Message{}, ErrEmpty
	}
	h.mu.Lock()
	s, ok := h.sessions[hashToken(tok)]
	if !ok {
		h.mu.Unlock()
		return Message{}, errors.New("not signed in")
	}
	if s.Muted {
		h.mu.Unlock()
		return Message{}, ErrMuted
	}
	now := time.Now()
	recent := s.sent[:0]
	for _, t := range s.sent {
		if now.Sub(t) < time.Minute {
			recent = append(recent, t)
		}
	}
	s.sent = recent
	if h.o.PerMinute > 0 && len(s.sent) >= h.o.PerMinute {
		h.mu.Unlock()
		return Message{}, ErrRate
	}
	s.sent = append(s.sent, now)
	m := h.appendLocked(Message{Time: now, Kind: "chat", From: s.Name, Color: colorFor(s.Name), Text: text})
	h.mu.Unlock()
	h.publish(Event{Type: "chat", Data: m})
	return m, nil
}

// System posts a system line (joins, records, ...).
func (h *Hub) System(text, game string) {
	h.mu.Lock()
	m := h.appendLocked(Message{Time: time.Now(), Kind: "system", Text: CleanText(text, 500), Game: game})
	h.mu.Unlock()
	h.publish(Event{Type: "chat", Data: m})
}

// Announce posts an operator announcement.
func (h *Hub) Announce(text string) {
	h.mu.Lock()
	m := h.appendLocked(Message{Time: time.Now(), Kind: "announce", Text: CleanText(text, 500)})
	h.mu.Unlock()
	h.publish(Event{Type: "chat", Data: m})
}

func (h *Hub) appendLocked(m Message) Message {
	h.nextID++
	m.ID = h.nextID
	h.chat = append(h.chat, m)
	if over := len(h.chat) - h.o.History; over > 0 {
		h.chat = append([]Message(nil), h.chat[over:]...)
	}
	h.dirty = true
	return m
}

// History returns the recent chat.
func (h *Hub) History() []Message {
	h.mu.Lock()
	defer h.mu.Unlock()
	return append([]Message(nil), h.chat...)
}

// --- moderation --------------------------------------------------------------

func (h *Hub) byName(name string) *session {
	l := strings.ToLower(name)
	for _, s := range h.sessions {
		if strings.ToLower(s.Name) == l {
			return s
		}
	}
	return nil
}

// Mute (un)mutes a player by name.
func (h *Hub) Mute(name string, muted bool) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	s := h.byName(name)
	if s == nil {
		return errors.New("no such player")
	}
	s.Muted = muted
	h.dirty = true
	return nil
}

// Kick deletes a player's session and blocks the name for a while.
func (h *Hub) Kick(name string, d time.Duration) error {
	h.mu.Lock()
	s := h.byName(name)
	if s == nil {
		h.mu.Unlock()
		return errors.New("no such player")
	}
	delete(h.sessions, s.tokenHash)
	h.kicked[strings.ToLower(s.Name)] = time.Now().Add(d)
	h.dirty = true
	// close the player's streams
	for ch, ss := range h.subs {
		if ss == s {
			delete(h.subs, ch)
			close(ch)
		}
	}
	h.mu.Unlock()
	h.broadcastPresence()
	return nil
}

// ClearChat removes all chat history.
func (h *Hub) ClearChat() {
	h.mu.Lock()
	h.chat = nil
	h.dirty = true
	h.mu.Unlock()
	h.publish(Event{Type: "chatCleared", Data: nil})
}

// --- streams -----------------------------------------------------------------

// Subscribe opens an event stream for a session. The returned cancel must
// be called when the client disconnects. The channel is closed when the
// player is kicked.
func (h *Hub) Subscribe(tok string) (<-chan Event, func(), error) {
	h.mu.Lock()
	s, ok := h.sessions[hashToken(tok)]
	if !ok {
		h.mu.Unlock()
		return nil, nil, errors.New("not signed in")
	}
	if h.o.MaxStreams > 0 && len(h.subs) >= h.o.MaxStreams {
		h.mu.Unlock()
		return nil, nil, ErrTooMany
	}
	ch := make(chan Event, 64)
	h.subs[ch] = s
	s.streams++
	cameOnline := s.streams == 1
	if cameOnline {
		s.game = ""
		s.since = time.Now()
	}
	name := s.Name
	h.mu.Unlock()
	if cameOnline {
		h.log.Info("player online", "name", name)
		h.broadcastPresence()
	}
	var once sync.Once
	cancel := func() {
		once.Do(func() {
			h.mu.Lock()
			if _, ok := h.subs[ch]; ok {
				delete(h.subs, ch)
				close(ch)
			}
			s.streams--
			wentOffline := s.streams == 0
			if wentOffline {
				s.game = ""
				s.LastSeen = time.Now()
			}
			h.mu.Unlock()
			if wentOffline {
				h.broadcastPresence()
			}
		})
	}
	return ch, cancel, nil
}

// Publish sends an event to every stream.
func (h *Hub) Publish(e Event) { h.publish(e) }

func (h *Hub) publish(e Event) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for ch := range h.subs {
		select {
		case ch <- e:
		default: // slow client: drop the event rather than block everybody
		}
	}
}

func (h *Hub) broadcastPresence() {
	h.mu.Lock()
	on := h.onlineLocked()
	h.mu.Unlock()
	h.publish(Event{Type: "presence", Data: on})
}

// --- persistence -------------------------------------------------------------

type persisted struct {
	Sessions map[string]*session `json:"sessions"`
	Chat     []Message           `json:"chat,omitempty"`
	NextID   int64               `json:"nextId"`
}

func (h *Hub) path() string { return filepath.Join(h.o.Dir, "hub.json") }

func (h *Hub) load() {
	if h.o.Dir == "" {
		return
	}
	b, err := os.ReadFile(h.path())
	if err != nil {
		if !errors.Is(err, os.ErrNotExist) {
			h.log.Warn("hub state not loaded", "err", err)
		}
		return
	}
	var p persisted
	if err := json.Unmarshal(b, &p); err != nil {
		h.log.Warn("hub state not loaded", "err", err)
		return
	}
	for k, s := range p.Sessions {
		if s == nil || len(k) != 64 {
			continue
		}
		s.tokenHash = k
		s.since = time.Now()
		h.sessions[k] = s
	}
	if h.o.PersistChat {
		h.chat = p.Chat
		if over := len(h.chat) - h.o.History; over > 0 {
			h.chat = h.chat[over:]
		}
	}
	h.nextID = p.NextID
}

// Save writes the state if it changed.
func (h *Hub) Save() error {
	if h.o.Dir == "" {
		return nil
	}
	h.mu.Lock()
	if !h.dirty {
		h.mu.Unlock()
		return nil
	}
	h.expireLocked()
	p := persisted{Sessions: map[string]*session{}, NextID: h.nextID}
	for k, s := range h.sessions {
		c := *s
		c.sent = nil
		p.Sessions[k] = &c
	}
	if h.o.PersistChat {
		p.Chat = append([]Message(nil), h.chat...)
	}
	h.dirty = false
	h.mu.Unlock()
	b, err := json.Marshal(p)
	if err != nil {
		return err
	}
	return WriteFileAtomic(h.path(), b)
}

// WriteFileAtomic writes via a temporary file and rename (mode 0600).
func WriteFileAtomic(path string, b []byte) error {
	tmp, err := os.CreateTemp(filepath.Dir(path), ".tmp-*")
	if err != nil {
		return err
	}
	name := tmp.Name()
	if _, err := tmp.Write(b); err != nil {
		tmp.Close()
		os.Remove(name)
		return err
	}
	if err := tmp.Sync(); err != nil {
		tmp.Close()
		os.Remove(name)
		return err
	}
	if err := tmp.Close(); err != nil {
		os.Remove(name)
		return err
	}
	return os.Rename(name, path)
}
