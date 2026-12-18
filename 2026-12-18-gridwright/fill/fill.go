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
	Cancel          <-chan struct{} // closing it stops the fill (e.g. request context)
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
	AvgScore float64    `json:"avgScore"` // over entries the fill wrote (not pre-filled ones)
	MinScore int        `json:"minScore"`
	Dead     []Dead     `json:"dead,omitempty"`
	Excluded []Dead     `json:"excluded,omitempty"` // dead slots outside the requested subset, left unfilled
	Message  string     `json:"message"`
}

type crossing struct{ pos, other, opos int }

// exact marks a cached letter mask as exact; without it the mask is only an
// upper bound (domains only ever shrink, so a stale mask is still a superset).
const exact = uint32(1) << 31

// state is one search node: slot domains plus cached per-position letter masks.
type state struct {
	dom  []wordlist.Bitset
	mask [][]uint32
}

func (st *state) copyFrom(o *state) {
	for i, d := range o.dom {
		if d != nil {
			st.dom[i].CopyFrom(d)
			copy(st.mask[i], o.mask[i])
		}
	}
}

func (st *state) clone() *state {
	c := &state{dom: make([]wordlist.Bitset, len(st.dom)), mask: make([][]uint32, len(st.mask))}
	for i, d := range st.dom {
		if d != nil {
			c.dom[i] = d.Clone()
			c.mask[i] = append([]uint32(nil), st.mask[i]...)
		}
	}
	return c
}

// shrunk invalidates slot id's cached masks after its domain changed.
func (st *state) shrunk(id int) {
	for p := range st.mask[id] {
		st.mask[id][p] &^= exact
	}
}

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
	excluded []Dead // dead slots set aside so the rest of the grid stays usable
	nodes    int
	budget   int
	abort    bool
	timeout  bool
	cancel   bool
	deadline time.Time
	fail     []int
	rng      *rand.Rand
	jitter   float64
	scratch  map[int]wordlist.Bitset
	inQ      []bool
	levels   []*state
}

func newSolver(g *grid.Grid, wl *wordlist.List, opt Options) (*solver, error) {
	if g == nil {
		return nil, fmt.Errorf("no grid")
	}
	s := &solver{g: g, L: g.Layout(), wl: wl, opt: opt, scratch: map[int]wordlist.Bitset{}}
	s.slots = s.L.Slots
	n := len(s.slots)
	s.bk = make([]*wordlist.Bucket, n)
	s.isVar = make([]bool, n)
	s.target = make([]bool, n)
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
	s.buildCross()
	return s, nil
}

func (s *solver) buildCross() {
	s.cross = make([][]crossing, len(s.slots))
	for id, sl := range s.slots {
		if !s.isVar[id] {
			continue
		}
		for p, cell := range sl.Cells {
			if s.g.IsLetter(cell) {
				continue // fixed letter: a unary constraint, already in the pattern
			}
			o := s.L.CellSlots[cell][1-int(sl.Dir)]
			if o < 0 || !s.isVar[o] {
				continue
			}
			s.cross[id] = append(s.cross[id], crossing{p, o, indexOf(s.slots[o].Cells, cell)})
		}
	}
}

func indexOf(a []int, v int) int {
	for i, x := range a {
		if x == v {
			return i
		}
	}
	return -1
}

// initState builds domains from the slot patterns; returns a slot whose
// domain is empty, or -1.
func (s *solver) initState() (*state, int) {
	st := &state{dom: make([]wordlist.Bitset, len(s.slots)), mask: make([][]uint32, len(s.slots))}
	culprit := -1
	for id, sl := range s.slots {
		if !s.isVar[id] {
			continue
		}
		st.mask[id] = make([]uint32, sl.Len)
		for p := range st.mask[id] {
			st.mask[id][p] = 1<<26 - 1
		}
		if s.bk[id] == nil {
			st.dom[id] = wordlist.Bitset{}
			if culprit < 0 {
				culprit = id
			}
			continue
		}
		st.dom[id] = s.bk[id].PatternSet(s.g.Pattern(sl), s.opt.MinScore)
		if !st.dom[id].Any() && culprit < 0 {
			culprit = id
		}
	}
	if culprit >= 0 || s.opt.AllowDuplicates {
		return st, culprit
	}
	// Words already complete in the grid may not be reused.
	for id, sl := range s.slots {
		if s.isVar[id] {
			continue
		}
		w := s.g.Pattern(sl)
		for t := range s.slots {
			if s.isVar[t] && s.slots[t].Len == sl.Len && s.bk[t] != nil {
				if k := s.bk[t].Index(w); k >= 0 && st.dom[t].Has(k) {
					st.dom[t].Clear(k)
					if !st.dom[t].Any() && culprit < 0 {
						culprit = t
					}
				}
			}
		}
	}
	return st, culprit
}

// prepare builds the initial arc-consistent state. A dead slot for which
// isolate returns true is set aside (recorded in s.excluded) so the rest of
// the grid can still be worked on; any other dead slot is returned.
func (s *solver) prepare(isolate func(id int) bool) (*state, int) {
	for {
		st, culprit := s.initState()
		if culprit < 0 {
			var all []int
			for id := range s.slots {
				if s.isVar[id] {
					all = append(all, id)
				}
			}
			culprit = s.propagate(st, all)
		}
		if culprit < 0 {
			return st, -1
		}
		if !isolate(culprit) {
			return st, culprit
		}
		d := s.describe(culprit, 0)
		s.excluded = append(s.excluded, d)
		s.isVar[culprit], s.target[culprit] = false, false
		s.buildCross()
	}
}

