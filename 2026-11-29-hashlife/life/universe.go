package life

import (
	"errors"
	"fmt"
	"sort"
)

// ErrTooLarge is returned when the pattern would outgrow MaxLevel.
var ErrTooLarge = errors.New("universe too large (pattern would exceed 2^62 cells across)")

// Point is a cell coordinate; the origin is the centre of the root square,
// x grows right and y grows down.
type Point struct{ X, Y int64 }

// Universe owns the canonical node table, the rule, and the current root.
type Universe struct {
	rule    Rule
	table   map[key]*Node
	leaf    [2]*Node
	empties []*Node
	root    *Node
	Gen     uint64
	hits    uint64
	limit   int  // max interned nodes during a step
	guard   bool // enforce limit (only while stepping)
}

// DefaultNodeLimit caps the canonical node table (~1 GB at the limit).
const DefaultNodeLimit = 4_000_000

// ErrMemory is returned when a step would need more than the node limit.
var ErrMemory = errors.New("step needs more memory than the node limit allows; try a smaller jump")

type errMemory struct{}

// SetNodeLimit changes the maximum number of canonical nodes a single step may create.
func (u *Universe) SetNodeLimit(n int) { u.limit = n }

// New returns an empty universe running the given rule.
func New(rule Rule) (*Universe, error) {
	if rule.Birth[0] {
		return nil, fmt.Errorf("B0 rules are not supported")
	}
	u := &Universe{rule: rule, table: make(map[key]*Node), limit: DefaultNodeLimit}
	u.leaf[0] = &Node{level: 0}
	u.leaf[1] = &Node{level: 0, pop: 1}
	u.empties = []*Node{u.leaf[0]}
	u.root = u.empty(4)
	return u, nil
}

// Rule returns the universe's rule.
func (u *Universe) Rule() Rule { return u.rule }

// Root exposes the current root node (read-only).
func (u *Universe) Root() *Node { return u.root }

// Population is the number of live cells.
func (u *Universe) Population() uint64 { return u.root.pop }

// NodeCount is the number of canonical nodes currently interned.
func (u *Universe) NodeCount() int { return len(u.table) }

// expand wraps the root in a square twice as large, keeping the origin fixed.
func (u *Universe) expand() error {
	if u.root.level >= MaxLevel {
		return ErrTooLarge
	}
	r := u.root
	e := u.empty(r.level - 1)
	u.root = u.join(u.join(e, e, e, r.nw), u.join(e, e, r.ne, e), u.join(e, r.sw, e, e), u.join(r.se, e, e, e))
	return nil
}

func (u *Universe) half() int64 { return int64(1) << uint(u.root.level-1) }

// Set makes a single cell alive or dead, growing the universe if needed.
func (u *Universe) Set(x, y int64, alive bool) error {
	for {
		h := u.half()
		if x >= -h && x < h && y >= -h && y < h {
			break
		}
		if err := u.expand(); err != nil {
			return err
		}
	}
	h := u.half()
	u.root = u.setRec(u.root, x+h, y+h, alive)
	return nil
}

func (u *Universe) setRec(n *Node, x, y int64, alive bool) *Node {
	if n.level == 0 {
		return u.leaf[b2i(alive)]
	}
	h := int64(1) << uint(n.level-1)
	nw, ne, sw, se := n.nw, n.ne, n.sw, n.se
	switch {
	case x < h && y < h:
		nw = u.setRec(nw, x, y, alive)
	case x >= h && y < h:
		ne = u.setRec(ne, x-h, y, alive)
	case x < h:
		sw = u.setRec(sw, x, y-h, alive)
	default:
		se = u.setRec(se, x-h, y-h, alive)
	}
	return u.join(nw, ne, sw, se)
}

// Get reports whether the cell is alive. Cells outside the root are dead.
func (u *Universe) Get(x, y int64) bool {
	h := u.half()
	if x < -h || x >= h || y < -h || y >= h {
		return false
	}
	n := u.root
	x, y = x+h, y+h
	for n.level > 0 {
		hh := int64(1) << uint(n.level-1)
		switch {
		case x < hh && y < hh:
			n = n.nw
		case x >= hh && y < hh:
			n, x = n.ne, x-hh
		case x < hh:
			n, y = n.sw, y-hh
		default:
			n, x, y = n.se, x-hh, y-hh
		}
	}
	return n.pop == 1
}

