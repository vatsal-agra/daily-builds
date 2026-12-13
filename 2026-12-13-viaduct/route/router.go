package route

import (
	"container/heap"
	"fmt"
	"math"
	"sort"
	"time"

	"viaduct/board"
)

// Options tune the router.
type Options struct {
	MaxIters   int     // PathFinder iterations before legalisation
	ViaCost    float64 // cost of one via, in grid steps
	BendCost   float64 // cost of a 90-degree bend
	NonPref    float64 // step cost against a layer's preferred direction
	PresFac    float64 // initial present-congestion factor
	PresGrowth float64 // multiplier per iteration
	HistFac    float64 // history increment per overused node per iteration
	Negotiate  bool    // false: classic sequential router with hard blocking
	Refine     bool    // retry on a half-pitch grid if nets fail (only when the board sets no grid rule)
	TimeLimit  time.Duration
	Progress   func(IterStat)
}

// DefaultOptions are tuned on the bundled examples and the benchmark.
func DefaultOptions() Options {
	return Options{MaxIters: 50, ViaCost: 6, BendCost: 0.4, NonPref: 2.5,
		PresFac: 0.6, PresGrowth: 1.5, HistFac: 0.6, Negotiate: true, Refine: true, TimeLimit: 60 * time.Second}
}

// IterStat records one PathFinder iteration.
type IterStat struct {
	Iter      int     `json:"iter"`
	Rerouted  int     `json:"rerouted"`
	Conflicts int     `json:"conflicts"` // nets involved in a conflict
	Overused  int     `json:"overused"`  // nodes shared by more than one net
	PresFac   float64 `json:"presFac"`
	Pitch     float64 `json:"pitch"`
	Millis    float64 `json:"millis"`
}

// Result is the outcome of routing a board.
type Result struct {
	Board      *board.Board   // copy of the input with tracks and vias
	Grid       *Grid          `json:"-"`
	Routed     []int          // net indices fully routed
	Failed     []int          // net indices left unrouted
	Reasons    map[int]string // why each failed net failed
	Iters      []IterStat
	Converged  bool // negotiation reached zero conflicts on its own
	Legalized  int  // nets ripped up by the legalisation pass
	Expansions int64
	Elapsed    time.Duration
	Refined    string // non-empty: why and how the grid was refined
	Stalled    bool   // negotiation stopped early: no progress for stallIters iterations
}

const (
	stallIters = 40   // iterations without a new best overuse before giving up (plateaus of ~30 iterations do precede convergence)
	maxPres    = 1000 // cap on the present-congestion factor (keeps float32 costs exact enough)
)

type netRoute struct {
	paths [][]int32 // each path is a node list (l*N + c)
	nodes []int32   // distinct track nodes
	vias  []int32   // distinct via cells
}

type router struct {
	b    *board.Board
	g    *Grid
	opt  Options
	pres float64

	tt, tvT []cover // per layer
	vt, vv  cover   // 2-D
	hist    [][]float32
	histV   []float32

	routes  map[int]*netRoute
	hard    bool
	dead    map[int]string
	expands int64

	// A* scratch
	gcost  []float32
	parent []int32
	stamp  []uint32
	closed []uint32
	gen    uint32
	tgt    []int32
	tgtGen []uint32
}

func newRouter(b *board.Board, g *Grid, opt Options) *router {
	r := &router{b: b, g: g, opt: opt, routes: map[int]*netRoute{}, dead: map[int]string{}}
	r.tt = make([]cover, g.L)
	r.tvT = make([]cover, g.L)
	r.hist = make([][]float32, g.L)
	for l := 0; l < g.L; l++ {
		r.tt[l] = newCover(g.N)
		r.tvT[l] = newCover(g.N)
		r.hist[l] = make([]float32, g.N)
	}
	r.vt = newCover(g.N)
	r.vv = newCover(g.N)
	r.histV = make([]float32, g.N)
	S := g.N * g.L * 5
	r.gcost = make([]float32, S)
	r.parent = make([]int32, S)
	r.stamp = make([]uint32, S)
	r.closed = make([]uint32, S)
	r.tgt = make([]int32, g.N*g.L)
	r.tgtGen = make([]uint32, g.N*g.L)
	return r
}

