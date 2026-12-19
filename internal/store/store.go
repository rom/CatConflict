// Package store keeps the Cat Conflict high score tables, one per
// difficulty, in a JSON file that is written atomically (temporary file,
// fsync, rename, fsync of the directory) after every change.
package store

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/rom/catconflict/internal/rules"
)

// FileName is the name of the score file in the data directory.
const FileName = "scores.json"

// maxFileSize bounds what Open reads, so a damaged or hostile file cannot
// exhaust memory.
const maxFileSize = 64 << 20

// MaxNameLen is the longest player name, in characters.
const MaxNameLen = 16

// Entry is one row of a high score table.
type Entry struct {
	Name        string    `json:"name"`
	Score       int64     `json:"score"`
	Level       int       `json:"level"` // highest level reached, 1-40
	Difficulty  string    `json:"difficulty"`
	Clan        string    `json:"clan"` // "" or one of rules.Clans
	Stars       int       `json:"stars"`
	DurationSec int       `json:"durationSec"`
	Date        time.Time `json:"date"`

	seq uint64 // insertion order, to find an entry again after sorting
}

// valid reports whether a loaded entry is still acceptable.
func (e Entry) valid() bool {
	d, ok := rules.FindDifficulty(e.Difficulty)
	if !ok {
		return false
	}
	name, err := CleanName(e.Name)
	return err == nil && name == e.Name && e.Level >= 1 && e.Level <= rules.MaxLevel &&
		e.Score >= 0 && e.Score <= d.MaxScore(e.Level) && e.Stars >= 0 && e.Stars <= rules.MaxStars &&
		(e.Clan == "" || rules.ValidClan(e.Clan))
}

// Store holds the score tables. It is safe for concurrent use.
type Store struct {
	mu        sync.Mutex
	path      string
	maxScores int
	scores    map[string][]Entry // by difficulty id, best first
	seq       uint64
}

