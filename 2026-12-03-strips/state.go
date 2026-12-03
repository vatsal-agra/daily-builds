package main

import "math/bits"

const Inf = 1 << 30

// Model is a Task plus precomputed indexes for fast successor generation and relaxation.
type Model struct {
	T       *Task
	W       int     // words per state bitset
	watch   [][]int // fact -> ops that use it as their watch precondition
	noPre   []int   // ops without preconditions
	preOf   [][]int // fact -> ops with that fact as a precondition
	goalSet []int
}

func NewModel(t *Task) *Model {
	m := &Model{T: t, W: (len(t.Facts) + 63) / 64}
	if m.W == 0 {
		m.W = 1
	}
	m.watch = make([][]int, len(t.Facts))
	m.preOf = make([][]int, len(t.Facts))
	cnt := make([]int, len(t.Facts))
	for _, op := range t.Ops {
		for _, p := range op.Pre {
			cnt[p]++
		}
	}
	for i, op := range t.Ops {
		if len(op.Pre) == 0 {
			m.noPre = append(m.noPre, i)
			continue
		}
		best := op.Pre[0]
		for _, p := range op.Pre {
			if cnt[p] < cnt[best] { // watch the rarest precondition
				best = p
			}
			m.preOf[p] = append(m.preOf[p], i)
		}
		m.watch[best] = append(m.watch[best], i)
	}
	m.goalSet = t.Goal
	return m
}

type State []uint64

func (m *Model) InitState() State {
	s := make(State, m.W)
	for _, f := range m.T.Init {
		s[f>>6] |= 1 << (uint(f) & 63)
	}
	return s
}

func (s State) Has(f int) bool { return s[f>>6]>>(uint(f)&63)&1 == 1 }

func (s State) Key() string {
	b := make([]byte, len(s)*8)
	for i, w := range s {
		for j := 0; j < 8; j++ {
			b[i*8+j] = byte(w >> (8 * uint(j)))
		}
	}
	return string(b)
}

func (m *Model) IsGoal(s State) bool {
	for _, g := range m.goalSet {
		if !s.Has(g) {
			return false
		}
	}
	return true
}

func (m *Model) Applicable(s State, buf []int) []int {
	buf = buf[:0]
	buf = append(buf, m.noPre...)
	for wi, w := range s {
		for w != 0 {
			b := bits.TrailingZeros64(w)
			w &= w - 1
			f := wi*64 + b
			for _, oi := range m.watch[f] {
				ok := true
				for _, p := range m.T.Ops[oi].Pre {
					if !s.Has(p) {
						ok = false
						break
					}
				}
				if ok {
					buf = append(buf, oi)
				}
			}
		}
	}
	return buf
}

func (m *Model) Apply(s State, oi int) State {
	op := m.T.Ops[oi]
	n := make(State, len(s))
	copy(n, s)
	for _, d := range op.Del {
		n[d>>6] &^= 1 << (uint(d) & 63)
	}
	for _, a := range op.Add {
		n[a>>6] |= 1 << (uint(a) & 63)
	}
	return n
}

// Facts lists the names of facts true in s (complement facts included).
func (m *Model) Facts(s State) []int {
	var out []int
	for f := range m.T.Facts {
		if s.Has(f) {
			out = append(out, f)
		}
	}
	return out
}
