package main

import (
	"container/heap"
	"fmt"
	"time"
)

type Node struct {
	State  State
	Parent int
	Op     int
	G      int
	H      []int
	lm     []uint64
	closed bool
	pref   []int // preferred operators for expanding this node
}

type Config struct {
	Algo      string // bfs | astar | wastar | gbfs | ehc
	Heurs     []string
	Weight    int
	MaxExpand int
	MaxNodes  int // memory guard: stop when this many states are stored (0 = default 3,000,000)
	Timeout   time.Duration
}

type Result struct {
	Status    string // solved | unsolvable | limit | timeout
	Plan      []int
	Cost      int
	Optimal   bool // proven cost-optimal
	Expanded  int
	Generated int
	Evaluated int
	Time      time.Duration
	H0        []int
	Note      string
	Algo      string
	Heurs     string
}

type searcher struct {
	m     *Model
	cfg   Config
	hs    []Heuristic
	nodes []*Node
	index map[string]int
	res   *Result
	start time.Time
	ticks int
}

type item struct{ node, f, h, seq int }
type openList []item

func (o openList) Len() int { return len(o) }
func (o openList) Less(i, j int) bool {
	if o[i].f != o[j].f {
		return o[i].f < o[j].f
	}
	if o[i].h != o[j].h {
		return o[i].h < o[j].h
	}
	return o[i].seq < o[j].seq
}
func (o openList) Swap(i, j int) { o[i], o[j] = o[j], o[i] }
func (o *openList) Push(x any)   { *o = append(*o, x.(item)) }
func (o *openList) Pop() any {
	old := *o
	n := len(old) - 1
	it := old[n]
	*o = old[:n]
	return it
}

func (s *searcher) extract(i int) []int {
	var rev []int
	for ; s.nodes[i].Parent >= 0; i = s.nodes[i].Parent {
		rev = append(rev, s.nodes[i].Op)
	}
	for l, r := 0, len(rev)-1; l < r; l, r = l+1, r-1 {
		rev[l], rev[r] = rev[r], rev[l]
	}
	return rev
}

func (s *searcher) limit() string {
	if s.cfg.MaxExpand > 0 && s.res.Expanded >= s.cfg.MaxExpand {
		return "limit"
	}
	limitN := s.cfg.MaxNodes
	if limitN == 0 {
		limitN = 3_000_000
	}
	if len(s.nodes) > limitN {
		s.res.Note = fmt.Sprintf("stopped at %d stored states (memory guard; raise with -maxnodes)", len(s.nodes))
		return "limit"
	}
	s.ticks++
	if s.cfg.Timeout > 0 && s.ticks&255 == 0 && time.Since(s.start) > s.cfg.Timeout {
		return "timeout"
	}
	return ""
}

// eval computes all heuristic values for a node; returns false for dead ends.
func (s *searcher) eval(n *Node) (alive bool, pref []int) {
	n.H = make([]int, len(s.hs))
	s.res.Evaluated++
	for i, h := range s.hs {
		v, p := h.Eval(n)
		if v >= Inf {
			return false, nil
		}
		n.H[i] = v
		if i == 0 || len(pref) == 0 {
			pref = append(pref, p...)
		}
	}
	n.pref = pref
	return true, pref
}

func (s *searcher) newNode(st State, parent, op, g int) *Node {
	n := &Node{State: st, Parent: parent, Op: op, G: g}
	for _, h := range s.hs {
		if ph, ok := h.(PathHeuristic); ok {
			if parent < 0 {
				ph.Root(n)
			} else {
				ph.Advance(s.nodes[parent], n)
			}
		}
	}
	return n
}

// Solve runs the configured search.
func Solve(m *Model, cfg Config) (*Result, error) {
	res := &Result{Algo: cfg.Algo}
	s := &searcher{m: m, cfg: cfg, index: map[string]int{}, res: res, start: time.Now()}
	defer func() { res.Time = time.Since(s.start) }()
	if cfg.Algo != "bfs" {
		if len(cfg.Heurs) == 0 {
			return nil, fmt.Errorf("algorithm %s needs a heuristic", cfg.Algo)
		}
		for _, hn := range cfg.Heurs {
			h, err := MakeHeuristic(hn, m)
			if err != nil {
				return nil, err
			}
			s.hs = append(s.hs, h)
			res.Heurs += h.Name() + " "
		}
	}
	if cfg.Weight < 1 || cfg.Algo == "astar" {
		s.cfg.Weight = 1
	}
	if (cfg.Algo == "astar" || cfg.Algo == "wastar") && len(s.hs) != 1 {
		return nil, fmt.Errorf("%s uses exactly one heuristic", cfg.Algo)
	}
	root := s.newNode(m.InitState(), -1, -1, 0)
	s.nodes = append(s.nodes, root)
	s.index[root.State.Key()] = 0
	alive := true
	if cfg.Algo != "bfs" {
		alive, _ = s.eval(root)
		res.H0 = root.H
	}
	if m.IsGoal(root.State) {
		res.Status, res.Optimal = "solved", true
		return res, nil
	}
	if !alive {
		res.Status = "unsolvable"
		res.Note = "initial state is a dead end under the delete relaxation (proved: no plan exists)"
		return res, nil
	}
	switch cfg.Algo {
	case "bfs":
		s.bfs()
	case "astar", "wastar":
		s.astar()
	case "gbfs":
		s.gbfs()
	case "ehc":
		s.ehc()
	default:
		return nil, fmt.Errorf("unknown algorithm %q (bfs, astar, wastar, gbfs, ehc)", cfg.Algo)
	}
	return res, nil
}

