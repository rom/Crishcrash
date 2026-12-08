// Package scores implements the persistent high score table.
package scores

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode"
)

// Entry is one high score.
type Entry struct {
	Name       string    `json:"name"`
	Score      int64     `json:"score"`
	Level      int       `json:"level"`
	Difficulty string    `json:"difficulty"`
	Seconds    int64     `json:"seconds"`
	Date       time.Time `json:"date"`
}

// Store is a concurrency safe, file backed high score list. The file is
// rewritten atomically (temp file + fsync + rename) on every change.
type Store struct {
	mu      sync.RWMutex
	path    string
	max     int
	entries []Entry
}

// Open loads the store from path; a missing file is an empty store.
func Open(path string, max int) (*Store, error) {
	s := &Store{path: path, max: max}
	b, err := os.ReadFile(path)
	switch {
	case errors.Is(err, os.ErrNotExist):
	case err != nil:
		return nil, err
	default:
		if len(b) > 0 {
			if err := json.Unmarshal(b, &s.entries); err != nil {
				return nil, fmt.Errorf("%s: %w", path, err)
			}
		}
	}
	s.sortTrim()
	return s, nil
}

func less(a, b Entry) bool {
	if a.Score != b.Score {
		return a.Score > b.Score
	}
	if a.Level != b.Level {
		return a.Level > b.Level
	}
	return a.Date.Before(b.Date)
}

func (s *Store) sortTrim() {
	sort.SliceStable(s.entries, func(i, j int) bool { return less(s.entries[i], s.entries[j]) })
	if len(s.entries) > s.max {
		s.entries = s.entries[:s.max]
	}
}

// Top returns the best n entries, optionally filtered by difficulty
// ("" or "all" = no filter).
func (s *Store) Top(n int, difficulty string) []Entry {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]Entry, 0, n)
	for _, e := range s.entries {
		if difficulty != "" && difficulty != "all" && e.Difficulty != difficulty {
			continue
		}
		out = append(out, e)
		if len(out) == n {
			break
		}
	}
	return out
}

// Rank returns the 1-based position e would get in the (optionally
// difficulty filtered) list, without inserting it.
func (s *Store) Rank(e Entry, difficulty string) int {
	s.mu.RLock()
	defer s.mu.RUnlock()
	r := 1
	for _, x := range s.entries {
		if difficulty != "" && difficulty != "all" && x.Difficulty != difficulty {
			continue
		}
		if less(x, e) {
			r++
		}
	}
	return r
}

// Add inserts e and persists the table. It returns the 1-based overall rank
// and the rank within e's difficulty.
func (s *Store) Add(e Entry) (overall, inDifficulty int, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.entries = append(s.entries, e)
	s.sortTrim()
	overall, inDifficulty = 0, 0
	d := 0
	for i, x := range s.entries {
		if x.Difficulty == e.Difficulty {
			d++
		}
		if x == e {
			overall, inDifficulty = i+1, d
			break
		}
	}
	return overall, inDifficulty, s.saveLocked()
}

// Len returns the number of stored entries.
func (s *Store) Len() int {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return len(s.entries)
}

func (s *Store) saveLocked() error {
	b, err := json.MarshalIndent(s.entries, "", "  ")
	if err != nil {
		return err
	}
	dir := filepath.Dir(s.path)
	tmp, err := os.CreateTemp(dir, ".scores-*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	if err := tmp.Chmod(0o600); err != nil {
		tmp.Close()
		return err
	}
	if _, err := tmp.Write(b); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Sync(); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), s.path)
}

// SanitizeName trims and cleans a player name: control characters and
// markup-relevant characters are removed, whitespace collapsed and the
// result limited to max runes.
func SanitizeName(name string, max int) string {
	var b strings.Builder
	n := 0
	lastSpace := true
	for _, r := range strings.TrimSpace(name) {
		if n >= max {
			break
		}
		switch {
		case unicode.IsSpace(r):
			if lastSpace {
				continue
			}
			r = ' '
			lastSpace = true
		case unicode.IsControl(r) || strings.ContainsRune("<>&\"'`\\", r) || unicode.Is(unicode.Cf, r):
			continue
		case !unicode.IsPrint(r):
			continue
		default:
			lastSpace = false
		}
		b.WriteRune(r)
		n++
	}
	return strings.TrimSpace(b.String())
}
