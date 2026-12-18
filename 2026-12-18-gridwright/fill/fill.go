// Package fill is Gridwright's autofill engine: a constraint-satisfaction
// search over slot domains held as wordlist bitsets.
//
// Variables are the incomplete slots; a slot's domain is the set of words of
// its length matching its current letters. Two slots that share an empty cell
// are linked by a binary constraint (same letter). The engine keeps the
// network arc-consistent (AC-3 over per-position letter masks), picks the slot
// with the smallest domain (MRV), orders candidate words by a one-step
// lookahead (product of the crossing domains they leave, plus word quality),
// forbids duplicate entries, and restarts with randomised ordering and growing
// node budgets. A search that runs to exhaustion proves the grid unfillable.
package fill

import (
	"fmt"
	"math"
	"math/bits"
	"math/rand"
	"sort"
	"time"

	"gridwright/grid"
	"gridwright/wordlist"
)

// Options tune a fill.
type Options struct {
	MinScore        int           // ignore words scoring below this
	Seed            int64         // RNG seed for restarts (deterministic for a given seed)
	MaxNodes        int           // node budget for the first attempt (grows 1.6x per restart)
	Timeout         time.Duration // wall-clock limit for the whole fill
	Lookahead       int           // how many top-scoring candidates get lookahead ranking
	Quality         float64       // weight of word score vs. crossing flexibility
	Only            []int         // fill only these slot IDs (nil = every incomplete slot)
	AllowDuplicates bool
}

// Defaults fills zero fields with defaults.
func (o Options) Defaults() Options {
	if o.MaxNodes <= 0 {
		o.MaxNodes = 4000
	}
	if o.Timeout <= 0 {
		o.Timeout = 20 * time.Second
	}
	if o.Lookahead <= 0 {
		o.Lookahead = 40
	}
	if o.Quality == 0 {
		o.Quality = 1
	}
	return o
}

// Status of a fill.
type Status string

const (
	Filled     Status = "filled"     // every requested slot holds a word
	Unfillable Status = "unfillable" // exhaustive search proved no fill exists
	GaveUp     Status = "gave-up"    // node/time limits hit before an answer
)

// Entry is one slot of the result.
type Entry struct {
	Slot   grid.Slot `json:"slot"`
	Name   string    `json:"name"`
	Word   string    `json:"word"`
	Score  int       `json:"score"`
	InList bool      `json:"inList"`
	Fixed  bool      `json:"fixed"` // was already complete before the fill
}

// Dead describes a slot implicated in a failure.
type Dead struct {
	SlotID   int    `json:"slotId"`
	Name     string `json:"name"`
	Pattern  string `json:"pattern"`
	Matches  int    `json:"matches"` // words matching the pattern alone
	Failures int    `json:"failures"`
	Reason   string `json:"reason"`
}

// Result of a fill.
type Result struct {
	Status   Status     `json:"status"`
	Grid     *grid.Grid `json:"-"`
	Entries  []Entry    `json:"entries"`
	Nodes    int        `json:"nodes"`
	Attempts int        `json:"attempts"`
	Elapsed  float64    `json:"elapsedMs"`
	AvgScore float64    `json:"avgScore"`
	MinScore int        `json:"minScore"`
	Dead     []Dead     `json:"dead,omitempty"`
	Message  string     `json:"message"`
}

type crossing struct{ pos, other, opos int }

type solver struct {
	g        *grid.Grid
	L        *grid.Layout
	wl       *wordlist.List
	opt      Options
	slots    []grid.Slot
	bk       []*wordlist.Bucket
	isVar    []bool
	target   []bool
	cross    [][]crossing
	nodes    int
	budget   int
	abort    bool
	timeout  bool
	deadline time.Time
	fail     []int
	rng      *rand.Rand
	jitter   float64
	scratch  map[int]wordlist.Bitset
	inQ      []bool
	levels   [][]wordlist.Bitset
}