func (r *router) forOffsets(c int, offs []off, f func(int)) {
	x, y := c%r.g.W, c/r.g.W
	for _, o := range offs {
		nx, ny := x+o.dx, y+o.dy
		if nx >= 0 && ny >= 0 && nx < r.g.W && ny < r.g.H {
			f(ny*r.g.W + nx)
		}
	}
}

func (r *router) apply(net int, nr *netRoute, add bool) {
	id := int32(net)
	op := func(cv cover, i int) {
		if add {
			cv.add(i, id)
		} else {
			cv.remove(i, id)
		}
	}
	for _, n := range nr.nodes {
		l, c := int(n)/r.g.N, int(n)%r.g.N
		r.forOffsets(c, r.g.ttOff, func(d int) { op(r.tt[l], d) })
		r.forOffsets(c, r.g.tvOff, func(d int) { op(r.tvT[l], d) })
	}
	for _, c := range nr.vias {
		r.forOffsets(int(c), r.g.tvOff, func(d int) { op(r.vt, d) })
		r.forOffsets(int(c), r.g.vvOff, func(d int) { op(r.vv, d) })
	}
}

func (r *router) trackOther(l, c int, net int32) int { return others(net, r.tt[l][c], r.vt[c]) }

func (r *router) viaOther(c int, net int32) int {
	switch r.g.L {
	case 1:
		return others(net, r.vv[c], r.tvT[0][c])
	case 2:
		return others(net, r.vv[c], r.tvT[0][c], r.tvT[1][c])
	}
	lists := [][]nc{r.vv[c]}
	for l := 0; l < r.g.L; l++ {
		lists = append(lists, r.tvT[l][c])
	}
	return others(net, lists...)
}

// ---- A* ----

type item struct {
	f float32
	s int32
}
type pq []item

func (q pq) Len() int           { return len(q) }
func (q pq) Less(i, j int) bool { return q[i].f < q[j].f }
func (q pq) Swap(i, j int)      { q[i], q[j] = q[j], q[i] }
func (q *pq) Push(x any)        { *q = append(*q, x.(item)) }
func (q *pq) Pop() any          { o := *q; it := o[len(o)-1]; *q = o[:len(o)-1]; return it }

type pinBox struct {
	x0, x1, y0, y1 int
	layers         uint32
}

// prefHorizontal: even layers prefer horizontal runs, odd layers vertical.
func (r *router) stepCost(l, dir int) float64 {
	if r.g.L == 1 {
		return 1
	}
	horiz := dir == 1 || dir == 2
	if (l%2 == 0) == horiz {
		return 1
	}
	return r.opt.NonPref
}

var dx = [5]int{0, 1, -1, 0, 0}
var dy = [5]int{0, 0, 0, 1, -1}