// Open loads the store from dir, creating the directory if needed. A score
// file that cannot be parsed is renamed to scores.json.bad-<time> and the
// tables start empty, so a damaged file never keeps the game from starting
// and is never overwritten. log may be nil.
func Open(dir string, maxScores int, log *slog.Logger) (*Store, error) {
	if maxScores < 1 {
		return nil, errors.New("maxScores must be >= 1")
	}
	if log == nil {
		log = slog.Default()
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	s := &Store{path: filepath.Join(dir, FileName), maxScores: maxScores, scores: map[string][]Entry{}}
	list, err := readEntries(s.path)
	if err != nil {
		var se *json.SyntaxError
		var te *json.UnmarshalTypeError
		if !errors.As(err, &se) && !errors.As(err, &te) && !errors.Is(err, errTooLarge) {
			return nil, err
		}
		bad := fmt.Sprintf("%s.bad-%s", s.path, time.Now().UTC().Format("20060102T150405Z"))
		if rerr := os.Rename(s.path, bad); rerr != nil {
			return nil, fmt.Errorf("%s: %w (and it could not be moved aside: %v)", s.path, err, rerr)
		}
		log.Warn("store: unreadable score file moved aside; starting with empty top lists", "file", bad, "err", err)
		list = nil
	}
	dropped := 0
	for _, e := range list {
		if !e.valid() {
			dropped++
			continue
		}
		s.seq++
		e.seq = s.seq
		s.scores[e.Difficulty] = append(s.scores[e.Difficulty], e)
	}
	if dropped > 0 {
		log.Warn("store: invalid score entries ignored", "count", dropped)
	}
	for d := range s.scores {
		s.sortTrim(d)
	}
	return s, nil
}

var errTooLarge = errors.New("file too large")

func readEntries(path string) ([]Entry, error) {
	f, err := os.Open(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	defer f.Close()
	if st, err := f.Stat(); err != nil {
		return nil, err
	} else if st.Size() > maxFileSize {
		return nil, errTooLarge
	}
	var list []Entry
	if err := json.NewDecoder(f).Decode(&list); err != nil {
		if errors.Is(err, io.EOF) { // empty file
			return nil, nil
		}
		return nil, err
	}
	return list, nil
}

// writeFile writes b to path atomically: temporary file in the same
// directory, fsync, rename over the old file, fsync of the directory.
func writeFile(path string, b []byte) error {
	dir := filepath.Dir(path)
	f, err := os.CreateTemp(dir, ".tmp-"+filepath.Base(path)+"-*")
	if err != nil {
		return err
	}
	tmp := f.Name()
	defer os.Remove(tmp) // no-op after a successful rename
	if _, err := f.Write(b); err != nil {
		f.Close()
		return err
	}
	if err := f.Sync(); err != nil {
		f.Close()
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	if err := os.Rename(tmp, path); err != nil {
		return err
	}
	if d, err := os.Open(dir); err == nil {
		_ = d.Sync() // best effort: makes the rename durable
		d.Close()
	}
	return nil
}

// less orders by score (higher first), then by date (earlier first), then
// by insertion order.
func less(a, b Entry) bool {
	if a.Score != b.Score {
		return a.Score > b.Score
	}
	if !a.Date.Equal(b.Date) {
		return a.Date.Before(b.Date)
	}
	return a.seq < b.seq
}

func (s *Store) sortTrim(d string) {
	l := s.scores[d]
	sort.SliceStable(l, func(i, j int) bool { return less(l[i], l[j]) })
	if len(l) > s.maxScores {
		clear(l[s.maxScores:])
		l = l[:s.maxScores]
	}
	s.scores[d] = l
}

// CleanName normalises and validates a player name. Control, format
// (bidi overrides, zero-width characters, BOM) and other invisible
// characters are removed, runs of white space become one space, and the
// result must have 1-16 characters: letters, digits, spaces and - _ . '
// (combining marks are allowed after a letter, at most two in a row).
func CleanName(name string) (string, error) {
	var b strings.Builder
	for _, r := range name {
		switch {
		case r == unicode.ReplacementChar:
			// invalid UTF-8 or a literal U+FFFD: drop it
		case unicode.IsSpace(r) || unicode.Is(unicode.Zl, r) || unicode.Is(unicode.Zp, r):
			b.WriteRune(' ')
		case unicode.IsControl(r) || unicode.Is(unicode.Cf, r) || unicode.Is(unicode.Co, r) ||
			unicode.Is(unicode.Cs, r) || unicode.Is(unicode.Variation_Selector, r):
			// invisible: drop
		default:
			b.WriteRune(r)
		}
	}
	name = strings.Join(strings.Fields(b.String()), " ")
	if name == "" {
		return "", errors.New("please enter a name")
	}
	if len([]rune(name)) > MaxNameLen {
		return "", fmt.Errorf("the name may have at most %d characters", MaxNameLen)
	}
	marks := 0
	prevLetter := false
	for _, r := range name {
		if unicode.Is(unicode.M, r) {
			marks++
			if !prevLetter || marks > 2 {
				return "", errors.New("the name has too many accents")
			}
			continue
		}
		marks = 0
		prevLetter = unicode.IsLetter(r)
		if !(unicode.IsLetter(r) || unicode.IsDigit(r) || r == ' ' || r == '-' || r == '_' || r == '.' || r == '\'') {
			return "", errors.New("the name may only contain letters, digits, spaces and - _ . '")
		}
	}
	return name, nil
}

// Add records a score and returns its rank (1-based) in the table of its
// difficulty, or 0 when it did not make the table. The entry must have
// been validated by the caller. On a write error the entry stays in memory
// and the error is returned.
func (s *Store) Add(e Entry) (int, error) {
	if _, ok := rules.FindDifficulty(e.Difficulty); !ok {
		return 0, fmt.Errorf("unknown difficulty %q", e.Difficulty)
	}
	if e.Date.IsZero() {
		e.Date = time.Now().UTC()
	}
	e.Date = e.Date.UTC().Truncate(time.Second)
	s.mu.Lock()
	defer s.mu.Unlock()
	s.seq++
	e.seq = s.seq
	s.scores[e.Difficulty] = append(s.scores[e.Difficulty], e)
	s.sortTrim(e.Difficulty)
	rank := 0
	for i, x := range s.scores[e.Difficulty] {
		if x.seq == e.seq {
			rank = i + 1
			break
		}
	}
	if rank == 0 {
		return 0, nil // nothing changed on disk
	}
	return rank, s.saveLocked()
}

func (s *Store) saveLocked() error {
	all := make([]Entry, 0, len(s.scores)*s.maxScores)
	for _, d := range rules.Difficulties {
		all = append(all, s.scores[d.ID]...)
	}
	b, err := json.MarshalIndent(all, "", " ")
	if err != nil {
		return err
	}
	return writeFile(s.path, append(b, '\n'))
}

// Top returns the best n entries of a difficulty; "all" (or "") merges
// every difficulty. The result is a copy and never nil.
func (s *Store) Top(difficulty string, n int) []Entry {
	s.mu.Lock()
	defer s.mu.Unlock()
	var l []Entry
	if difficulty == "all" || difficulty == "" {
		for _, d := range rules.Difficulties {
			l = append(l, s.scores[d.ID]...)
		}
		sort.SliceStable(l, func(i, j int) bool { return less(l[i], l[j]) })
	} else {
		l = append(l, s.scores[difficulty]...)
	}
	if n >= 0 && len(l) > n {
		l = l[:n]
	}
	if l == nil {
		l = []Entry{}
	}
	return l
}

// Len returns the number of entries kept for a difficulty ("all" = total).
func (s *Store) Len(difficulty string) int {
	s.mu.Lock()
	defer s.mu.Unlock()
	if difficulty == "all" || difficulty == "" {
		n := 0
		for _, l := range s.scores {
			n += len(l)
		}
		return n
	}
	return len(s.scores[difficulty])
}