func newSolver(g *grid.Grid, wl *wordlist.List, opt Options) (*solver, error) {
	s := &solver{g: g, L: g.Layout(), wl: wl, opt: opt, scratch: map[int]wordlist.Bitset{}}
	s.slots = s.L.Slots
	n := len(s.slots)
	s.bk = make([]*wordlist.Bucket, n)
	s.isVar = make([]bool, n)
	s.target = make([]bool, n)
	s.cross = make([][]crossing, n)
	s.fail = make([]int, n)
	s.inQ = make([]bool, n)
	for id, sl := range s.slots {
		s.bk[id] = wl.Bucket(sl.Len)
		s.isVar[id] = !g.Complete(sl)
	}
	if opt.Only != nil {
		for _, id := range opt.Only {
			if id < 0 || id >= n {
				return nil, fmt.Errorf("slot id %d out of range (grid has %d slots)", id, n)
			}
			s.target[id] = s.isVar[id]
		}
	} else {
		copy(s.target, s.isVar)
	}
	for id, sl := range s.slots {
		if !s.isVar[id] {
			continue
		}
		for p, cell := range sl.Cells {
			if g.IsLetter(cell) {
				continue // fixed letter: a unary constraint, already in the pattern
			}
			o := s.L.CellSlots[cell][1-int(sl.Dir)]
			if o < 0 || !s.isVar[o] {
				continue
			}
			op := indexOf(s.slots[o].Cells, cell)
			s.cross[id] = append(s.cross[id], crossing{p, o, op})
		}
	}
	return s, nil
}

func indexOf(a []int, v int) int {
	for i, x := range a {
		if x == v {
			return i
		}
	}
	return -1
}

// initial domains from patterns; returns culprit slot if one is empty.
func (s *solver) initDomains() ([]wordlist.Bitset, int) {
	dom := make([]wordlist.Bitset, len(s.slots))
	culprit := -1
	for id, sl := range s.slots {
		if !s.isVar[id] {
			continue
		}
		if s.bk[id] == nil {
			dom[id] = wordlist.Bitset{}
			if culprit < 0 {
				culprit = id
			}
			continue
		}
		dom[id] = s.bk[id].PatternSet(s.g.Pattern(sl), s.opt.MinScore)
		if !dom[id].Any() && culprit < 0 {
			culprit = id
		}
	}
	if culprit >= 0 {
		return dom, culprit
	}
	if !s.opt.AllowDuplicates {
		// Words already complete in the grid may not be reused.
		for id, sl := range s.slots {
			if s.isVar[id] {
				continue
			}
			w := s.g.Pattern(sl)
			for t := range s.slots {
				if s.isVar[t] && s.slots[t].Len == sl.Len && s.bk[t] != nil {
					if k := s.bk[t].Index(w); k >= 0 {
						dom[t].Clear(k)
						if !dom[t].Any() && culprit < 0 {
							culprit = t
						}
					}
				}
			}
		}
	}
	return dom, culprit
}

// letterMask returns the set of letters (bit c = 'A'+c) that slot id's domain
// allows at position p.
func (s *solver) letterMask(dom []wordlist.Bitset, id, p int) uint32 {
	d := dom[id]
	b := s.bk[id]
	var m uint32
	if d.Count() <= 48 {
		d.ForEach(func(k int) bool {
			m |= 1 << (b.Words[k].Text[p] - 'A')
			return m != (1<<26)-1
		})
		return m
	}
	for c := 0; c < 26; c++ {
		if d.Intersects(b.Pos[p][c]) {
			m |= 1 << uint(c)
		}
	}
	return m
}

func (s *solver) scratchFor(id int) wordlist.Bitset {
	n := len(s.bk[id].Words)
	b, ok := s.scratch[n]
	if !ok {
		b = wordlist.NewBitset(n)
		s.scratch[n] = b
	}
	return b
}

// propagate enforces arc consistency starting from the queued slots.
// It returns the slot whose domain was wiped out, or -1.
func (s *solver) propagate(dom []wordlist.Bitset, queue []int) int {
	for _, q := range queue {
		s.inQ[q] = true
	}
	defer func() {
		for i := range s.inQ {
			s.inQ[i] = false
		}
	}()
	for len(queue) > 0 {
		id := queue[0]
		queue = queue[1:]
		s.inQ[id] = false
		for _, x := range s.cross[id] {
			m := s.letterMask(dom, id, x.pos)
			mt := s.letterMask(dom, x.other, x.opos)
			if mt&^m == 0 {
				continue // every letter the crossing allows is still supported
			}
			sc := s.scratchFor(x.other)
			for i := range sc {
				sc[i] = 0
			}
			pos := s.bk[x.other].Pos[x.opos]
			for mm := m & mt; mm != 0; mm &= mm - 1 {
				sc.Or(pos[bits.TrailingZeros32(mm)])
			}
			dom[x.other].And(sc)
			if !dom[x.other].Any() {
				return x.other
			}
			if !s.inQ[x.other] {
				s.inQ[x.other] = true
				queue = append(queue, x.other)
			}
		}
	}
	return -1
}

type cand struct {
	k    int
	rank float64
}