func (s *searcher) finish(goal int) {
	s.res.Status = "solved"
	s.res.Plan = s.extract(goal)
	for _, o := range s.res.Plan {
		s.res.Cost += s.m.T.Ops[o].Cost
	}
}

func (s *searcher) bfs() {
	queue := []int{0}
	var buf []int
	unit := true
	for _, o := range s.m.T.Ops {
		if o.Cost != 1 {
			unit = false
		}
	}
	for qi := 0; qi < len(queue); qi++ {
		if st := s.limit(); st != "" {
			s.res.Status = st
			return
		}
		cur := queue[qi]
		s.res.Expanded++
		buf = s.m.Applicable(s.nodes[cur].State, buf)
		for _, oi := range append([]int{}, buf...) {
			ns := s.m.Apply(s.nodes[cur].State, oi)
			k := ns.Key()
			if _, ok := s.index[k]; ok {
				continue
			}
			s.res.Generated++
			n := s.newNode(ns, cur, oi, s.nodes[cur].G+s.m.T.Ops[oi].Cost)
			s.nodes = append(s.nodes, n)
			s.index[k] = len(s.nodes) - 1
			if s.m.IsGoal(ns) {
				s.finish(len(s.nodes) - 1)
				s.res.Optimal = unit
				return
			}
			queue = append(queue, len(s.nodes)-1)
		}
	}
	s.res.Status = "unsolvable"
	s.res.Note = "state space exhausted: proved unsolvable"
}

func (s *searcher) astar() {
	w := s.cfg.Weight
	open := &openList{}
	seq := 0
	push := func(i int) {
		n := s.nodes[i]
		heap.Push(open, item{i, n.G + w*n.H[0], n.H[0], seq})
		seq++
	}
	push(0)
	var buf []int
	for open.Len() > 0 {
		if st := s.limit(); st != "" {
			s.res.Status = st
			return
		}
		it := heap.Pop(open).(item)
		n := s.nodes[it.node]
		if it.f != n.G+w*n.H[0] { // stale entry (g improved)
			continue
		}
		if s.m.IsGoal(n.State) {
			s.finish(it.node)
			s.res.Optimal = w == 1 && s.hs[0].Admissible()
			if !s.res.Optimal {
				s.res.Note = "heuristic/weight not guaranteed optimal"
			}
			return
		}
		s.res.Expanded++
		buf = s.m.Applicable(n.State, buf)
		for _, oi := range append([]int{}, buf...) {
			ns := s.m.Apply(n.State, oi)
			g := n.G + s.m.T.Ops[oi].Cost
			k := ns.Key()
			if j, ok := s.index[k]; ok {
				o := s.nodes[j]
				if g < o.G && o.H[0] < Inf {
					o.G, o.Parent, o.Op = g, it.node, oi
					push(j)
				}
				continue
			}
			s.res.Generated++
			c := s.newNode(ns, it.node, oi, g)
			if alive, _ := s.eval(c); !alive {
				c.H = []int{Inf}
				s.nodes = append(s.nodes, c)
				s.index[k] = len(s.nodes) - 1
				continue
			}
			s.nodes = append(s.nodes, c)
			s.index[k] = len(s.nodes) - 1
			push(len(s.nodes) - 1)
		}
	}
	s.res.Status = "unsolvable"
	s.res.Note = "open list exhausted: proved unsolvable"
}

