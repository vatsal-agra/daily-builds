package fill

import (
	"fmt"
	"math"
	"sort"

	"gridwright/grid"
	"gridwright/wordlist"
)

// Candidate is a word that fits a slot's current pattern.
type Candidate struct {
	Word  string `json:"word"`
	Score int    `json:"score"`
	// Viable is true if the word survives arc consistency over the whole grid,
	// i.e. every crossing slot still has at least one compatible word.
	Viable bool `json:"viable"`
	// Flex is the geometric mean of the crossing domain sizes the word leaves
	// (higher = easier to fill around). 0 when not viable.
	Flex float64 `json:"flex"`
	// Tightest is the smallest crossing domain the word leaves.
	Tightest int `json:"tightest"`
}

// CandidateReport is the answer to "what can go in this slot?".
type CandidateReport struct {
	Slot       grid.Slot   `json:"slot"`
	Name       string      `json:"name"`
	Pattern    string      `json:"pattern"`
	Total      int         `json:"total"`              // words matching the pattern
	ViableN    int         `json:"viableN"`            // of which survive arc consistency
	Consistent bool        `json:"consistent"`         // false: grid already has a dead slot
	Dead       *Dead       `json:"dead,omitempty"`     // this slot cannot be filled at all
	Excluded   []Dead      `json:"excluded,omitempty"` // other dead slots, ignored for this report
	Candidates []Candidate `json:"candidates"`
}

// Candidates lists words for slot id, ranked viable-first by flexibility and score.
func Candidates(g *grid.Grid, wl *wordlist.List, id int, opt Options, limit int) (*CandidateReport, error) {
	opt = opt.Defaults()
	s, err := newSolver(g, wl, opt)
	if err != nil {
		return nil, err
	}
	if id < 0 || id >= len(s.slots) {
		return nil, fmt.Errorf("slot id %d out of range (grid has %d slots)", id, len(s.slots))
	}
	sl := s.slots[id]
	rep := &CandidateReport{Slot: sl, Name: sl.Name(), Pattern: g.Pattern(sl), Consistent: true}
	b := s.bk[id]
	if b == nil {
		rep.Candidates = []Candidate{}
		return rep, nil
	}
	patSet := b.PatternSet(rep.Pattern, opt.MinScore)
	rep.Total = patSet.Count()

	// Dead slots elsewhere are set aside so they do not hide this slot's options.
	st, culprit := s.prepare(func(t int) bool { return t != id })
	rep.Excluded = s.excluded
	if culprit >= 0 {
		rep.Consistent = false
		d := s.describe(culprit, 0)
		rep.Dead = &d
	}
	dom := st.dom
	var out []Candidate
	patSet.ForEach(func(k int) bool {
		w := b.Words[k]
		c := Candidate{Word: w.Text, Score: w.Score}
		if rep.Consistent && (!s.isVar[id] || dom[id].Has(k)) {
			c.Viable = true
			sum, n, tight := 0.0, 0, math.MaxInt
			if s.isVar[id] {
				for _, x := range s.cross[id] {
					cnt := dom[x.other].AndCount(s.bk[x.other].Pos[x.opos][w.Text[x.pos]-'A'])
					sum += math.Log(float64(cnt))
					n++
					if cnt < tight {
						tight = cnt
					}
				}
			}
			if n > 0 {
				c.Flex = math.Round(math.Exp(sum/float64(n))*10) / 10
				c.Tightest = tight
			}
			rep.ViableN++
		}
		out = append(out, c)
		return true
	})
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].Viable != out[j].Viable {
			return out[i].Viable
		}
		ri := math.Log(1+out[i].Flex) + opt.Quality*float64(out[i].Score)/10
		rj := math.Log(1+out[j].Flex) + opt.Quality*float64(out[j].Score)/10
		return ri > rj
	})
	if limit > 0 && len(out) > limit {
		out = out[:limit]
	}
	if out == nil {
		out = []Candidate{}
	}
	rep.Candidates = out
	return rep, nil
}