// search finds the cheapest path from any source node to any target node.
// It returns the node path (source first) and the pin index reached.
func (r *router) search(net int, sources []int32, own map[int32]bool, boxes []pinBox, ownVias []int32) ([]int32, int32, bool) {
	g := r.g
	r.gen++
	gen := r.gen
	id := int32(net)
	q := &pq{}
	h := func(node int) float32 {
		l, c := node/g.N, node%g.N
		x, y := c%g.W, c/g.W
		best := math.MaxFloat64
		for _, b := range boxes {
			if b.x0 > b.x1 {
				continue // pin already connected
			}
			d := 0
			if x < b.x0 {
				d += b.x0 - x
			} else if x > b.x1 {
				d += x - b.x1
			}
			if y < b.y0 {
				d += b.y0 - y
			} else if y > b.y1 {
				d += y - b.y1
			}
			v := float64(d)
			if b.layers&(1<<uint(l)) == 0 {
				v += r.opt.ViaCost
			}
			if v < best {
				best = v
			}
		}
		return float32(best)
	}
	for _, s := range sources {
		st := int(s)*5 + 0
		l, c := int(s)/g.N, int(s)%g.N
		// A source that is not yet this net's copper (a pad terminal) still
		// occupies its cell: it must be conflict-free when blocking hard, and
		// it pays congestion like any other node when negotiating.
		var g0 float32
		if !own[s] {
			occ := r.trackOther(l, c, id)
			if occ > 0 && r.hard {
				continue
			}
			g0 = float32(float64(r.hist[l][c])*(1+r.pres*float64(occ)) + r.pres*float64(occ))
		}
		if r.stamp[st] == gen && r.gcost[st] <= g0 {
			continue
		}
		r.gcost[st] = g0
		r.parent[st] = -1
		r.stamp[st] = gen
		heap.Push(q, item{g0 + h(int(s)), int32(st)})
	}
	maxExp := int64(g.N*g.L*5) * 2
	var exp int64
	for q.Len() > 0 {
		it := heap.Pop(q).(item)
		s := int(it.s)
		if r.closed[s] == gen {
			continue
		}
		r.closed[s] = gen
		exp++
		if exp > maxExp {
			break
		}
		node, dir := s/5, s%5
		if r.tgtGen[node] == gen && r.tgt[node] >= 0 {
			r.expands += exp
			var path []int32
			for x := s; x >= 0; x = int(r.parent[x]) {
				n := int32(x / 5)
				if len(path) == 0 || path[len(path)-1] != n {
					path = append(path, n)
				}
			}
			for i, j := 0, len(path)-1; i < j; i, j = i+1, j-1 {
				path[i], path[j] = path[j], path[i]
			}
			return path, r.tgt[node], true
		}
		l, c := node/g.N, node%g.N
		x, y := c%g.W, c/g.W
		base := r.gcost[s]
		relax := func(ns int, cost float64) {
			nc := base + float32(cost)
			if r.stamp[ns] != gen || nc < r.gcost[ns] {
				r.stamp[ns] = gen
				r.gcost[ns] = nc
				r.parent[ns] = int32(s)
				heap.Push(q, item{nc + h(ns/5), int32(ns)})
			}
		}
		// planar moves
		for d := 1; d <= 4; d++ {
			nx, ny := x+dx[d], y+dy[d]
			if nx < 0 || ny < 0 || nx >= g.W || ny >= g.H {
				continue
			}
			var e int32
			switch d {
			case 1:
				e = g.HEdge[l][c]
			case 2:
				e = g.HEdge[l][c-1]
			case 3:
				e = g.VEdge[l][c]
			case 4:
				e = g.VEdge[l][c-g.W]
			}
			nc := ny*g.W + nx
			if (e != Free && e != id) || (g.CellOwner[l][nc] != Free && g.CellOwner[l][nc] != id) {
				continue
			}
			occ := r.trackOther(l, nc, id)
			if occ > 0 && r.hard {
				continue
			}
			cost := (r.stepCost(l, d) + float64(r.hist[l][nc])) * (1 + r.pres*float64(occ))
			if dir != 0 && dir != d {
				cost += r.opt.BendCost
			}
			relax((l*g.N+nc)*5+d, cost)
		}
		// via moves (through vias: any layer to any layer)
		if g.L > 1 && (g.ViaOwner[c] == Free || g.ViaOwner[c] == id) {
			occ := r.viaOther(c, id)
			if occ > 0 && r.hard {
				goto done
			}
			if r.nearOwnVia(c, ownVias) || r.nearPathVia(s) {
				goto done
			}
			cost := (r.opt.ViaCost + float64(r.histV[c])) * (1 + r.pres*float64(occ))
			for l2 := 0; l2 < g.L; l2++ {
				if l2 != l {
					relax((l2*g.N+c)*5+0, cost)
				}
			}
		}
	done:
	}
	r.expands += exp
	return nil, -1, false
}

