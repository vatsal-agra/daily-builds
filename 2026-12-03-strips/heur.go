package main

import (
	"container/heap"
	"fmt"
	"math/bits"
)

// Heuristic evaluates search nodes. Pref lists preferred (helpful) operator indices.
type Heuristic interface {
	Name() string
	Admissible() bool
	Eval(n *Node) (h int, pref []int)
}

// PathHeuristic is implemented by heuristics that keep per-path data in the node (landmarks).
type PathHeuristic interface {
	Root(n *Node)
	Advance(parent, child *Node)
}

type pq struct {
	f []int
	c []int
}

func (q *pq) Len() int           { return len(q.f) }
func (q *pq) Less(i, j int) bool { return q.c[i] < q.c[j] }
func (q *pq) Swap(i, j int)      { q.f[i], q.f[j] = q.f[j], q.f[i]; q.c[i], q.c[j] = q.c[j], q.c[i] }
func (q *pq) Push(x any)         { p := x.([2]int); q.f = append(q.f, p[0]); q.c = append(q.c, p[1]) }
func (q *pq) Pop() any {
	n := len(q.f) - 1
	r := [2]int{q.f[n], q.c[n]}
	q.f, q.c = q.f[:n], q.c[:n]
	return r
}

// Relax is the delete-relaxation engine shared by h_max, h_add and h_FF.
type Relax struct {
	m       *Model
	mode    string // "max" | "add" | "ff"
	cost    []int
	support []int
	cnt     []int
	acc     []int
	popped  []bool
}

func NewRelax(m *Model, mode string) *Relax {
	return &Relax{m: m, mode: mode, cost: make([]int, len(m.T.Facts)), support: make([]int, len(m.T.Facts)),
		cnt: make([]int, len(m.T.Ops)), acc: make([]int, len(m.T.Ops)), popped: make([]bool, len(m.T.Facts))}
}

func (r *Relax) Name() string     { return "h" + r.mode }
func (r *Relax) Admissible() bool { return r.mode == "max" }

// explore runs a Dijkstra-style relaxed exploration from the given state facts.
func (r *Relax) explore(s State) {
	m, t := r.m, r.m.T
	for i := range r.cost {
		r.cost[i], r.support[i], r.popped[i] = Inf, -1, false
	}
	for i, op := range t.Ops {
		r.cnt[i], r.acc[i] = len(op.Pre), 0
	}
	q := &pq{}
	fire := func(oi int) {
		op := t.Ops[oi]
		c := op.Cost + r.acc[oi]
		for _, a := range op.Add {
			if c < r.cost[a] {
				r.cost[a], r.support[a] = c, oi
				heap.Push(q, [2]int{a, c})
			}
		}
	}
	for wi, w := range s {
		for w != 0 {
			b := bits.TrailingZeros64(w)
			w &= w - 1
			f := wi*64 + b
			r.cost[f] = 0
			heap.Push(q, [2]int{f, 0})
		}
	}
	for _, oi := range m.noPre {
		fire(oi)
	}
	goalsLeft := map[int]bool{}
	for _, g := range t.Goal {
		goalsLeft[g] = true
	}
	for q.Len() > 0 {
		it := heap.Pop(q).([2]int)
		f, c := it[0], it[1]
		if r.popped[f] || c > r.cost[f] {
			continue
		}
		r.popped[f] = true
		delete(goalsLeft, f)
		if len(goalsLeft) == 0 && len(t.Goal) > 0 {
			return
		}
		for _, oi := range m.preOf[f] {
			if r.mode == "max" {
				if c > r.acc[oi] {
					r.acc[oi] = c
				}
			} else {
				r.acc[oi] += c
			}
			r.cnt[oi]--
			if r.cnt[oi] == 0 {
				fire(oi)
			}
		}
	}
}

func (r *Relax) Eval(n *Node) (int, []int) {
	t := r.m.T
	r.explore(n.State)
	for _, g := range t.Goal {
		if r.cost[g] >= Inf {
			return Inf, nil
		}
	}
	switch r.mode {
	case "max":
		h := 0
		for _, g := range t.Goal {
			if r.cost[g] > h {
				h = r.cost[g]
			}
		}
		return h, nil
	case "add":
		h := 0
		for _, g := range t.Goal {
			h += r.cost[g]
		}
		return h, nil
	}
	// h_FF: extract a relaxed plan by following best supporters from the goals.
	seenF := map[int]bool{}
	seenOp := map[int]bool{}
	stack := append([]int{}, t.Goal...)
	h := 0
	var pref []int
	for len(stack) > 0 {
		f := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		if seenF[f] || n.State.Has(f) {
			continue
		}
		seenF[f] = true
		oi := r.support[f]
		if oi < 0 || seenOp[oi] {
			continue
		}
		seenOp[oi] = true
		op := r.m.T.Ops[oi]
		h += op.Cost
		helpful := true
		for _, p := range op.Pre {
			if !n.State.Has(p) {
				helpful = false
			}
			stack = append(stack, p)
		}
		if helpful {
			pref = append(pref, oi)
		}
	}
	return h, pref
}

// GoalCount counts unsatisfied goal facts (inadmissible in general).
type GoalCount struct{ m *Model }

