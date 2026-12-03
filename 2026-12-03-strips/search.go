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
	if s.cfg.Timeout > 0 && s.res.Expanded&255 == 0 && time.Since(s.start) > s.cfg.Timeout {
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
				if g < o.G {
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

// gbfs is greedy best-first with one queue per heuristic plus a preferred-operator queue,
// alternated round-robin (LAMA/FD style multi-queue).
func (s *searcher) gbfs() {
	nq := len(s.hs) * 2
	qs := make([]*openList, nq)
	for i := range qs {
		qs[i] = &openList{}
	}
	seq := 0
	push := func(i int, preferred bool) {
		n := s.nodes[i]
		for hi := range s.hs {
			heap.Push(qs[hi*2], item{i, n.H[hi], n.H[hi], seq})
			if preferred {
				heap.Push(qs[hi*2+1], item{i, n.H[hi], n.H[hi], seq})
			}
		}
		seq++
	}
	push(0, false)
	var buf []int
	turn := 0
	for {
		var it item
		found := false
		for tries := 0; tries < nq; tries++ {
			q := qs[turn%nq]
			turn++
			for q.Len() > 0 {
				c := heap.Pop(q).(item)
				if s.nodes[c.node].closed {
					continue
				}
				it, found = c, true
				break
			}
			if found {
				break
			}
		}
		if !found {
			break
		}
		if st := s.limit(); st != "" {
			s.res.Status = st
			return
		}
		n := s.nodes[it.node]
		n.closed = true
		if s.m.IsGoal(n.State) {
			s.finish(it.node)
			return
		}
		s.res.Expanded++
		buf = s.m.Applicable(n.State, buf)
		ops := append([]int{}, buf...)
		ps := map[int]bool{}
		for _, p := range n.pref {
			ps[p] = true
		}
		for _, oi := range ops {
			ns := s.m.Apply(n.State, oi)
			k := ns.Key()
			if _, ok := s.index[k]; ok {
				continue
			}
			s.res.Generated++
			c := s.newNode(ns, it.node, oi, n.G+s.m.T.Ops[oi].Cost)
			alive, _ := s.eval(c)
			s.nodes = append(s.nodes, c)
			s.index[k] = len(s.nodes) - 1
			if !alive {
				c.closed = true
				continue
			}
			push(len(s.nodes)-1, ps[oi])
		}
	}
	s.res.Status = "unsolvable"
	s.res.Note = "open lists exhausted (with dead-end pruning by an inadmissible heuristic: not a proof)"
	s.res.Note = "state space exhausted (only provably dead states were pruned): no plan exists"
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
