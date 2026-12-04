package main

import (
	"fmt"
	"math/rand/v2"
)

// Othello on an NxN board (N even). Move m in [0,N*N) places a disc; m == N*N is
// a pass, legal only when the player has no placement but the opponent might.
type Othello struct {
	n      int
	b      []int8
	turn   int
	last   int
	over   bool
	winner int
	passes int
}

func NewOthello(n int) *Othello {
	o := &Othello{n: n, b: make([]int8, n*n), last: -1, winner: -1}
	for i := range o.b {
		o.b[i] = -1
	}
	h := n / 2
	o.b[(h-1)*n+h-1], o.b[h*n+h] = 1, 1
	o.b[(h-1)*n+h], o.b[h*n+h-1] = 0, 0
	return o
}

var dirs8 = [8][2]int{{-1, -1}, {-1, 0}, {-1, 1}, {0, -1}, {0, 1}, {1, -1}, {1, 0}, {1, 1}}

func (o *Othello) Name() string {
	if o.n == 8 {
		return "othello"
	}
	return fmt.Sprintf("othello%d", o.n)
}
func (o *Othello) Clone() Game {
	c := *o
	c.b = append([]int8(nil), o.b...)
	return &c
}
func (o *Othello) ToMove() int { return o.turn }

// flipsDir counts discs flipped in direction d when player p plays (r,c).
func (o *Othello) flipsDir(r, c int, d [2]int, p int8) int {
	n := 0
	r += d[0]
	c += d[1]
	for r >= 0 && r < o.n && c >= 0 && c < o.n {
		v := o.b[r*o.n+c]
		if v < 0 {
			return 0
		}
		if v == p {
			return n
		}
		n++
		r += d[0]
		c += d[1]
	}
	return 0
}

func (o *Othello) legalFor(p int8) []int {
	var out []int
	for r := 0; r < o.n; r++ {
		for c := 0; c < o.n; c++ {
			if o.b[r*o.n+c] >= 0 {
				continue
			}
			for _, d := range dirs8 {
				if o.flipsDir(r, c, d, p) > 0 {
					out = append(out, r*o.n+c)
					break
				}
			}
		}
	}
	return out
}

func (o *Othello) Moves() []int {
	if o.over {
		return nil
	}
	m := o.legalFor(int8(o.turn))
	if len(m) == 0 {
		return []int{o.n * o.n} // pass (game-over case handled in Play)
	}
	return m
}

func (o *Othello) Play(m int) {
	p := int8(o.turn)
	o.last = m
	if m == o.n*o.n {
		o.passes++
		o.turn ^= 1
		if o.passes >= 2 || len(o.legalFor(int8(o.turn))) == 0 {
			// opponent also has no move: game over
			o.finish()
		}
		return
	}
	o.passes = 0
	r, c := m/o.n, m%o.n
	o.b[m] = p
	for _, d := range dirs8 {
		if k := o.flipsDir(r, c, d, p); k > 0 {
			rr, cc := r, c
			for i := 0; i < k; i++ {
				rr += d[0]
				cc += d[1]
				o.b[rr*o.n+cc] = p
			}
		}
	}
	o.turn ^= 1
	// If the next player must pass, the pass is an explicit move unless nobody can move.
	if len(o.legalFor(int8(o.turn))) == 0 && len(o.legalFor(p)) == 0 {
		o.finish()
	}
}

func (o *Othello) finish() {
	o.over = true
	cnt := [2]int{}
	for _, v := range o.b {
		if v >= 0 {
			cnt[v]++
		}
	}
	switch {
	case cnt[0] > cnt[1]:
		o.winner = 0
	case cnt[1] > cnt[0]:
		o.winner = 1
	default:
		o.winner = -1
	}
}

func (o *Othello) Result() (bool, int) { return o.over, o.winner }

// SmartMove: prefer corners, avoid X-squares / C-squares when alternatives exist.
func (o *Othello) SmartMove(r *rand.Rand) int {
	moves := o.legalFor(int8(o.turn))
	if len(moves) == 0 {
		return o.n * o.n
	}
	n := o.n
	isCorner := func(m int) bool { rr, cc := m/n, m%n; return (rr == 0 || rr == n-1) && (cc == 0 || cc == n-1) }
	isBad := func(m int) bool {
		rr, cc := m/n, m%n
		nearR := rr == 1 || rr == n-2
		nearC := cc == 1 || cc == n-2
		edgeR := rr == 0 || rr == n-1
		edgeC := cc == 0 || cc == n-1
		return (nearR && nearC) || (nearR && edgeC) || (edgeR && nearC)
	}
	var corners, good []int
	for _, m := range moves {
		if isCorner(m) {
			corners = append(corners, m)
		} else if !isBad(m) {
			good = append(good, m)
		}
	}
	if len(corners) > 0 {
		return corners[r.IntN(len(corners))]
	}
	if len(good) > 0 {
		return good[r.IntN(len(good))]
	}
	return moves[r.IntN(len(moves))]
}

// Heuristic: disc differential weighted by game phase + mobility + corners.
func (o *Othello) Heuristic() float64 {
	me, them := int8(o.turn), int8(o.turn^1)
	n := o.n
	var dm, dt, cm, ct int
	for i, v := range o.b {
		rr, cc := i/n, i%n
		corner := (rr == 0 || rr == n-1) && (cc == 0 || cc == n-1)
		if v == me {
			dm++
			if corner {
				cm++
			}
		} else if v == them {
			dt++
			if corner {
				ct++
			}
		}
	}
	mobMe := len(o.legalFor(me))
	mobThem := len(o.legalFor(them))
	s := 0.0
	if dm+dt > 0 {
		s += 0.3 * float64(dm-dt) / float64(dm+dt)
	}
	if mobMe+mobThem > 0 {
		s += 0.4 * float64(mobMe-mobThem) / float64(mobMe+mobThem)
	}
	s += 0.3 * float64(cm-ct) / 4
	if s > 0.9 {
		s = 0.9
	} else if s < -0.9 {
		s = -0.9
	}
	return s
}

func (o *Othello) Dims() (int, int) { return o.n, o.n }
func (o *Othello) Cells() []int8    { return append([]int8(nil), o.b...) }
func (o *Othello) Kind() string     { return "place" }
func (o *Othello) MoveLabel(m int) string {
	if m == o.n*o.n {
		return "pass"
	}
	return fmt.Sprintf("%c%d", 'a'+m%o.n, m/o.n+1)
}
func (o *Othello) LastMove() int { return o.last }
