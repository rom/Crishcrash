package halloffame

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/rom/crishcrash/internal/arcade/config"
)

func TestExtractShapes(t *testing.T) {
	cases := []struct {
		name string
		body string
		spec config.HighScores
		want []Entry
	}{
		{
			name: "top level array",
			body: `[{"name":"Ann","score":10,"level":3},{"name":"Bob","score":"7"}]`,
			spec: config.HighScores{Name: "name", Score: "score", Detail: "level", DetailPrefix: "Level "},
			want: []Entry{{Name: "Ann", Score: 10, Detail: "Level 3"}, {Name: "Bob", Score: 7}},
		},
		{
			name: "nested list and dotted fields",
			body: `{"data":{"entries":[{"player":{"name":"Cy"},"score":{"points":42}}]}}`,
			spec: config.HighScores{List: "data.entries", Name: "player.name", Score: "score.points"},
			want: []Entry{{Name: "Cy", Score: 42}},
		},
		{
			name: "star flattens tables",
			body: `{"tables":{"hard":[{"n":"Hx","s":3}],"easy":[{"n":"Ex","s":1}]}}`,
			spec: config.HighScores{List: "tables.*", Name: "n", Score: "s"},
			want: []Entry{{Name: "Ex", Score: 1}, {Name: "Hx", Score: 3}}, // sorted by key
		},
		{
			name: "junk is skipped and names cleaned",
			body: `[{"name":"","score":5},{"name":"Eve‮\u0007","score":9},{"name":"NoScore"},{"name":"Big","score":1e300}]`,
			spec: config.HighScores{Name: "name", Score: "score"},
			want: []Entry{{Name: "Eve", Score: 9}},
		},
	}
	for _, c := range cases {
		got, err := Extract([]byte(c.body), c.spec)
		if err != nil {
			t.Errorf("%s: %v", c.name, err)
			continue
		}
		if len(got) != len(c.want) {
			t.Errorf("%s: got %+v, want %+v", c.name, got, c.want)
			continue
		}
		for i := range got {
			if got[i] != c.want[i] {
				t.Errorf("%s: [%d] got %+v, want %+v", c.name, i, got[i], c.want[i])
			}
		}
	}
	if _, err := Extract([]byte(`{"x":1}`), config.HighScores{List: "scores", Name: "n", Score: "s"}); err == nil {
		t.Errorf("missing list not reported")
	}
	if _, err := Extract([]byte(`not json`), config.HighScores{}); err == nil {
		t.Errorf("invalid JSON accepted")
	}
}

func TestExtractDates(t *testing.T) {
	body := `[{"n":"A","s":1,"d":"2026-01-02T03:04:05Z"},{"n":"B","s":2,"d":1767323045},{"n":"C","s":3,"d":1767323045000}]`
	got, err := Extract([]byte(body), config.HighScores{Name: "n", Score: "s", Date: "d"})
	if err != nil {
		t.Fatal(err)
	}
	want := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	for _, e := range got {
		if !e.Date.Equal(want) {
			t.Errorf("%s: date %v, want %v", e.Name, e.Date, want)
		}
	}
}

func TestPollMergeRecordsAndMedals(t *testing.T) {
	var body atomic.Value
	body.Store(`[{"name":"Ann","score":100},{"name":"Bob","score":50}]`)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/scores" {
			http.NotFound(w, r)
			return
		}
		io.WriteString(w, body.Load().(string))
	}))
	defer srv.Close()
	up := strings.TrimPrefix(srv.URL, "http://")
	src := func(id string) Source {
		return Source{ID: id, Title: strings.ToUpper(id), Upstream: func() (string, bool) { return up, true },
			Spec: config.HighScores{Paths: []string{"/scores"}, Name: "name", Score: "score"}}
	}
	dir := t.TempDir()
	h := New(dir, 3, time.Minute, []Source{src("one"), src("two")}, slog.New(slog.NewTextHandler(io.Discard, nil)))
	var records []string
	h.OnRecord(func(game, title string, e Entry) { records = append(records, game+":"+e.Name) })

	ctx := context.Background()
	for _, s := range h.sources {
		h.poll(ctx, s)
	}
	if len(records) != 0 {
		t.Errorf("first fill must not announce records: %v", records)
	}
	// a new best score on game one, while the game pruned its old list
	body.Store(`[{"name":"Cy","score":500}]`)
	h.poll(ctx, h.sources[0])
	if len(records) != 1 || records[0] != "one:Cy" {
		t.Errorf("records = %v", records)
	}
	b := h.Board(10)
	if n := len(b.Games["one"]); n != 3 {
		t.Errorf("game one keeps %d entries, want 3 (history kept, capped)", n)
	}
	if b.Games["one"][0].Name != "Cy" {
		t.Errorf("not sorted: %+v", b.Games["one"])
	}
	// Ann: gold on two, silver on one = 3+2; Cy: gold on one = 3; Bob: silver on two + bronze on one = 2+1
	pts := map[string]int{}
	for _, c := range b.Champions {
		pts[c.Name] = c.Points
	}
	if pts["Ann"] != 5 || pts["Cy"] != 3 || pts["Bob"] != 3 {
		t.Errorf("medal points %v", pts)
	}
	if b.Champions[0].Name != "Ann" {
		t.Errorf("champion order %+v", b.Champions)
	}

	// persisted and reloaded
	h2 := New(dir, 3, time.Minute, nil, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if len(h2.Board(0).Games["one"]) != 3 {
		t.Errorf("hall of fame not persisted")
	}
}

func TestRefreshIsRateLimited(t *testing.T) {
	h := New("", 10, time.Minute, nil, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if !h.Refresh("x") {
		t.Fatal("first refresh refused")
	}
	if h.Refresh("x") {
		t.Errorf("second refresh within 3s accepted")
	}
	if !h.Refresh("y") {
		t.Errorf("other game refused")
	}
}