// inCentreHalf reports whether every live cell lies in the central half of the root.
func (u *Universe) inCentreHalf() bool {
	r := u.root
	return r.nw.se.pop+r.ne.sw.pop+r.sw.ne.pop+r.se.nw.pop == r.pop
}

// shrink drops empty margins while keeping the origin fixed.
func (u *Universe) shrink() {
	for u.root.level > 4 && u.inCentreHalf() {
		u.root = u.centre(u.root)
	}
}

// stepPow advances exactly 2^k generations. On ErrMemory the universe is left
// exactly as it was (apart from harmless empty margin).
func (u *Universe) stepPow(k int) (err error) {
	if k < 0 || k > MaxLevel-3 {
		return ErrTooLarge
	}
	if len(u.table) > u.limit/4 {
		u.GC()
	}
	u.guard = true
	defer func() {
		u.guard = false
		if r := recover(); r != nil {
			if _, ok := r.(errMemory); !ok {
				panic(r)
			}
			u.GC()
			err = ErrMemory
		}
	}()
	for u.root.level < k+3 || !u.inCentreHalf() {
		if err := u.expand(); err != nil {
			return err
		}
	}
	// One more doubling puts the pattern in the central quarter so that light
	// travelling 2^k cells cannot leave the result square.
	if err := u.expand(); err != nil {
		return err
	}
	u.root = u.result(u.root, k)
	u.Gen += uint64(1) << uint(k)
	u.shrink()
	return nil
}

// Advance steps exactly n generations by decomposing n into powers of two,
// so a jump of one billion generations costs ~30 memoized hyper-steps.
func (u *Universe) Advance(n uint64) error {
	if n >= uint64(1)<<(MaxLevel-3) {
		return fmt.Errorf("generation count %d is beyond the supported maximum of 2^%d", n, MaxLevel-4)
	}
	for k := 0; n>>uint(k) != 0; k++ {
		if n>>uint(k)&1 == 1 {
			if err := u.stepPow(k); err != nil {
				return err
			}
		}
	}
	return nil
}

// Step advances 2^k generations (the native Hashlife step size).
func (u *Universe) Step(k int) error { return u.stepPow(k) }

// nodeBox is a bounding box relative to a node's top-left corner.
type nodeBox struct {
	x0, y0, x1, y1 int64
	ok             bool
}

// BBox returns the bounding box (inclusive) of live cells; ok=false if empty.
// Boxes are memoized per canonical node, so even a pattern with 10^11 cells
// is measured in time proportional to its number of distinct sub-squares.
func (u *Universe) BBox() (minX, minY, maxX, maxY int64, ok bool) {
	if u.root.pop == 0 {
		return 0, 0, 0, 0, false
	}
	memo := map[*Node]nodeBox{}
	var rec func(n *Node) nodeBox
	rec = func(n *Node) nodeBox {
		if n.pop == 0 {
			return nodeBox{}
		}
		if n.level == 0 {
			return nodeBox{0, 0, 0, 0, true}
		}
		if b, hit := memo[n]; hit {
			return b
		}
		s := int64(1) << uint(n.level-1)
		var res nodeBox
		for i, c := range [4]*Node{n.nw, n.ne, n.sw, n.se} {
			cb := rec(c)
			if !cb.ok {
				continue
			}
			ox, oy := int64(i&1)*s, int64(i>>1)*s
			cb.x0, cb.x1, cb.y0, cb.y1 = cb.x0+ox, cb.x1+ox, cb.y0+oy, cb.y1+oy
			if !res.ok {
				res = cb
			} else {
				res.x0, res.y0 = min(res.x0, cb.x0), min(res.y0, cb.y0)
				res.x1, res.y1 = max(res.x1, cb.x1), max(res.y1, cb.y1)
			}
		}
		memo[n] = res
		return res
	}
	b := rec(u.root)
	h := u.half()
	return b.x0 - h, b.y0 - h, b.x1 - h, b.y1 - h, true
}