// letterMask returns the letters (bit c = 'A'+c) slot id's domain allows at
// position p, using and refreshing the cache in st.
func (s *solver) letterMask(st *state, id, p int) uint32 {
	m := st.mask[id][p]
	if m&exact != 0 {
		return m &^ exact
	}
	d := st.dom[id]
	b := s.bk[id]
	var out uint32
	if d.CountUpTo(32) < 32 {
		d.ForEach(func(k int) bool {
			out |= 1 << (b.Words[k].Text[p] - 'A')
			return true
		})
	} else {
		for mm := m; mm != 0; mm &= mm - 1 { // only letters still possible
			c := bits.TrailingZeros32(mm)
			if d.Intersects(b.Pos[p][c]) {
				out |= 1 << uint(c)
			}
		}
	}
	st.mask[id][p] = out | exact
	return out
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
func (s *solver) propagate(st *state, queue []int) int {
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
			m := s.letterMask(st, id, x.pos)
			mt := s.letterMask(st, x.other, x.opos)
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
			st.dom[x.other].And(sc)
			st.shrunk(x.other)
			if !st.dom[x.other].Any() {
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
func (s *solver) order(st *state, id int, assigned []int) []int {
	b := s.bk[id]
	var top []cand
	var rest []int
	st.dom[id].ForEach(func(k int) bool {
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
			n := st.dom[x.other].AndCount(s.bk[x.other].Pos[x.opos][w[x.pos]-'A'])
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
func (s *solver) pick(st *state, assigned []int) int {
	best, bestV := -1, math.Inf(1)
	for id := range s.slots {
		if !s.target[id] || assigned[id] >= 0 {
			continue
		}
		n := st.dom[id].CountUpTo(1 << 30)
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

// leafOK checks the no-duplicates rule over every entry the assignment
// completes, including non-target slots completed only through crossings
// (possible when filling a subset of slots).
func (s *solver) leafOK(assigned []int) bool {
	if s.opt.AllowDuplicates {
		return true
	}
	cells := append([]byte(nil), s.g.Cells...)
	for id, k := range assigned {
		if k >= 0 {
			w := s.bk[id].Words[k].Text
			for p, c := range s.slots[id].Cells {
				cells[c] = w[p]
			}
		}
	}
	seen := map[string]bool{}
	buf := make([]byte, 0, 32)
	for _, sl := range s.slots {
		buf = buf[:0]
		for _, c := range sl.Cells {
			if cells[c] < 'A' || cells[c] > 'Z' {
				buf = nil
				break
			}
			buf = append(buf, cells[c])
		}
		if buf == nil {
			buf = make([]byte, 0, 32)
			continue
		}
		if seen[string(buf)] {
			return false
		}
		seen[string(buf)] = true
	}
	return true
}

func (s *solver) search(st *state, assigned []int, depth int) bool {
	id := s.pick(st, assigned)
	if id < 0 {
		return s.leafOK(assigned)
	}
	if depth >= len(s.levels) {
		s.levels = append(s.levels, st.clone())
	}
	nd := s.levels[depth]
	for _, k := range s.order(st, id, assigned) {
		s.nodes++
		if s.nodes > s.budget {
			s.abort = true
			return false
		}
		if s.nodes&127 == 0 {
			if time.Now().After(s.deadline) {
				s.abort, s.timeout = true, true
				return false
			}
			select {
			case <-s.opt.Cancel:
				s.abort, s.cancel = true, true
				return false
			default:
			}
		}
		nd.copyFrom(st)
		for i := range nd.dom[id] {
			nd.dom[id][i] = 0
		}
		nd.dom[id].Set(k)
		nd.shrunk(id)
		queue := []int{id}
		culprit := -1
		if !s.opt.AllowDuplicates {
			for t := range s.slots {
				if t != id && s.isVar[t] && s.slots[t].Len == s.slots[id].Len && nd.dom[t].Has(k) {
					nd.dom[t].Clear(k)
					nd.shrunk(t)
					if !nd.dom[t].Any() {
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
		res.Entries, res.AvgScore, res.MinScore = entries(res.Grid, s.slots, wl, s.isVarOrig(g))
		res.Excluded = s.excluded
		return res
	}

	// When filling a subset, a dead slot outside it must not block the fill.
	st, culprit := s.prepare(func(id int) bool { return opt.Only != nil && !s.target[id] })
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
		work := st.clone()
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
		switch {
		case !s.abort:
			res.Status = Unfillable
			res.Dead = s.hotspots(3)
			res.Message = "exhaustive search found no fill with this wordlist and minimum score"
			return finish(), nil
		case s.cancel:
			res.Status = GaveUp
			res.Message = "cancelled"
			return finish(), nil
		case s.timeout:
			res.Status = GaveUp
			res.Dead = s.hotspots(3)
			res.Message = fmt.Sprintf("no fill found within %v (%d attempts, %d nodes); try a lower minimum score, fewer constraints, or more time", opt.Timeout, res.Attempts, s.nodes)
			return finish(), nil
		}
		budget *= 1.6
	}
}

// isVarOrig reports which slots were incomplete in the input grid.
func (s *solver) isVarOrig(g *grid.Grid) []bool {
	out := make([]bool, len(s.slots))
	for id, sl := range s.slots {
		out[id] = !g.Complete(sl)
	}
	return out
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
			if !e.Fixed {
				tot += e.Score
				n++
				if e.Score < min {
					min = e.Score
				}
			}
		}
		out = append(out, e)
	}
	if n == 0 {
		return out, 0, 0
	}
	return out, float64(tot) / float64(n), min
}