// order returns the candidate words for slot id, best first.
func (s *solver) order(dom []wordlist.Bitset, id int, assigned []int) []int {
	b := s.bk[id]
	var top []cand
	var rest []int
	dom[id].ForEach(func(k int) bool {
		if len(top) < s.opt.Lookahead {
			top = append(top, cand{k: k})
		} else {
			rest = append(rest, k)
		}
		return true
	})
	live := top[:0]
	for _, c := range top {
		w := b.Words[c.k].Text
		sum := 0.0
		dead := false
		for _, x := range s.cross[id] {
			if assigned[x.other] >= 0 {
				continue
			}
			n := dom[x.other].AndCount(s.bk[x.other].Pos[x.opos][w[x.pos]-'A'])
			if n == 0 {
				dead = true
				break
			}
			sum += math.Log(float64(n))
		}
		if dead {
			continue
		}
		c.rank = sum + s.opt.Quality*float64(b.Words[c.k].Score)/10
		if s.jitter > 0 {
			c.rank += s.rng.NormFloat64() * s.jitter
		}
		live = append(live, c)
	}
	sort.SliceStable(live, func(i, j int) bool { return live[i].rank > live[j].rank })
	out := make([]int, 0, len(live)+len(rest))
	for _, c := range live {
		out = append(out, c.k)
	}
	return append(out, rest...)
}

// pick chooses the next slot by dom/wdeg: smallest domain relative to how
// often the slot has been wiped out so far (weights persist across restarts,
// steering later attempts at the grid's real bottleneck first).
func (s *solver) pick(dom []wordlist.Bitset, assigned []int) int {
	best, bestV := -1, math.Inf(1)
	for id := range s.slots {
		if !s.target[id] || assigned[id] >= 0 {
			continue
		}
		n := dom[id].Count()
		if n == 1 {
			return id // forced: assign immediately
		}
		v := float64(n) / float64(1+s.fail[id])
		if v < bestV || (v == bestV && s.slots[id].Len > s.slots[best].Len) {
			best, bestV = id, v
		}
	}
	return best
}

func (s *solver) search(dom []wordlist.Bitset, assigned []int, depth int) bool {
	id := s.pick(dom, assigned)
	if id < 0 {
		return true
	}
	if depth >= len(s.levels) {
		lv := make([]wordlist.Bitset, len(dom))
		for i, d := range dom {
			if d != nil {
				lv[i] = d.Clone()
			}
		}
		s.levels = append(s.levels, lv)
	}
	nd := s.levels[depth]
	for _, k := range s.order(dom, id, assigned) {
		s.nodes++
		if s.nodes > s.budget {
			s.abort = true
			return false
		}
		if s.nodes&127 == 0 && time.Now().After(s.deadline) {
			s.abort, s.timeout = true, true
			return false
		}
		for i, d := range dom {
			if d != nil {
				nd[i].CopyFrom(d)
			}
		}
		for i := range nd[id] {
			nd[id][i] = 0
		}
		nd[id].Set(k)
		queue := []int{id}
		culprit := -1
		if !s.opt.AllowDuplicates {
			for t := range s.slots {
				if t != id && s.isVar[t] && s.slots[t].Len == s.slots[id].Len && nd[t].Has(k) {
					nd[t].Clear(k)
					if !nd[t].Any() {
						culprit = t
						break
					}
					queue = append(queue, t)
				}
			}
		}
		if culprit < 0 {
			culprit = s.propagate(nd, queue)
		}
		if culprit >= 0 {
			s.fail[culprit]++
			continue
		}
		assigned[id] = k
		if s.search(nd, assigned, depth+1) {
			// copy the solution's domains up so the caller sees them
			for i, d := range nd {
				if d != nil {
					dom[i].CopyFrom(d)
				}
			}
			return true
		}
		assigned[id] = -1
		if s.abort {
			return false
		}
	}
	return false
}

