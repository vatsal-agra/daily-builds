// Package life implements Gosper's Hashlife algorithm for Life-like cellular
// automata. The universe is a hash-consed quadtree: every distinct sub-square
// exists exactly once, and the future of each square is memoized.
package life

import "math"

// MaxLevel bounds the universe to 2^MaxLevel cells on a side so coordinates
// fit comfortably in int64.
const MaxLevel = 62

// Node is an immutable, canonical square of 2^level x 2^level cells.
type Node struct {
	level          int
	nw, ne, sw, se *Node
	pop            uint64  // live cells (saturating)
	res            []*Node // res[k] = centre half after 2^k generations
}

// Level returns log2 of the node's side length.
func (n *Node) Level() int { return n.level }

// Pop returns the number of live cells (saturates at MaxUint64).
func (n *Node) Pop() uint64 { return n.pop }

type key struct{ nw, ne, sw, se *Node }

func satAdd(vs ...uint64) uint64 {
	var s uint64
	for _, v := range vs {
		if s+v < s {
			return math.MaxUint64
		}
		s += v
	}
	return s
}

// join returns the canonical node with the given four children.
func (u *Universe) join(nw, ne, sw, se *Node) *Node {
	k := key{nw, ne, sw, se}
	if n, ok := u.table[k]; ok {
		u.hits++
		return n
	}
	if u.guard && len(u.table) >= u.limit {
		panic(errMemory{})
	}
	n := &Node{level: nw.level + 1, nw: nw, ne: ne, sw: sw, se: se,
		pop: satAdd(nw.pop, ne.pop, sw.pop, se.pop)}
	if n.level >= 2 {
		n.res = make([]*Node, n.level-1)
	}
	u.table[k] = n
	return n
}

// empty returns the canonical all-dead node of the given level.
func (u *Universe) empty(level int) *Node {
	for len(u.empties) <= level {
		e := u.empties[len(u.empties)-1]
		u.empties = append(u.empties, u.join(e, e, e, e))
	}
	return u.empties[level]
}

// centre returns the level-1 node formed by the central half of n (level>=2).
func (u *Universe) centre(n *Node) *Node {
	return u.join(n.nw.se, n.ne.sw, n.sw.ne, n.se.nw)
}