func (g *GoalCount) Name() string     { return "goalcount" }
func (g *GoalCount) Admissible() bool { return false }
func (g *GoalCount) Eval(n *Node) (int, []int) {
	h := 0
	for _, f := range g.m.T.Goal {
		if !n.State.Has(f) {
			h++
		}
	}
	return h, nil
}

// Blind is 0 everywhere (making A* uniform-cost search).
type Blind struct{}

func (Blind) Name() string              { return "blind" }
func (Blind) Admissible() bool          { return true }
func (Blind) Eval(n *Node) (int, []int) { return 0, nil }

// Landmarks implements Zhu–Givan fact landmarks and the LAMA-style LM-count heuristic.
type Landmarks struct {
	m      *Model
	W      int
	LM     [][]uint64 // per fact: bitset of fact landmarks necessary to achieve it
	Goals  []uint64   // landmarks of the conjunctive goal
	Count  int
	Dead   bool
	listed []int
}

func BuildLandmarks(m *Model) *Landmarks {
	t := m.T
	nf := len(t.Facts)
	W := (nf + 63) / 64
	if W == 0 {
		W = 1
	}
	l := &Landmarks{m: m, W: W, LM: make([][]uint64, nf)}
	inInit := map[int]bool{}
	for _, f := range t.Init {
		inInit[f] = true
		s := make([]uint64, W)
		s[f>>6] |= 1 << (uint(f) & 63)
		l.LM[f] = s
	}
	// nil == "top" (not yet reached).
	changed := true
	for changed {
		changed = false
		for _, op := range t.Ops {
			u := make([]uint64, W)
			ok := true
			for _, p := range op.Pre {
				if l.LM[p] == nil {
					ok = false
					break
				}
				for i := range u {
					u[i] |= l.LM[p][i]
				}
			}
			if !ok {
				continue
			}
			for _, a := range op.Add {
				if inInit[a] {
					continue
				}
				nu := append([]uint64{}, u...)
				nu[a>>6] |= 1 << (uint(a) & 63)
				if l.LM[a] == nil {
					l.LM[a] = nu
					changed = true
					continue
				}
				for i := range nu {
					nu[i] &= l.LM[a][i]
				}
				for i := range nu {
					if nu[i] != l.LM[a][i] {
						l.LM[a] = nu
						changed = true
						break
					}
				}
			}
		}
	}
	l.Goals = make([]uint64, W)
	for _, g := range t.Goal {
		if l.LM[g] == nil {
			l.Dead = true
			continue
		}
		for i := range l.Goals {
			l.Goals[i] |= l.LM[g][i]
		}
	}
	for i, w := range l.Goals {
		for ; w != 0; w &= w - 1 {
			l.listed = append(l.listed, i*64+bits.TrailingZeros64(w))
		}
	}
	l.Count = len(l.listed)
	return l
}

// List returns the landmark fact ids.
func (l *Landmarks) List() []int { return l.listed }

func (l *Landmarks) Name() string     { return "lmcount" }
func (l *Landmarks) Admissible() bool { return false }

func (l *Landmarks) accept(parent, child *Node) []uint64 {
	acc := make([]uint64, l.W)
	if parent != nil {
		copy(acc, parent.lm)
	}
	// iterate: accepting one landmark may enable another with the same state
	for progress := true; progress; {
		progress = false
		for _, f := range l.listed {
			if acc[f>>6]>>(uint(f)&63)&1 == 1 || !child.State.Has(f) {
				continue
			}
			ok := true
			for i, w := range l.LM[f] {
				bit := w
				if f>>6 == i {
					bit &^= 1 << (uint(f) & 63)
				}
				if bit&^acc[i] != 0 {
					ok = false
					break
				}
			}
			if ok {
				acc[f>>6] |= 1 << (uint(f) & 63)
				progress = true
			}
		}
	}
	return acc
}

func (l *Landmarks) Root(n *Node)       { n.lm = l.accept(nil, n) }
func (l *Landmarks) Advance(p, c *Node) { c.lm = l.accept(p, c) }
func (l *Landmarks) Eval(n *Node) (int, []int) {
	if l.Dead {
		return Inf, nil
	}
	h := 0
	for _, f := range l.listed {
		if n.lm[f>>6]>>(uint(f)&63)&1 == 0 {
			h++
		}
	}
	for _, g := range l.m.T.Goal { // reached goal landmarks that have been undone must be re-achieved
		if !n.State.Has(g) && n.lm[g>>6]>>(uint(g)&63)&1 == 1 {
			h++
		}
	}
	return h, nil
}

func MakeHeuristic(name string, m *Model) (Heuristic, error) {
	switch name {
	case "blind":
		return Blind{}, nil
	case "goalcount", "gc":
		return &GoalCount{m}, nil
	case "hmax", "max":
		return NewRelax(m, "max"), nil
	case "hadd", "add":
		return NewRelax(m, "add"), nil
	case "hff", "ff":
		return NewRelax(m, "ff"), nil
	case "lm", "lmcount":
		return BuildLandmarks(m), nil
	}
	return nil, fmt.Errorf("unknown heuristic %q (blind, goalcount, hmax, hadd, hff, lmcount)", name)
}
