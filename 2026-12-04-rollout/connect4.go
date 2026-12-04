package main

import (
	"fmt"
	"math/rand/v2"
)

const (
	c4W = 7
	c4H = 6
)

type Connect4 struct {
	b      [c4W * c4H]int8 // row-major, row 0 = top
	h      [c4W]int8       // pieces per column
	turn   int
	n      int
	last   int // last column
	winner int
}

func NewConnect4() *Connect4 {
	c := &Connect4{last: -1, winner: -2}
	for i := range c.b {
		c.b[i] = -1
	}
	return c
}

var c4Order = [c4W]int{3, 2, 4, 1, 5, 0, 6} // centre-out: better for alpha-beta

func (c *Connect4) Name() string { return "connect4" }
func (c *Connect4) Clone() Game  { d := *c; return &d }
func (c *Connect4) ToMove() int  { return c.turn }
func (c *Connect4) Moves() []int {
	if c.winner != -2 {
		return nil
	}
	m := make([]int, 0, c4W)
	for _, col := range c4Order {
		if c.h[col] < c4H {
			m = append(m, col)
		}
	}
	return m
}

// run counts consecutive pieces of player p from (r,c) stepping (dr,dc), excluding (r,c).
func (c *Connect4) run(r, col, dr, dc int, p int8) int {
	n := 0
	for {
		r += dr
		col += dc
		if r < 0 || r >= c4H || col < 0 || col >= c4W || c.b[r*c4W+col] != p {
			return n
		}
		n++
	}
}

func (c *Connect4) makesFour(r, col int, p int8) bool {
	for _, d := range [4][2]int{{0, 1}, {1, 0}, {1, 1}, {1, -1}} {
		if 1+c.run(r, col, d[0], d[1], p)+c.run(r, col, -d[0], -d[1], p) >= 4 {
			return true
		}
	}
	return false
}

func (c *Connect4) Play(col int) {
	r := c4H - 1 - int(c.h[col])
	c.b[r*c4W+col] = int8(c.turn)
	c.h[col]++
	c.n++
	c.last = col
	if c.makesFour(r, col, int8(c.turn)) {
		c.winner = c.turn
	} else if c.n == c4W*c4H {
		c.winner = -1
	}
	c.turn ^= 1
}
func (c *Connect4) Result() (bool, int) {
	if c.winner == -2 {
		return false, -1
	}
	return true, c.winner
}

// wouldWin reports whether player p dropping in col makes four.
func (c *Connect4) wouldWin(col int, p int8) bool {
	if c.h[col] >= c4H {
		return false
	}
	return c.makesFour(c4H-1-int(c.h[col]), col, p)
}

// SmartMove: win now, else block opponent's win, else random.
func (c *Connect4) SmartMove(r *rand.Rand) int {
	var legal [c4W]int
	n := 0
	for col := 0; col < c4W; col++ {
		if c.h[col] < c4H {
			legal[n] = col
			n++
		}
	}
	me := int8(c.turn)
	for i := 0; i < n; i++ {
		if c.wouldWin(legal[i], me) {
			return legal[i]
		}
	}
	for i := 0; i < n; i++ {
		if c.wouldWin(legal[i], me^1) {
			return legal[i]
		}
	}
	return legal[r.IntN(n)]
}

// Heuristic: count open windows of 4 for each side (weighted), squashed to (-1,1).
func (c *Connect4) Heuristic() float64 {
	score := 0
	me := int8(c.turn)
	eval := func(r, col, dr, dc int) {
		mine, theirs := 0, 0
		for i := 0; i < 4; i++ {
			v := c.b[(r+dr*i)*c4W+col+dc*i]
			if v == me {
				mine++
			} else if v >= 0 {
				theirs++
			}
		}
		if theirs == 0 {
			score += [5]int{0, 1, 4, 16, 0}[mine]
		}
		if mine == 0 {
			score -= [5]int{0, 1, 4, 16, 0}[theirs]
		}
	}
	for r := 0; r < c4H; r++ {
		for col := 0; col < c4W; col++ {
			if col+3 < c4W {
				eval(r, col, 0, 1)
			}
			if r+3 < c4H {
				eval(r, col, 1, 0)
			}
			if r+3 < c4H && col+3 < c4W {
				eval(r, col, 1, 1)
			}
			if r+3 < c4H && col-3 >= 0 {
				eval(r, col, 1, -1)
			}
		}
	}
	// centre column bonus
	for r := 0; r < c4H; r++ {
		if v := c.b[r*c4W+3]; v == me {
			score += 3
		} else if v >= 0 {
			score -= 3
		}
	}
	x := float64(score) / 60
	if x > 0.9 {
		x = 0.9
	} else if x < -0.9 {
		x = -0.9
	}
	return x
}

func (c *Connect4) Dims() (int, int)       { return c4W, c4H }
func (c *Connect4) Cells() []int8          { return append([]int8(nil), c.b[:]...) }
func (c *Connect4) Kind() string           { return "drop" }
func (c *Connect4) MoveLabel(m int) string { return fmt.Sprintf("col %d", m+1) }
func (c *Connect4) LastMove() int          { return c.last }
