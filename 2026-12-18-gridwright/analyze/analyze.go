// Package analyze grades a (partially) filled grid's entries.
package analyze

import (
	"fmt"
	"sort"
	"strings"

	"gridwright/grid"
	"gridwright/wordlist"
)

// Scrabble letter values.
var scrabble = [26]int{1, 3, 3, 2, 1, 4, 2, 4, 1, 8, 5, 1, 3, 1, 1, 3, 10, 1, 1, 1, 1, 4, 4, 8, 4, 10}

// Bucket is one histogram bar: entries scoring lo..hi.
type Bucket struct {
	Lo    int `json:"lo"`
	Hi    int `json:"hi"`
	Count int `json:"count"`
}

// Entry is one graded entry.
type Entry struct {
	SlotID int    `json:"slotId"`
	Name   string `json:"name"`
	Word   string `json:"word"`
	Score  int    `json:"score"`
	InList bool   `json:"inList"`
}

// LetterCount is a letter's frequency in the filled grid.
type LetterCount struct {
	Letter string `json:"letter"`
	Count  int    `json:"count"`
}

// Report is the quality analysis.
type Report struct {
	Entries   int           `json:"entries"` // complete entries analysed
	Total     int           `json:"total"`   // all entries in the grid
	AvgScore  float64       `json:"avgScore"`
	MinScore  int           `json:"minScore"`
	NotInList int           `json:"notInList"`
	Scrabble  float64       `json:"scrabble"` // average Scrabble value per letter
	Pangram   bool          `json:"pangram"`
	Missing   []string      `json:"missing"`
	Histogram []Bucket      `json:"histogram"`
	Weakest   []Entry       `json:"weakest"`
	Stems     [][]string    `json:"stems"`
	Letters   []LetterCount `json:"letters"`
	Long      int           `json:"long"`  // entries of 7+ letters
	Short     int           `json:"short"` // 3-letter entries
	Freshness string        `json:"freshness"`
}

// Analyze grades the complete entries of g against wl. Entries not in the
// wordlist score 0 and count as weakest.
func Analyze(g *grid.Grid, wl *wordlist.List, weakest int) Report {
	L := g.Layout()
	rep := Report{Total: len(L.Slots), Missing: []string{}, Weakest: []Entry{}, Stems: [][]string{}}
	var ents []Entry
	tot := 0
	for _, s := range L.Slots {
		if !g.Complete(s) {
			continue
		}
		e := Entry{SlotID: s.ID, Name: s.Name(), Word: g.Pattern(s)}
		if w, ok := wl.Lookup(e.Word); ok {
			e.Score, e.InList = w.Score, true
		} else {
			rep.NotInList++
		}
		tot += e.Score
		ents = append(ents, e)
		if s.Len >= 7 {
			rep.Long++
		}
		if s.Len == 3 {
			rep.Short++
		}
	}
	rep.Entries = len(ents)

	// Letters are counted per cell, so crossings are not double-counted.
	var counts [26]int
	letters, value := 0, 0
	for i, c := range g.Cells {
		if g.IsLetter(i) {
			counts[c-'A']++
			letters++
			value += scrabble[c-'A']
		}
	}
	for c := 0; c < 26; c++ {
		rep.Letters = append(rep.Letters, LetterCount{string(rune('A' + c)), counts[c]})
		if counts[c] == 0 {
			rep.Missing = append(rep.Missing, string(rune('A'+c)))
		}
	}
	rep.Pangram = len(rep.Missing) == 0
	if letters > 0 {
		rep.Scrabble = float64(value) / float64(letters)
	}
	if len(ents) == 0 {
		rep.Freshness = "no complete entries"
		return rep
	}
	rep.AvgScore = float64(tot) / float64(len(ents))
	rep.MinScore = 101
	for _, e := range ents {
		rep.MinScore = min(rep.MinScore, e.Score)
	}
	for lo := 0; lo < 100; lo += 10 {
		b := Bucket{Lo: lo, Hi: lo + 9}
		if lo == 90 {
			b.Hi = 100
		}
		for _, e := range ents {
			if e.Score >= b.Lo && e.Score <= b.Hi {
				b.Count++
			}
		}
		rep.Histogram = append(rep.Histogram, b)
	}
	sorted := append([]Entry{}, ents...)
	sort.SliceStable(sorted, func(i, j int) bool { return sorted[i].Score < sorted[j].Score })
	rep.Weakest = sorted[:min(weakest, len(sorted))]
	if st := stems(ents); st != nil {
		rep.Stems = st
	}
	rep.Freshness = fmt.Sprintf("%d long entr%s (7+ letters), %d three-letter", rep.Long, plural(rep.Long), rep.Short)
	return rep
}

func plural(n int) string {
	if n == 1 {
		return "y"
	}
	return "ies"
}

// stems finds pairs of entries that repeat a word root: one entry (4+ letters)
// contained in another (FIRE / CAMPFIRE), or a 5+-letter entry whose stem
// (all but its last letter) starts a slightly longer entry (RACED / RACERS).
func stems(ents []Entry) [][]string {
	var out [][]string
	seen := map[string]bool{}
	for i := 0; i < len(ents); i++ {
		for j := i + 1; j < len(ents); j++ {
			a, b := ents[i].Word, ents[j].Word
			if len(a) > len(b) {
				a, b = b, a
			}
			related := len(a) >= 4 && strings.Contains(b, a)
			if !related && len(a) >= 5 && strings.HasPrefix(b, a[:len(a)-1]) && len(b)-len(a) <= 3 {
				related = true // RACED / RACERS: same stem, different suffix
			}
			if related {
				k := a + "/" + b
				if !seen[k] {
					seen[k] = true
					out = append(out, []string{a, b})
				}
			}
		}
	}
	return out
}
