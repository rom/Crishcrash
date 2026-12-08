package hub

import (
	"errors"
	"io"
	"log/slog"
	"strings"
	"testing"
	"time"
)

func newHub(t *testing.T, dir string) *Hub {
	return New(Options{
		Dir: dir, History: 50, MaxLength: 40, PerMinute: 3, MaxStreams: 10, MaxSessions: 100,
		SessionTTL: time.Hour, Reserved: []string{"admin"}, PersistChat: true,
		Log: slog.New(slog.NewTextHandler(io.Discard, nil)),
	})
}

func TestNormalizeName(t *testing.T) {
	ok := map[string]string{"  Pixel   Pilot ": "Pixel Pilot", "Zoë_9": "Zoë_9", "ab": "ab"}
	for in, want := range ok {
		got, err := NormalizeName(in)
		if err != nil || got != want {
			t.Errorf("NormalizeName(%q) = %q, %v; want %q", in, got, err, want)
		}
	}
	for _, in := range []string{"a", "seventeen chars!!", "<script>", "a‮b", "x\x00y", strings.Repeat("a", 17)} {
		if _, err := NormalizeName(in); err == nil {
			t.Errorf("NormalizeName(%q) accepted", in)
		}
	}
}

func TestCleanText(t *testing.T) {
	if got := CleanText("hi\x1b[31m​there\n\tyou", 100); got != "hi[31mthere you" {
		t.Errorf("control/format characters not removed: %q", got)
	}
	if got := CleanText("abcdef", 3); got != "abc" {
		t.Errorf("not truncated: %q", got)
	}
}

func TestJoinNamesAndSessions(t *testing.T) {
	h := newHub(t, "")
	tok, p, err := h.Join("Neo")
	if err != nil || p.Name != "Neo" {
		t.Fatalf("join: %v %+v", err, p)
	}
	if _, _, err := h.Join("neo"); !errors.Is(err, ErrNameTaken) {
		t.Errorf("case-insensitive duplicate: %v", err)
	}
	if _, _, err := h.Join("ADMIN"); !errors.Is(err, ErrNameBlocked) {
		t.Errorf("reserved name: %v", err)
	}
	if got, ok := h.Lookup(tok); !ok || got.Name != "Neo" {
		t.Errorf("lookup: %v %+v", ok, got)
	}
	if _, ok := h.Lookup("forged"); ok {
		t.Errorf("forged token accepted")
	}
	if _, err := h.Rename(tok, "Trinity"); err != nil {
		t.Fatal(err)
	}
	if _, _, err := h.Join("Neo"); err != nil {
		t.Errorf("old name not released after rename: %v", err)
	}
	h.Leave(tok)
	if _, ok := h.Lookup(tok); ok {
		t.Errorf("session survives leave")
	}
}

func TestChatRateLimitAndMute(t *testing.T) {
	h := newHub(t, "")
	tok, _, _ := h.Join("Talker")
	for i := 0; i < 3; i++ {
		if _, err := h.Say(tok, "hello"); err != nil {
			t.Fatalf("message %d: %v", i, err)
		}
	}
	if _, err := h.Say(tok, "one too many"); !errors.Is(err, ErrRate) {
		t.Errorf("rate limit not enforced: %v", err)
	}
	if _, err := h.Say(tok, "   ​ "); !errors.Is(err, ErrEmpty) {
		t.Errorf("empty message: %v", err)
	}
	tok2, _, _ := h.Join("Quiet")
	if err := h.Mute("quiet", true); err != nil {
		t.Fatal(err)
	}
	if _, err := h.Say(tok2, "hi"); !errors.Is(err, ErrMuted) {
		t.Errorf("muted player can talk: %v", err)
	}
}

func TestKickBlocksName(t *testing.T) {
	h := newHub(t, "")
	tok, _, _ := h.Join("Troll")
	ch, cancel, err := h.Subscribe(tok)
	if err != nil {
		t.Fatal(err)
	}
	defer cancel()
	if err := h.Kick("troll", time.Minute); err != nil {
		t.Fatal(err)
	}
	if _, ok := h.Lookup(tok); ok {
		t.Errorf("kicked session still valid")
	}
	if _, _, err := h.Join("Troll"); !errors.Is(err, ErrNameBlocked) {
		t.Errorf("kicked name can rejoin: %v", err)
	}
	// the stream is closed (after any queued events)
	timeout := time.After(2 * time.Second)
	for {
		select {
		case _, ok := <-ch:
			if !ok {
				return
			}
		case <-timeout:
			t.Fatal("stream of kicked player not closed")
		}
	}
}

func TestPersistence(t *testing.T) {
	dir := t.TempDir()
	h := newHub(t, dir)
	tok, _, _ := h.Join("Keeper")
	if _, err := h.Say(tok, "remember me"); err != nil {
		t.Fatal(err)
	}
	if err := h.Save(); err != nil {
		t.Fatal(err)
	}
	h2 := newHub(t, dir)
	if p, ok := h2.Lookup(tok); !ok || p.Name != "Keeper" {
		t.Errorf("session not restored")
	}
	hist := h2.History()
	if len(hist) == 0 || hist[len(hist)-1].Text != "remember me" {
		t.Errorf("chat not restored: %+v", hist)
	}
}