// nearOwnVia: same-net vias must keep drill-to-drill spacing too.
func (r *router) nearOwnVia(c int, own []int32) bool {
	for _, v := range own {
		if int(v) == c {
			return false // re-using the same via is fine
		}
	}
	x, y := c%r.g.W, c/r.g.W
	for _, v := range own {
		vx, vy := int(v)%r.g.W, int(v)/r.g.W
		for _, o := range r.g.holeOff {
			if vx+o.dx == x && vy+o.dy == y {
				return true
			}
		}
	}
	return false
}

// nearPathVia walks back along the current partial path looking for a via
// that would be too close to a new one at the current cell.
func (r *router) nearPathVia(s int) bool {
	g := r.g
	c := (s / 5) % g.N
	x, y := c%g.W, c/g.W
	reach := 0
	for _, o := range g.holeOff {
		if a := abs(o.dx) + abs(o.dy); a > reach {
			reach = a
		}
	}
	prev := s
	for steps := 0; steps <= reach+1; steps++ {
		p := int(r.parent[prev])
		if p < 0 {
			return false
		}
		pn, cn := p/5, prev/5
		if pn%g.N == cn%g.N && pn != cn { // a layer change = via at that cell
			vc := cn % g.N
			if vc != c {
				vx, vy := vc%g.W, vc/g.W
				for _, o := range g.holeOff {
					if vx+o.dx == x && vy+o.dy == y {
						return true
					}
				}
			}
		}
		prev = p
	}
	return false
}

func abs(v int) int {
	if v < 0 {
		return -v
	}
	return v
}

// routeNet routes one net as a growing tree. ok=false means the net could not
// be completed (the partial route is discarded).
func (r *router) routeNet(net int) (*netRoute, string) {
	g := r.g
	pads := r.b.Nets[net].Pads
	terms := make([][]int32, len(pads))
	for i, p := range pads {
		terms[i] = g.Terms[p.Index]
		if len(terms[i]) == 0 {
			return nil, fmt.Sprintf("pad %s has no legal grid access (pad too small/narrow for the grid, or crowded by neighbouring pads)", p.Name())
		}
	}
	// Start from the pin closest to the net's centre.
	cx, cy := 0.0, 0.0
	for _, p := range pads {
		cx += p.Pos.X
		cy += p.Pos.Y
	}
	cx, cy = cx/float64(len(pads)), cy/float64(len(pads))
	start := 0
	for i, p := range pads {
		if math.Hypot(p.Pos.X-cx, p.Pos.Y-cy) < math.Hypot(pads[start].Pos.X-cx, pads[start].Pos.Y-cy) {
			start = i
		}
	}
	nr := &netRoute{}
	tree := append([]int32(nil), terms[start]...)
	inTree := map[int32]bool{}
	for _, t := range tree {
		inTree[t] = true
	}
	boxes := make([]pinBox, len(pads))
	remaining := 0
	for i := range pads {
		if i == start {
			boxes[i] = pinBox{x0: 1, x1: 0}
			continue
		}
		b := pinBox{x0: math.MaxInt32, y0: math.MaxInt32, x1: -1, y1: -1}
		for _, t := range terms[i] {
			l, c := int(t)/g.N, int(t)%g.N
			x, y := c%g.W, c/g.W
			b.x0, b.x1 = min(b.x0, x), max(b.x1, x)
			b.y0, b.y1 = min(b.y0, y), max(b.y1, y)
			b.layers |= 1 << uint(l)
		}
		boxes[i] = b
		remaining++
	}
	nodeSet := map[int32]bool{}
	viaSet := map[int32]bool{}
	var ownVias []int32
	for remaining > 0 {
		gen := r.gen + 1 // search() will use this generation
		for i := range pads {
			if boxes[i].x0 > boxes[i].x1 {
				continue
			}
			for _, t := range terms[i] {
				r.tgt[t] = int32(i)
				r.tgtGen[t] = gen
			}
		}
		path, pin, ok := r.search(net, tree, nodeSet, boxes, ownVias)
		if !ok {
			unreached := ""
			for i, p := range pads {
				if boxes[i].x0 <= boxes[i].x1 {
					unreached = p.Name()
					break
				}
			}
			if r.hard {
				return nil, fmt.Sprintf("no conflict-free path to %s", unreached)
			}
			return nil, fmt.Sprintf("no path to %s: it is walled off by other nets' pads or the board edge", unreached)
		}
		nr.paths = append(nr.paths, path)
		for i, n := range path {
			if !nodeSet[n] {
				nodeSet[n] = true
				nr.nodes = append(nr.nodes, n)
			}
			if !inTree[n] {
				inTree[n] = true
				tree = append(tree, n)
			}
			if i > 0 && int(path[i-1])%g.N == int(n)%g.N {
				c := int32(int(n) % g.N)
				if !viaSet[c] {
					viaSet[c] = true
					nr.vias = append(nr.vias, c)
					ownVias = append(ownVias, c)
				}
			}
		}
		for _, t := range terms[pin] {
			if !inTree[t] {
				inTree[t] = true
				tree = append(tree, t)
			}
		}
		boxes[pin] = pinBox{x0: 1, x1: 0}
		remaining--
	}
	return nr, ""
}