// Cells lists live cells sorted by (y, x). It fails if there are more than
// limit of them (limit<=0 means 10 million).
func (u *Universe) Cells(limit int) ([]Point, error) {
	if limit <= 0 {
		limit = 10_000_000
	}
	if u.root.pop > uint64(limit) {
		return nil, fmt.Errorf("pattern has %d live cells, more than the limit of %d", u.root.pop, limit)
	}
	h := u.half()
	out := make([]Point, 0, u.root.pop)
	var rec func(n *Node, x0, y0 int64)
	rec = func(n *Node, x0, y0 int64) {
		if n.pop == 0 {
			return
		}
		if n.level == 0 {
			out = append(out, Point{x0, y0})
			return
		}
		s := int64(1) << uint(n.level-1)
		rec(n.nw, x0, y0)
		rec(n.ne, x0+s, y0)
		rec(n.sw, x0, y0+s)
		rec(n.se, x0+s, y0+s)
	}
	rec(u.root, -h, -h)
	sort.Slice(out, func(i, j int) bool {
		if out[i].Y != out[j].Y {
			return out[i].Y < out[j].Y
		}
		return out[i].X < out[j].X
	})
	return out, nil
}

// Place sets all given cells alive, offset by (dx,dy).
func (u *Universe) Place(cells []Point, dx, dy int64) error {
	for _, c := range cells {
		if err := u.Set(c.X+dx, c.Y+dy, true); err != nil {
			return err
		}
	}
	return nil
}

// Stats summarises the engine's memoization state.
type Stats struct {
	Gen        uint64
	Population uint64
	Level      int
	Nodes      int
	Memoized   int
	JoinHits   uint64
}

// Stats returns engine statistics.
func (u *Universe) Stats() Stats {
	memo := 0
	for _, n := range u.table {
		for _, r := range n.res {
			if r != nil {
				memo++
			}
		}
	}
	return Stats{u.Gen, u.root.pop, u.root.level, len(u.table), memo, u.hits}
}

// Sample counts live cells in a cols x rows grid of blocks, each 2^z cells
// square, whose top-left block starts at (x0,y0) (rounded down to a block
// boundary). It is the basis for zoomed-out rendering of huge patterns.
func (u *Universe) Sample(x0, y0 int64, cols, rows, z int) ([]uint64, error) {
	if z < 0 || z > MaxLevel-2 {
		return nil, fmt.Errorf("zoom %d out of range", z)
	}
	if cols <= 0 || rows <= 0 || cols*rows > 4_000_000 {
		return nil, fmt.Errorf("bad sample size %dx%d", cols, rows)
	}
	for u.root.level < z+2 {
		if err := u.expand(); err != nil {
			return nil, err
		}
	}
	bs := int64(1) << uint(z)
	x0 = floorDiv(x0, bs) * bs
	y0 = floorDiv(y0, bs) * bs
	out := make([]uint64, cols*rows)
	h := u.half()
	vx1, vy1 := x0+int64(cols)*bs, y0+int64(rows)*bs
	var rec func(n *Node, nx, ny int64)
	rec = func(n *Node, nx, ny int64) {
		if n.pop == 0 {
			return
		}
		size := int64(1) << uint(n.level)
		if nx >= vx1 || ny >= vy1 || nx+size <= x0 || ny+size <= y0 {
			return
		}
		if n.level == z {
			out[int((ny-y0)/bs)*cols+int((nx-x0)/bs)] = n.pop
			return
		}
		s := size / 2
		rec(n.nw, nx, ny)
		rec(n.ne, nx+s, ny)
		rec(n.sw, nx, ny+s)
		rec(n.se, nx+s, ny+s)
	}
	rec(u.root, -h, -h)
	return out, nil
}

func floorDiv(a, b int64) int64 {
	q := a / b
	if (a%b != 0) && ((a < 0) != (b < 0)) {
		q--
	}
	return q
}

// GC discards every canonical node (and memoized result) not needed to
// represent the current root, returning the number of nodes freed. The
// pattern is unchanged; only the speed-up cache is lost.
func (u *Universe) GC() int {
	before := len(u.table)
	keep := make(map[key]*Node, 1024)
	seen := map[*Node]bool{}
	var mark func(n *Node)
	mark = func(n *Node) {
		if n.level == 0 || seen[n] {
			return
		}
		seen[n] = true
		keep[key{n.nw, n.ne, n.sw, n.se}] = n
		for _, c := range [4]*Node{n.nw, n.ne, n.sw, n.se} {
			mark(c)
		}
	}
	mark(u.root)
	for _, e := range u.empties {
		mark(e)
	}
	for _, n := range keep {
		for i := range n.res {
			n.res[i] = nil
		}
	}
	u.table = keep
	return before - len(keep)
}