// Fill autofills g (which is not modified) using words from wl.
func Fill(g *grid.Grid, wl *wordlist.List, opt Options) (*Result, error) {
	opt = opt.Defaults()
	start := time.Now()
	s, err := newSolver(g, wl, opt)
	if err != nil {
		return nil, err
	}
	s.deadline = start.Add(opt.Timeout)
	res := &Result{Grid: g.Clone()}
	finish := func() *Result {
		res.Nodes = s.nodes
		res.Elapsed = float64(time.Since(start).Microseconds()) / 1000
		res.Entries, res.AvgScore, res.MinScore = entries(res.Grid, s.slots, wl, s.isVar)
		return res
	}

	dom, culprit := s.initDomains()
	if culprit < 0 {
		var all []int
		for id := range s.slots {
			if s.isVar[id] {
				all = append(all, id)
			}
		}
		culprit = s.propagate(dom, all)
	}
	if culprit >= 0 {
		res.Status = Unfillable
		res.Dead = []Dead{s.describe(culprit, 0)}
		res.Message = "no fill exists: " + res.Dead[0].Reason
		return finish(), nil
	}
	anyTarget := false
	for _, t := range s.target {
		anyTarget = anyTarget || t
	}
	if !anyTarget {
		res.Status = Filled
		res.Message = "nothing to fill: every requested slot is already complete"
		return finish(), nil
	}

	s.rng = rand.New(rand.NewSource(opt.Seed))
	budget := float64(opt.MaxNodes)
	for attempt := 0; ; attempt++ {
		res.Attempts = attempt + 1
		s.abort = false
		s.budget = s.nodes + int(budget)
		s.jitter = 0
		if attempt > 0 {
			s.jitter = math.Min(0.5+0.25*float64(attempt), 3)
		}
		work := make([]wordlist.Bitset, len(dom))
		for i, d := range dom {
			if d != nil {
				work[i] = d.Clone()
			}
		}
		assigned := make([]int, len(s.slots))
		for i := range assigned {
			assigned[i] = -1
		}
		if s.search(work, assigned, 0) {
			for id, k := range assigned {
				if k < 0 {
					continue
				}
				w := s.bk[id].Words[k].Text
				for p, cell := range s.slots[id].Cells {
					res.Grid.Cells[cell] = w[p]
				}
			}
			res.Status = Filled
			res.Message = fmt.Sprintf("filled in %d attempt(s), %d nodes", res.Attempts, s.nodes)
			return finish(), nil
		}
		if !s.abort {
			res.Status = Unfillable
			res.Dead = s.hotspots(3)
			res.Message = "exhaustive search found no fill with this wordlist and minimum score"
			return finish(), nil
		}
		if s.timeout {
			res.Status = GaveUp
			res.Dead = s.hotspots(3)
			res.Message = fmt.Sprintf("no fill found within %v (%d attempts, %d nodes); try a lower minimum score, fewer constraints, or more time", opt.Timeout, res.Attempts, s.nodes)
			return finish(), nil
		}
		budget *= 1.6
	}
}

// describe explains why slot id has an empty domain.
func (s *solver) describe(id, failures int) Dead {
	sl := s.slots[id]
	pat := s.g.Pattern(sl)
	d := Dead{SlotID: id, Name: sl.Name(), Pattern: pat, Failures: failures}
	if s.bk[id] == nil {
		d.Reason = fmt.Sprintf("%s: the wordlist has no %d-letter words", sl.Name(), sl.Len)
		return d
	}
	d.Matches = s.bk[id].PatternSet(pat, s.opt.MinScore).Count()
	switch {
	case d.Matches == 0 && s.opt.MinScore > 0 && s.bk[id].PatternSet(pat, 0).Any():
		d.Reason = fmt.Sprintf("%s (%s): no word scoring %d+ matches; lower the minimum score", sl.Name(), pat, s.opt.MinScore)
	case d.Matches == 0:
		d.Reason = fmt.Sprintf("%s (%s): no word in the list matches", sl.Name(), pat)
	default:
		d.Reason = fmt.Sprintf("%s (%s): all %d matching words conflict with crossing entries", sl.Name(), pat, d.Matches)
	}
	return d
}

func (s *solver) hotspots(n int) []Dead {
	var ids []int
	for id, f := range s.fail {
		if f > 0 {
			ids = append(ids, id)
		}
	}
	sort.Slice(ids, func(a, b int) bool { return s.fail[ids[a]] > s.fail[ids[b]] })
	var out []Dead
	for _, id := range ids {
		if len(out) == n {
			break
		}
		d := s.describe(id, s.fail[id])
		d.Reason = fmt.Sprintf("%s (%s) was wiped out %d times during search — the tightest spot in the grid", d.Name, d.Pattern, d.Failures)
		out = append(out, d)
	}
	return out
}

func entries(g *grid.Grid, slots []grid.Slot, wl *wordlist.List, isVar []bool) ([]Entry, float64, int) {
	var out []Entry
	tot, n, min := 0, 0, math.MaxInt
	for _, sl := range slots {
		e := Entry{Slot: sl, Name: sl.Name(), Word: g.Pattern(sl), Fixed: !isVar[sl.ID]}
		if g.Complete(sl) {
			if w, ok := wl.Lookup(e.Word); ok {
				e.Score, e.InList = w.Score, true
			}
			tot += e.Score
			n++
			if e.Score < min {
				min = e.Score
			}
		}
		out = append(out, e)
	}
	if n == 0 {
		return out, 0, 0
	}
	return out, float64(tot) / float64(n), min
}
