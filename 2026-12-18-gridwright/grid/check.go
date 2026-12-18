package grid

import (
	"fmt"
	"sort"
)

// Severity of a rule violation.
type Severity string

const (
	Error   Severity = "error"
	Warning Severity = "warning"
)

// Issue is one rule violation, with the cells it concerns.
type Issue struct {
	Code     string   `json:"code"`
	Severity Severity `json:"severity"`
	Message  string   `json:"message"`
	Cells    []int    `json:"cells,omitempty"`
}

// Stats summarises a grid's shape.
type Stats struct {
	Width     int     `json:"width"`
	Height    int     `json:"height"`
	Blocks    int     `json:"blocks"`
	White     int     `json:"white"`
	Filled    int     `json:"filled"`
	Words     int     `json:"words"`
	AvgLen    float64 `json:"avgLen"`
	MaxWords  int     `json:"maxWords"`
	MaxBlocks int     `json:"maxBlocks"`
}

// Report is the result of Check.
type Report struct {
	Issues []Issue `json:"issues"`
	Stats  Stats   `json:"stats"`
}

// OK reports whether there are no errors (warnings allowed).
func (r Report) OK() bool {
	for _, is := range r.Issues {
		if is.Severity == Error {
			return false
		}
	}
	return true
}

// Rules configures Check.
type Rules struct {
	MinLen   int  // shortest legal entry (default 3)
	Symmetry bool // require 180-degree rotational symmetry
}

// DefaultRules are the standard American (NYT-style) rules.
var DefaultRules = Rules{MinLen: 3, Symmetry: true}

// wordLimit returns the conventional maximum word count for a themed grid:
// 78 for 15x15, 140 for 21x21, scaled by area otherwise.
func wordLimit(w, h int) int {
	switch {
	case w == 15 && h == 15:
		return 78
	case w == 21 && h == 21:
		return 140
	}
	return int(float64(w*h)*78/225 + 0.5)
}

// Check validates the grid against the rules.
func (g *Grid) Check(rules Rules) Report {
	if rules.MinLen == 0 {
		rules.MinLen = 3
	}
	L := g.Layout()
	var rep Report
	st := &rep.Stats
	st.Width, st.Height = g.W, g.H
	for i := range g.Cells {
		if g.IsBlock(i) {
			st.Blocks++
		} else {
			st.White++
			if g.IsLetter(i) {
				st.Filled++
			}
		}
	}
	st.Words = len(L.Slots)
	tot := 0
	for _, s := range L.Slots {
		tot += s.Len
	}
	if st.Words > 0 {
		st.AvgLen = float64(tot) / float64(st.Words)
	}
	st.MaxWords = wordLimit(g.W, g.H)
	st.MaxBlocks = (g.W*g.H + 5) / 6

	add := func(code string, sev Severity, cells []int, f string, a ...any) {
		rep.Issues = append(rep.Issues, Issue{Code: code, Severity: sev, Message: fmt.Sprintf(f, a...), Cells: cells})
	}
	if st.White == 0 {
		add("no-white", Error, nil, "grid has no white cells")
		return rep
	}

	// Symmetry.
	if rules.Symmetry {
		var bad []int
		for i := range g.Cells {
			if j := g.Mirror(i); i < j && g.IsBlock(i) != g.IsBlock(j) {
				bad = append(bad, i, j)
			}
		}
		if len(bad) > 0 {
			add("symmetry", Error, bad, "blocks are not 180°-rotationally symmetric (%d mismatched pairs)", len(bad)/2)
		}
	}

	// Connectivity (all-over interlock).
	comps := g.components()
	if len(comps) > 1 {
		sort.Slice(comps, func(a, b int) bool { return len(comps[a]) > len(comps[b]) })
		var cut []int
		for _, c := range comps[1:] {
			cut = append(cut, c...)
		}
		add("connectivity", Error, cut, "white cells form %d disconnected regions; %d cells are cut off from the main region", len(comps), len(cut))
	}

	// Short entries.
	for _, s := range L.Slots {
		if s.Len < rules.MinLen {
			add("short-entry", Error, s.Cells, "%s has %d letters (minimum %d)", s.Name(), s.Len, rules.MinLen)
		}
	}

	// Unchecked cells: white cells not in both an across and a down entry.
	var unchecked []int
	for i := range g.Cells {
		if !g.IsBlock(i) && (L.CellSlots[i][0] < 0 || L.CellSlots[i][1] < 0) {
			unchecked = append(unchecked, i)
		}
	}
	if len(unchecked) > 0 {
		add("unchecked", Error, unchecked, "%d white cell(s) are unchecked (belong to only one entry)", len(unchecked))
	}

	// Density conventions only mean something for standard-size grids;
	// minis are judged on the hard rules alone.
	if g.W < 11 || g.H < 11 {
		st.MaxWords, st.MaxBlocks = 0, 0
	} else if st.Blocks > st.MaxBlocks {
		add("block-count", Warning, nil, "%d blocks is above the conventional maximum of %d (1/6 of the grid)", st.Blocks, st.MaxBlocks)
	}
	if st.MaxWords > 0 && st.Words > st.MaxWords {
		add("word-count", Warning, nil, "%d entries is above the conventional maximum of %d for a %dx%d themed grid", st.Words, st.MaxWords, g.W, g.H)
	}

	// Duplicate complete entries.
	seen := map[string]Slot{}
	for _, s := range L.Slots {
		if !g.Complete(s) {
			continue
		}
		w := g.Pattern(s)
		if prev, dup := seen[w]; dup {
			add("duplicate", Error, append(append([]int{}, prev.Cells...), s.Cells...), "%s duplicates %s (%s)", s.Name(), prev.Name(), w)
		} else {
			seen[w] = s
		}
	}
	return rep
}

// components returns the connected components of white cells.
func (g *Grid) components() [][]int {
	seen := make([]bool, len(g.Cells))
	var out [][]int
	for start := range g.Cells {
		if g.IsBlock(start) || seen[start] {
			continue
		}
		var comp []int
		stack := []int{start}
		seen[start] = true
		for len(stack) > 0 {
			i := stack[len(stack)-1]
			stack = stack[:len(stack)-1]
			comp = append(comp, i)
			r, c := i/g.W, i%g.W
			for _, d := range [4][2]int{{-1, 0}, {1, 0}, {0, -1}, {0, 1}} {
				rr, cc := r+d[0], c+d[1]
				if rr < 0 || cc < 0 || rr >= g.H || cc >= g.W {
					continue
				}
				j := rr*g.W + cc
				if !g.IsBlock(j) && !seen[j] {
					seen[j] = true
					stack = append(stack, j)
				}
			}
		}
		sort.Ints(comp)
		out = append(out, comp)
	}
	return out
}
