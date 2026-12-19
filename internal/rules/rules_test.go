package rules

import "testing"

func TestMaxScore(t *testing.T) {
	cases := []struct {
		diff  string
		level int
		want  int64
	}{
		{"super-easy", 1, 30000},
		{"easy", 2, 90000},
		{"normal", 40, 2400000},
		{"hard", 3, 270000},
		{"super-hard", 10, 1200000},
		{"insane", 40, 7200000},
		{"normal", 0, 0},
		{"normal", 41, 0},
	}
	for _, c := range cases {
		d, ok := FindDifficulty(c.diff)
		if !ok {
			t.Fatalf("difficulty %q missing", c.diff)
		}
		if got := d.MaxScore(c.level); got != c.want {
			t.Errorf("%s level %d: max %d, want %d", c.diff, c.level, got, c.want)
		}
	}
	if _, ok := FindDifficulty("godlike"); ok {
		t.Error("unknown difficulty found")
	}
}

func TestLists(t *testing.T) {
	ids := DifficultyIDs()
	if len(ids) != 6 || ids[0] != "super-easy" || ids[5] != "insane" {
		t.Errorf("difficulties: %v", ids)
	}
	if !ValidClan("egyptian") || ValidClan("lion") || ValidClan("") {
		t.Error("clans")
	}
	if !ValidTheme("high-contrast") || ValidTheme("neon") {
		t.Error("themes")
	}
	if MaxStars != 120 {
		t.Errorf("MaxStars %d", MaxStars)
	}
}