// conflicts returns, for every routed net, how many of its nodes conflict.
func (r *router) conflicts() (map[int]int, int) {
	out := map[int]int{}
	overused := 0
	for net, nr := range r.routes {
		id := int32(net)
		for _, n := range nr.nodes {
			l, c := int(n)/r.g.N, int(n)%r.g.N
			if r.trackOther(l, c, id) > 0 {
				out[net]++
				overused++
			}
		}
		for _, c := range nr.vias {
			if r.viaOther(int(c), id) > 0 {
				out[net]++
				overused++
			}
		}
	}
	return out, overused
}

func (r *router) bumpHistory() {
	hf := float32(r.opt.HistFac)
	for net, nr := range r.routes {
		id := int32(net)
		for _, n := range nr.nodes {
			l, c := int(n)/r.g.N, int(n)%r.g.N
			if r.trackOther(l, c, id) > 0 {
				r.hist[l][c] += hf
			}
		}
		for _, c := range nr.vias {
			if r.viaOther(int(c), id) > 0 {
				r.histV[c] += hf
			}
		}
	}
}

func (r *router) ripUp(net int) {
	if nr, ok := r.routes[net]; ok {
		r.apply(net, nr, false)
		delete(r.routes, net)
	}
}

func (r *router) commit(net int, nr *netRoute) {
	r.routes[net] = nr
	r.apply(net, nr, true)
}

// Route routes every net with two or more pads. If some nets fail on the
// default grid and Refine is set, it retries on a half-pitch grid and keeps
// whichever result routes more nets (then: less wire).
func Route(b *board.Board, opt Options) (*Result, error) {
	start := time.Now()
	res, err := routeOnce(b, opt)
	if err != nil || !opt.Refine || len(res.Failed) == 0 || b.Rules.Grid > 0 {
		return res, err
	}
	fine := b.Rules.Pitch() / 2
	if fine < b.Rules.Track/2 {
		return res, nil
	}
	if opt.TimeLimit > 0 {
		left := opt.TimeLimit - time.Since(start)
		if left < opt.TimeLimit/4 {
			return res, nil
		}
		opt.TimeLimit = left
	}
	nb := b.Clone()
	nb.Rules.Grid = fine
	res2, err2 := routeOnce(nb, opt)
	if err2 != nil {
		res.Refined = fmt.Sprintf("a %.3f mm grid was not tried: %v", fine, err2)
		return res, nil
	}
	better := len(res2.Routed) > len(res.Routed) ||
		(len(res2.Routed) == len(res.Routed) && res2.Board.CopperStats().Wirelength < res.Board.CopperStats().Wirelength)
	if better {
		res2.Refined = fmt.Sprintf("%d nets failed on the %.3f mm grid; the %.3f mm grid routed %d", len(res.Failed), b.Rules.Pitch(), fine, len(res2.Routed))
		res2.Expansions += res.Expansions
		res2.Elapsed = time.Since(start)
		return res2, nil
	}
	res.Refined = fmt.Sprintf("a %.3f mm grid did not do better (%d routed)", fine, len(res2.Routed))
	res.Elapsed = time.Since(start)
	return res, nil
}

