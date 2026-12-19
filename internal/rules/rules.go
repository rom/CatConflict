// Package rules holds the facts about Cat Conflict that the server needs to
// know to validate configuration and score submissions: the difficulty
// levels, the cat clans, the colour themes and the upper bound of a
// plausible score. The game itself runs in the browser; the server never
// simulates it, so these bounds are a sanity filter, not anti-cheat.
package rules

// MaxLevel is the number of levels (boss every 10th, megaboss at 40).
const MaxLevel = 40

// MaxStars is the most stars a player can hold: three per level.
const MaxStars = 3 * MaxLevel

// MaxDurationSec bounds the playing time reported with a score (one day).
const MaxDurationSec = 86400

// PointsPerLevel is the most points one level can yield on normal.
const PointsPerLevel = 60000

// Difficulty is one of the six difficulty settings.
type Difficulty struct {
	ID    string `json:"id"`
	Title string `json:"title"`
	// num/den is the score multiplier (super-easy 1/2 ... insane 3).
	num, den int64
}

// Difficulties are ordered from the easiest to the hardest.
var Difficulties = []Difficulty{
	{ID: "super-easy", Title: "Super Easy", num: 1, den: 2},
	{ID: "easy", Title: "Easy", num: 3, den: 4},
	{ID: "normal", Title: "Normal", num: 1, den: 1},
	{ID: "hard", Title: "Hard", num: 3, den: 2},
	{ID: "super-hard", Title: "Super Hard", num: 2, den: 1},
	{ID: "insane", Title: "Insane", num: 3, den: 1},
}

// DifficultyIDs lists the ids in order.
func DifficultyIDs() []string {
	out := make([]string, len(Difficulties))
	for i, d := range Difficulties {
		out[i] = d.ID
	}
	return out
}

// FindDifficulty looks a difficulty up by id.
func FindDifficulty(id string) (Difficulty, bool) {
	for _, d := range Difficulties {
		if d.ID == id {
			return d, true
		}
	}
	return Difficulty{}, false
}

// Multiplier is the score multiplier as a float, for display.
func (d Difficulty) Multiplier() float64 { return float64(d.num) / float64(d.den) }

// MaxScore is the highest score accepted after reaching level (1-based):
// level * PointsPerLevel * multiplier. It returns 0 for levels outside
// 1..MaxLevel.
func (d Difficulty) MaxScore(level int) int64 {
	if level < 1 || level > MaxLevel || d.den == 0 {
		return 0
	}
	return int64(level) * PointsPerLevel * d.num / d.den
}

// Clans are the cat clans a player can lead.
var Clans = []string{"tabby", "ginger", "black", "white", "grey", "iron", "calico", "egyptian"}

// ValidClan reports whether c is a known clan.
func ValidClan(c string) bool { return contains(Clans, c) }

// Languages are the languages the client is translated into.
var Languages = []string{"en", "sv"}

// Themes are the colour themes of the client.
var Themes = []string{"classic", "midnight", "candy", "desert", "jungle", "high-contrast"}

// ValidTheme reports whether t is a known theme.
func ValidTheme(t string) bool { return contains(Themes, t) }

func contains(list []string, s string) bool {
	for _, x := range list {
		if x == s {
			return true
		}
	}
	return false
}
