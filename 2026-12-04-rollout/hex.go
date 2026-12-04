package main

import "fmt"

// Hex on an NxN rhombus. Player 0 connects top (row 0) to bottom (row N-1);
// player 1 connects left (col 0) to right (col N-1). Cell (r,c) neighbours are
// (r,c±1), (r±1,c), (r-1,c+1), (r+1,c-1). A win is detected incrementally with
// union-find over the cells plus four virtual edge nodes.
type Hex struct {
	n      int
	b      []int8
	parent []int32
	turn   int
	cnt    int
	last   int
	winner int
}

func NewHex(n int) *Hex {
	h := &Hex{n: n, b: make([]int8, n*n), parent: make([]int32, n*n+4), last: -1, winner: -2}
	for i := range h.b {
		h.b[i] = -1
	}
	for i := range h.parent {
		h.parent[i] = int32(i)
	}
	return h
}

// virtual nodes: top, bottom, left, right
func (h *Hex) vTop() int32    { return int32(h.n * h.n) }
func (h *Hex) vBottom() int32 { return int32(h.n*h.n + 1) }
func (h *Hex) vLeft() int32   { return int32(h.n*h.n + 2) }
func (h *Hex) vRight() int32  { return int32(h.n*h.n + 3) }

func (h *Hex) find(x int32) int32 {
	for h.parent[x] != x {
		h.parent[x] = h.parent[h.parent[x]]
		x = h.parent[x]
	}
	return x
}
func (h *Hex) union(a, b int32) { h.parent[h.find(a)] = h.find(b) }

func (h *Hex) Name() string { return fmt.Sprintf("hex%d", h.n) }
func (h *Hex) Clone() Game {
	c := *h
	c.b = append([]int8(nil), h.b...)
	c.parent = append([]int32(nil), h.parent...)
	return &c
}
func (h *Hex) ToMove() int { return h.turn }
func (h *Hex) Moves() []int {
	if h.winner != -2 {
		return nil
	}
	m := make([]int, 0, h.n*h.n-h.cnt)
	for i, v := range h.b {
		if v < 0 {
			m = append(m, i)
		}
	}
	return m
}

var hexNb = [6][2]int{{0, -1}, {0, 1}, {-1, 0}, {1, 0}, {-1, 1}, {1, -1}}

func (h *Hex) Play(m int) {
	p := int8(h.turn)
	h.b[m] = p
	h.cnt++
	h.last = m
	r, c := m/h.n, m%h.n
	for _, d := range hexNb {
		rr, cc := r+d[0], c+d[1]
		if rr >= 0 && rr < h.n && cc >= 0 && cc < h.n && h.b[rr*h.n+cc] == p {
			h.union(int32(m), int32(rr*h.n+cc))
		}
	}
	if p == 0 {
		if r == 0 {
			h.union(int32(m), h.vTop())
		}
		if r == h.n-1 {
			h.union(int32(m), h.vBottom())
		}
		if h.find(h.vTop()) == h.find(h.vBottom()) {
			h.winner = 0
		}
	} else {
		if c == 0 {
			h.union(int32(m), h.vLeft())
		}
		if c == h.n-1 {
			h.union(int32(m), h.vRight())
		}
		if h.find(h.vLeft()) == h.find(h.vRight()) {
			h.winner = 1
		}
	}
	h.turn ^= 1
}
func (h *Hex) Result() (bool, int) {
	if h.winner == -2 {
		return false, -1
	}
	return true, h.winner
}
func (h *Hex) Dims() (int, int)       { return h.n, h.n }
func (h *Hex) Cells() []int8          { return append([]int8(nil), h.b...) }
func (h *Hex) Kind() string           { return "hex" }
func (h *Hex) MoveLabel(m int) string { return fmt.Sprintf("%c%d", 'a'+m%h.n, m/h.n+1) }
func (h *Hex) LastMove() int          { return h.last }