func routeOnce(b *board.Board, opt Options) (*Result, error) {
	start := time.Now()
	if opt.MaxIters <= 0 {
		opt.MaxIters = 1
	}
	g, err := BuildGrid(b)
	if err != nil {
		return nil, err
	}
	r := newRouter(b, g, opt)
	nets := b.RoutableNets()
	sort.SliceStable(nets, func(i, j int) bool {
		return board.NetHPWL(b.Nets[nets[i]]) < board.NetHPWL(b.Nets[nets[j]])
	})
	res := &Result{Grid: g, Reasons: map[int]string{}}
	deadline := start.Add(opt.TimeLimit)
	if opt.TimeLimit <= 0 {
		deadline = start.Add(24 * time.Hour)
	}

	if !opt.Negotiate {
		r.hard = true
		for _, n := range nets {
			if nr, why := r.routeNet(n); nr != nil {
				r.commit(n, nr)
			} else {
				r.dead[n] = why
			}
		}
		res.Converged = true
	} else {
		todo := nets
		r.pres = opt.PresFac
		bestOver, bestIter := math.MaxInt, 0
		for it := 1; it <= opt.MaxIters; it++ {
			t0 := time.Now()
			for _, n := range todo {
				r.ripUp(n)
				if nr, why := r.routeNet(n); nr != nil {
					r.commit(n, nr)
				} else {
					r.dead[n] = why
				}
			}
			conf, over := r.conflicts()
			st := IterStat{Iter: it, Pitch: g.Pitch, Rerouted: len(todo), Conflicts: len(conf), Overused: over, PresFac: r.pres,
				Millis: float64(time.Since(t0).Microseconds()) / 1000}
			res.Iters = append(res.Iters, st)
			if opt.Progress != nil {
				opt.Progress(st)
			}
			if len(conf) == 0 {
				res.Converged = true
				break
			}
			if time.Now().After(deadline) {
				break
			}
			// Stagnation: no new best for a while means the remaining
			// conflicts are structural; hand them to legalisation.
			if over < bestOver {
				bestOver, bestIter = over, it
			} else if it-bestIter >= stallIters {
				res.Stalled = true
				break
			}
			r.bumpHistory()
			r.pres = math.Min(r.pres*opt.PresGrowth, maxPres)
			todo = todo[:0:0]
			for _, n := range nets {
				if conf[n] > 0 {
					todo = append(todo, n)
				}
			}
		}
		if !res.Converged {
			res.Legalized = r.legalize(nets)
		}
	}
	// Second chance for nets that failed: space may have opened up.
	r.hard = true
	for _, n := range nets {
		if _, ok := r.routes[n]; ok {
			continue
		}
		if nr, _ := r.routeNet(n); nr != nil {
			r.commit(n, nr)
			delete(r.dead, n)
		}
	}
	if c, _ := r.conflicts(); len(c) != 0 {
		return nil, fmt.Errorf("internal error: %d nets still conflict after legalisation", len(c))
	}
	out := b.Clone()
	out.Tracks, out.Vias = nil, nil
	for _, n := range nets {
		if nr, ok := r.routes[n]; ok {
			res.Routed = append(res.Routed, n)
			r.emit(out, n, nr)
		} else {
			res.Failed = append(res.Failed, n)
			why := r.dead[n]
			if why == "" {
				why = "ripped up while resolving conflicts and no conflict-free path remained"
			}
			res.Reasons[n] = why
		}
	}
	sort.Ints(res.Routed)
	sort.Ints(res.Failed)
	res.Board = out
	res.Expansions = r.expands
	res.Elapsed = time.Since(start)
	return res, nil
}

