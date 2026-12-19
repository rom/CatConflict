package store

import (
	"encoding/json"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

var quiet = slog.New(slog.NewTextHandler(io.Discard, nil))

func TestCleanName(t *testing.T) {
	ok := map[string]string{
		"Ada":                  "Ada",
		"  Big   Tom  ":        "Big Tom",
		"o'Malley":             "o'Malley",
		"x_y-z.1":              "x_y-z.1",
		"Zoë":                  "Zoë",
		"Zoe\u0308":            "Zoe\u0308", // combining diaeresis
		"a\u202eb":             "ab",        // bidi override stripped
		"zero\u200bwidth":      "zerowidth", // zero-width space stripped
		"\ufeffbom":            "bom",
		"tab\there":            "tab here",
		"ニャンコ":                 "ニャンコ",
		"sixteen chars ok":     "sixteen chars ok",
		"line\u2028separator ": "line separator",
	}
	for in, want := range ok {
		got, err := CleanName(in)
		if err != nil || got != want {
			t.Errorf("CleanName(%q) = %q, %v; want %q", in, got, err, want)
		}
	}
	for _, bad := range []string{"", "   ", "\u200b", "<script>", "a/b", "seventeen chars!!", "seventeen chars xx", "e\u0301\u0301\u0301", "\u0301a", "cat😺", "a\x00b;"} {
		if got, err := CleanName(bad); err == nil {
			t.Errorf("CleanName(%q) accepted as %q", bad, got)
		}
	}
}

func TestScoresPersistAndRank(t *testing.T) {
	dir := t.TempDir()
	s, err := Open(dir, 3, quiet)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	for i, sc := range []int64{50, 300, 120, 10} {
		if _, err := s.Add(Entry{Name: "P", Score: sc, Level: 1, Difficulty: "normal", Date: now.Add(time.Duration(i) * time.Second)}); err != nil {
			t.Fatal(err)
		}
	}
	rank, err := s.Add(Entry{Name: "Q", Score: 200, Level: 2, Difficulty: "normal", Clan: "ginger", Stars: 6, Date: now})
	if err != nil || rank != 2 {
		t.Fatalf("rank %d err %v", rank, err)
	}
	if rank, err := s.Add(Entry{Name: "R", Score: 1, Level: 1, Difficulty: "normal", Date: now}); err != nil || rank != 0 {
		t.Fatalf("a score below the table got rank %d (%v)", rank, err)
	}
	if rank, _ := s.Add(Entry{Name: "H", Score: 999, Level: 3, Difficulty: "hard", Date: now}); rank != 1 {
		t.Fatalf("hard rank %d", rank)
	}
	// equal scores: the earlier one ranks first
	if rank, _ := s.Add(Entry{Name: "H2", Score: 999, Level: 3, Difficulty: "hard", Date: now.Add(time.Minute)}); rank != 2 {
		t.Fatalf("tie rank %d", rank)
	}

	s2, err := Open(dir, 3, quiet)
	if err != nil {
		t.Fatal(err)
	}
	top := s2.Top("normal", 10)
	if len(top) != 3 || top[0].Score != 300 || top[1].Score != 200 || top[2].Score != 120 {
		t.Fatalf("normal list after reload: %+v", top)
	}
	if top[1].Clan != "ginger" || top[1].Stars != 6 || top[1].Level != 2 {
		t.Errorf("fields lost: %+v", top[1])
	}
	all := s2.Top("all", 2)
	if len(all) != 2 || all[0].Name != "H" || all[1].Name != "H2" {
		t.Fatalf("overall list: %+v", all)
	}
	if n := s2.Len("all"); n != 5 {
		t.Errorf("Len(all) = %d", n)
	}
	if l := s2.Top("easy", 10); l == nil || len(l) != 0 {
		t.Errorf("empty table: %#v", l)
	}
	// no temp files left behind
	files, _ := os.ReadDir(dir)
	if len(files) != 1 || files[0].Name() != FileName {
		t.Errorf("data dir: %v", files)
	}
	if st, _ := os.Stat(filepath.Join(dir, FileName)); st.Mode().Perm() != 0o600 {
		t.Errorf("score file mode %v", st.Mode())
	}
}

func TestTopIsACopy(t *testing.T) {
	s, _ := Open(t.TempDir(), 10, quiet)
	s.Add(Entry{Name: "A", Score: 5, Level: 1, Difficulty: "easy"})
	l := s.Top("easy", 10)
	l[0].Name = "mutated"
	if s.Top("easy", 1)[0].Name != "A" {
		t.Error("Top returned internal storage")
	}
}

func TestBadFileMovedAside(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, FileName)
	os.WriteFile(path, []byte("{not json"), 0o600)
	s, err := Open(dir, 10, quiet)
	if err != nil {
		t.Fatal(err)
	}
	if s.Len("all") != 0 {
		t.Error("tables not empty")
	}
	files, _ := filepath.Glob(path + ".bad-*")
	if len(files) != 1 {
		t.Errorf("damaged file not kept: %v", files)
	}
}

func TestInvalidEntriesDropped(t *testing.T) {
	dir := t.TempDir()
	list := []Entry{
		{Name: "Good", Score: 100, Level: 1, Difficulty: "normal"},
		{Name: "Huge", Score: 1 << 40, Level: 1, Difficulty: "normal"},
		{Name: "Odd", Score: 1, Level: 1, Difficulty: "godlike"},
		{Name: "<b>", Score: 1, Level: 1, Difficulty: "normal"},
		{Name: "Lvl", Score: 1, Level: 41, Difficulty: "normal"},
		{Name: "Clan", Score: 1, Level: 1, Difficulty: "normal", Clan: "lion"},
	}
	b, _ := json.Marshal(list)
	os.WriteFile(filepath.Join(dir, FileName), b, 0o600)
	s, err := Open(dir, 10, quiet)
	if err != nil {
		t.Fatal(err)
	}
	if top := s.Top("all", 10); len(top) != 1 || top[0].Name != "Good" {
		t.Errorf("loaded %+v", top)
	}
}

func TestEmptyFile(t *testing.T) {
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, FileName), nil, 0o600)
	if _, err := Open(dir, 10, quiet); err != nil {
		t.Fatal(err)
	}
}

func TestConcurrentAdds(t *testing.T) {
	dir := t.TempDir()
	s, _ := Open(dir, 100, quiet)
	var wg sync.WaitGroup
	for i := 0; i < 40; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			if _, err := s.Add(Entry{Name: "C", Score: int64(i), Level: 1, Difficulty: "insane"}); err != nil {
				t.Error(err)
			}
		}(i)
	}
	wg.Wait()
	s2, _ := Open(dir, 100, quiet)
	if n := s2.Len("insane"); n != 40 {
		t.Errorf("%d entries after reload", n)
	}
	b, _ := os.ReadFile(filepath.Join(dir, FileName))
	if !strings.Contains(string(b), `"difficulty": "insane"`) {
		t.Errorf("file: %.200s", b)
	}
}
