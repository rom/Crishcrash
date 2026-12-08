package scores

import (
	"path/filepath"
	"testing"
	"time"
)

func TestStoreOrderingPersistenceAndTrim(t *testing.T) {
	p := filepath.Join(t.TempDir(), "s.json")
	s, err := Open(p, 3)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC()
	for i, sc := range []int64{100, 500, 300, 50} {
		d := "normal"
		if i == 2 {
			d = "hard"
		}
		if _, _, err := s.Add(Entry{Name: "p", Score: sc, Level: 1, Difficulty: d, Date: now}); err != nil {
			t.Fatal(err)
		}
	}
	top := s.Top(10, "")
	if len(top) != 3 || top[0].Score != 500 || top[2].Score != 100 {
		t.Fatalf("unexpected top: %+v", top)
	}
	if h := s.Top(10, "hard"); len(h) != 1 || h[0].Score != 300 {
		t.Fatalf("filter: %+v", h)
	}
	s2, err := Open(p, 3)
	if err != nil || s2.Len() != 3 {
		t.Fatalf("reload: %v %d", err, s2.Len())
	}
	if r := s2.Rank(Entry{Score: 400}, ""); r != 2 {
		t.Fatalf("rank=%d", r)
	}
}

func TestSanitizeName(t *testing.T) {
	cases := map[string]string{
		"  Alice  ":              "Alice",
		"<script>x</script>":     "scriptx/script",
		"a‮b\x00c":               "abc",
		"very   spaced\tname":    "very spaced name",
		"ÅÄÖ åäö 🙂":              "ÅÄÖ åäö 🙂",
		"abcdefghijklmnopqrstuv": "abcdefghijklmnop",
	}
	for in, want := range cases {
		if got := SanitizeName(in, 16); got != want {
			t.Errorf("SanitizeName(%q)=%q want %q", in, got, want)
		}
	}
}