// gbfs is lazy greedy best-first search (Fast Downward style): successors are queued with their
// parent's heuristic value and only evaluated when popped. One queue per heuristic plus one
// preferred-operator queue per heuristic, alternated by priority; a queue that produces a new
// best heuristic value is boosted by 1000 turns.
func (s *searcher) gbfs() {
	nh := len(s.hs)
	nq := nh * 2
	qs := make([][]lazyItem, nq)
	prio := make([]int, nq)
	best := make([]int, nh)
	for i := range best {
		best[i] = Inf
	}
	seq := 0
	var buf []int
	expand := func(idx int) {
		n := s.nodes[idx]
		buf = s.m.Applicable(n.State, buf)
		ps := map[int]bool{}
		for _, p := range n.pref {
			ps[p] = true
		}
		for _, oi := range buf {
			for hi := 0; hi < nh; hi++ {
				lazyPush(&qs[hi*2], lazyItem{idx, oi, n.H[hi], seq})
				if ps[oi] {
					lazyPush(&qs[hi*2+1], lazyItem{idx, oi, n.H[hi], seq})
				}
			}
			seq++
		}
	}
	note := func(n *Node) {
		for hi, v := range n.H {
			if v < best[hi] {
				best[hi] = v
				for q := 1; q < nq; q += 2 {
					prio[q] -= 1000
				}
			}
		}
	}
	root := s.nodes[0]
	note(root)
	expand(0)
	s.res.Expanded++
	for {
		pick := -1
		for q := 0; q < nq; q++ {
			if len(qs[q]) > 0 && (pick < 0 || prio[q] < prio[pick]) {
				pick = q
			}
		}
		if pick < 0 {
			break
		}
		prio[pick]++
		it := lazyPop(&qs[pick])
		if st := s.limit(); st != "" {
			s.res.Status = st
			return
		}
		par := s.nodes[it.parent]
		ns := s.m.Apply(par.State, it.op)
		k := ns.Key()
		if _, seen := s.index[k]; seen {
			continue
		}
		s.res.Generated++
		c := s.newNode(ns, it.parent, it.op, par.G+s.m.T.Ops[it.op].Cost)
		alive, _ := s.eval(c)
		s.nodes = append(s.nodes, c)
		idx := len(s.nodes) - 1
		s.index[k] = idx
		if !alive {
			continue
		}
		if s.m.IsGoal(ns) {
			s.finish(idx)
			return
		}
		s.res.Expanded++
		note(c)
		expand(idx)
	}
	s.res.Status = "unsolvable"
	s.res.Note = "state space exhausted (only provably dead states were pruned): no plan exists"
}

type lazyItem struct{ parent, op, h, seq int }

func lazyLess(a, b lazyItem) bool {
	if a.h != b.h {
		return a.h < b.h
	}
	return a.seq < b.seq
}

func lazyPush(q *[]lazyItem, it lazyItem) {
	*q = append(*q, it)
	h := *q
	i := len(h) - 1
	for i > 0 {
		p := (i - 1) / 2
		if !lazyLess(h[i], h[p]) {
			break
		}
		h[i], h[p] = h[p], h[i]
		i = p
	}
}

func lazyPop(q *[]lazyItem) lazyItem {
	h := *q
	top := h[0]
	n := len(h) - 1
	h[0] = h[n]
	h = h[:n]
	for i := 0; ; {
		l, r, m := 2*i+1, 2*i+2, i
		if l < n && lazyLess(h[l], h[m]) {
			m = l
		}
		if r < n && lazyLess(h[r], h[m]) {
			m = r
		}
		if m == i {
			break
		}
		h[i], h[m] = h[m], h[i]
		i = m
	}
	*q = h
	return top
}

// ehc is enforced hill-climbing: from the current state, breadth-first search for a strictly better
// state, restricted to helpful actions when the heuristic provides them. Falls back to gbfs on failure.
func (s *searcher) ehc() {
	cur := 0
	var buf []int
	for !s.m.IsGoal(s.nodes[cur].State) {
		best := s.nodes[cur].H[0]
		queue := []int{cur}
		local := map[string]bool{s.nodes[cur].State.Key(): true}
		found := -1
		for qi := 0; qi < len(queue) && found < 0; qi++ {
			if st := s.limit(); st != "" {
				s.res.Status = st
				return
			}
			p := queue[qi]
			pn := s.nodes[p]
			s.res.Expanded++
			buf = s.m.Applicable(pn.State, buf)
			ops := append([]int{}, buf...)
			if len(pn.pref) > 0 {
				ops = pn.pref
			}
			for _, oi := range ops {
				ns := s.m.Apply(pn.State, oi)
				k := ns.Key()
				if local[k] {
					continue
				}
				local[k] = true
				s.res.Generated++
				c := s.newNode(ns, p, oi, pn.G+s.m.T.Ops[oi].Cost)
				alive, _ := s.eval(c)
				if !alive {
					continue
				}
				s.nodes = append(s.nodes, c)
				id := len(s.nodes) - 1
				if s.m.IsGoal(ns) || c.H[0] < best {
					found = id
					break
				}
				queue = append(queue, id)
			}
		}
		if found < 0 {
			s.res.Note = "EHC hit a dead end; fell back to greedy best-first"
			s.nodes = s.nodes[:1]
			s.index = map[string]int{s.nodes[0].State.Key(): 0}
			s.gbfs()
			return
		}
		cur = found
	}
	s.finish(cur)
	s.res.Note = "enforced hill-climbing"
}