// legalize rips up the worst offenders and re-routes them against hard
// blocks until no conflicts remain. Returns how many nets were ripped.
func (r *router) legalize(nets []int) int {
	ripped := 0
	for {
		conf, _ := r.conflicts()
		if len(conf) == 0 {
			return ripped
		}
		if ripped > 4*len(nets)+8 {
			// Safety net: never loop forever; drop every remaining offender.
			for n := range conf {
				r.ripUp(n)
				r.dead[n] = "ripped up while resolving conflicts"
			}
			continue
		}
		worst, wc := -1, -1
		for _, n := range nets {
			if c := conf[n]; c > wc || (c == wc && c > 0 && board.NetHPWL(r.b.Nets[n]) > board.NetHPWL(r.b.Nets[worst])) {
				worst, wc = n, c
			}
		}
		ripped++
		r.ripUp(worst)
		r.hard = true
		nr, why := r.routeNet(worst)
		r.hard = false
		if nr != nil {
			r.commit(worst, nr)
		} else {
			r.dead[worst] = why
		}
	}
}

// emit converts a net's grid route into merged track segments and vias.
func (r *router) emit(b *board.Board, net int, nr *netRoute) {
	g := r.g
	tw := b.Rules.Track
	type edge struct{ l, a, b int }
	edges := map[edge]bool{}
	touched := map[int32]bool{}
	for _, p := range nr.paths {
		for i := 1; i < len(p); i++ {
			a, c := int(p[i-1]), int(p[i])
			if a/g.N == c/g.N { // planar
				l := a / g.N
				ca, cc := a%g.N, c%g.N
				if ca > cc {
					ca, cc = cc, ca
				}
				edges[edge{l, ca, cc}] = true
				touched[p[i-1]], touched[p[i]] = true, true
			}
		}
	}
	vias := map[int]bool{}
	for _, c := range nr.vias {
		vias[int(c)] = true
	}
	// Merge collinear unit edges into maximal runs.
	for l := 0; l < g.L; l++ {
		for y := 0; y < g.H; y++ {
			for x := 0; x < g.W-1; x++ {
				c := y*g.W + x
				if !edges[edge{l, c, c + 1}] || (x > 0 && edges[edge{l, c - 1, c}]) {
					continue
				}
				e := x
				for e+1 < g.W && edges[edge{l, y*g.W + e, y*g.W + e + 1}] {
					e++
				}
				b.Tracks = append(b.Tracks, board.Track{Layer: l, A: g.Center(c), B: g.Center(y*g.W + e), Width: tw, Net: net})
			}
		}
		for x := 0; x < g.W; x++ {
			for y := 0; y < g.H-1; y++ {
				c := y*g.W + x
				if !edges[edge{l, c, c + g.W}] || (y > 0 && edges[edge{l, c - g.W, c}]) {
					continue
				}
				e := y
				for e+1 < g.H && edges[edge{l, e*g.W + x, (e+1)*g.W + x}] {
					e++
				}
				b.Tracks = append(b.Tracks, board.Track{Layer: l, A: g.Center(c), B: g.Center(e*g.W + x), Width: tw, Net: net})
			}
		}
	}
	// Nodes with no planar edge and no via still carry copper (a dot).
	for _, n := range nr.nodes {
		c := int(n) % g.N
		if !touched[n] && !vias[c] {
			p := g.Center(c)
			b.Tracks = append(b.Tracks, board.Track{Layer: int(n) / g.N, A: p, B: p, Width: tw, Net: net})
		}
	}
	for _, c := range nr.vias {
		b.Vias = append(b.Vias, board.Via{Pos: g.Center(int(c)), Dia: b.Rules.Via, Drill: b.Rules.Drill, Net: net})
	}
}
