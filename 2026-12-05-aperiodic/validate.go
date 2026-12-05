package main

import (
	"fmt"
	"math"
	"math/rand"
	"sort"
	"strings"
)

// Report is the outcome of rigorous tiling validation.
type Report struct {
	Tiles, Vertices        int
	InteriorVertices       int
	BoundaryEdges          int
	KindCounts             map[int]int
	Problems               []string // empty ⇒ valid
	SamplesChecked         int
	DirectedEdgeDuplicates int
	Components, Euler      int // connected components and V−E+F (1 for a hole-free connected patch)
}

func (r *Report) OK() bool { return len(r.Problems) == 0 }

func (r *Report) addf(format string, a ...any) {
	if len(r.Problems) < 20 {
		r.Problems = append(r.Problems, fmt.Sprintf(format, a...))
	}
}

type dedge [2]int

// incidence maps vertex → tiles (with the corner position).
type incid struct{ tile, pos int }

func (t *Tiling) incidence() [][]incid {
	inc := make([][]incid, len(t.Verts))
	for ti, tl := range t.Tiles {
		for p, v := range tl.V {
			inc[v] = append(inc[v], incid{ti, p})
		}
	}
	return inc
}

// interiorFlags marks vertices all of whose incident edges are shared by two tiles.
func (t *Tiling) interiorFlags() []bool {
	used := map[dedge]bool{}
	for _, tl := range t.Tiles {
		for p := 0; p < 4; p++ {
			used[dedge{tl.V[p], tl.V[(p+1)%4]}] = true
		}
	}
	in := make([]bool, len(t.Verts))
	for i := range in {
		in[i] = true
	}
	for e := range used {
		if !used[dedge{e[1], e[0]}] {
			in[e[0]], in[e[1]] = false, false
		}
	}
	// vertices not used at all are not interior
	seen := make([]bool, len(t.Verts))
	for _, tl := range t.Tiles {
		for _, v := range tl.V {
			seen[v] = true
		}
	}
	for i := range in {
		in[i] = in[i] && seen[i]
	}
	return in
}

// Validate checks that the tiles form a genuine, non-overlapping edge-to-edge rhomb tiling:
//  1. every tile is a rhomb (parallelogram, equal sides) and CCW,
//  2. no directed edge is used twice (⇒ no two tiles overlap along an edge),
//  3. interior vertices have angle sum exactly 360°, boundary vertices < 360°,
//  4. random interior points are covered by exactly one tile.
func Validate(t *Tiling, seed int64) *Report {
	r := &Report{Tiles: len(t.Tiles), KindCounts: map[int]int{}}
	if len(t.Tiles) == 0 {
		r.addf("tiling has no tiles")
		return r
	}
	used := map[dedge]int{}
	for ti, tl := range t.Tiles {
		r.KindCounts[tl.Kind]++
		var p [4]Vertex
		for i := 0; i < 4; i++ {
			p[i] = t.Verts[tl.V[i]]
		}
		if d := math.Hypot(p[0].X+p[2].X-p[1].X-p[3].X, p[0].Y+p[2].Y-p[1].Y-p[3].Y); d > 1e-7 {
			r.addf("tile %d is not a parallelogram (defect %.2g)", ti, d)
		}
		s0 := math.Hypot(p[1].X-p[0].X, p[1].Y-p[0].Y)
		s1 := math.Hypot(p[3].X-p[0].X, p[3].Y-p[0].Y)
		if math.Abs(s0-s1) > 1e-7 {
			r.addf("tile %d is not a rhomb (sides %.6f vs %.6f)", ti, s0, s1)
		}
		if cross(p[1].X-p[0].X, p[1].Y-p[0].Y, p[3].X-p[0].X, p[3].Y-p[0].Y) <= 0 {
			r.addf("tile %d is not counter-clockwise", ti)
		}
		for i := 0; i < 4; i++ {
			e := dedge{tl.V[i], tl.V[(i+1)%4]}
			used[e]++
			if used[e] > 1 {
				r.DirectedEdgeDuplicates++
				r.addf("directed edge %v used by two tiles (overlap)", e)
			}
		}
	}
	undirectedEdges := 0
	for e := range used {
		if used[dedge{e[1], e[0]}] == 0 {
			r.BoundaryEdges++
			undirectedEdges++
		} else if e[0] < e[1] {
			undirectedEdges++
		}
	}
	// topology: one connected component and no holes (Euler characteristic V−E+F = 1)
	par := make([]int, len(t.Verts))
	for i := range par {
		par[i] = i
	}
	var find func(int) int
	find = func(x int) int {
		for par[x] != x {
			par[x] = par[par[x]]
			x = par[x]
		}
		return x
	}
	usedV := map[int]bool{}
	for _, tl := range t.Tiles {
		for i := 0; i < 4; i++ {
			usedV[tl.V[i]] = true
			par[find(tl.V[i])] = find(tl.V[(i+1)%4])
		}
	}
	roots := map[int]bool{}
	for v := range usedV {
		roots[find(v)] = true
	}
	r.Components = len(roots)
	r.Euler = len(usedV) - undirectedEdges + len(t.Tiles)
	if r.Components != 1 {
		r.addf("tiling has %d connected components", r.Components)
	}
	if r.Components == 1 && r.Euler != 1 {
		r.addf("tiling has holes: Euler characteristic V−E+F = %d (want 1)", r.Euler)
	}
	inc := t.incidence()
	inter := t.interiorFlags()
	for v, list := range inc {
		if len(list) == 0 {
			continue
		}
		sum := 0.0
		for _, in := range list {
			sum += t.angleAt(t.Tiles[in.tile], in.pos)
		}
		r.Vertices++
		if inter[v] {
			r.InteriorVertices++
			if math.Abs(sum-360) > 1e-6 {
				r.addf("interior vertex %d has angle sum %.4f° (want 360°)", v, sum)
			}
		} else if sum > 360+1e-6 {
			r.addf("boundary vertex %d has angle sum %.4f° > 360° (overlap)", v, sum)
		}
	}
	// random point-cover test
	rng := rand.New(rand.NewSource(seed))
	const cell = 2.5
	grid := map[[2]int][]int{}
	for ti, tl := range t.Tiles {
		cx, cy := t.Centroid(tl)
		k := [2]int{int(math.Floor(cx / cell)), int(math.Floor(cy / cell))}
		grid[k] = append(grid[k], ti)
	}
	n := 3000
	if n > 30*len(t.Tiles) {
		n = 30 * len(t.Tiles)
	}
	for s := 0; s < n; s++ {
		tl := t.Tiles[rng.Intn(len(t.Tiles))]
		u, w := 0.02+0.96*rng.Float64(), 0.02+0.96*rng.Float64()
		a, b, d := t.Verts[tl.V[0]], t.Verts[tl.V[1]], t.Verts[tl.V[3]]
		px := a.X + u*(b.X-a.X) + w*(d.X-a.X)
		py := a.Y + u*(b.Y-a.Y) + w*(d.Y-a.Y)
		cnt := 0
		kx, ky := int(math.Floor(px/cell)), int(math.Floor(py/cell))
		for dx := -1; dx <= 1; dx++ {
			for dy := -1; dy <= 1; dy++ {
				for _, ti := range grid[[2]int{kx + dx, ky + dy}] {
					if t.contains(t.Tiles[ti], px, py) {
						cnt++
					}
				}
			}
		}
		r.SamplesChecked++
		if cnt != 1 {
			r.addf("sample point (%.4f,%.4f) lies in %d tiles", px, py, cnt)
		}
	}
	return r
}

func (t *Tiling) contains(tl Tile, px, py float64) bool {
	for i := 0; i < 4; i++ {
		a, b := t.Verts[tl.V[i]], t.Verts[tl.V[(i+1)%4]]
		if cross(b.X-a.X, b.Y-a.Y, px-a.X, py-a.Y) < 0 {
			return false
		}
	}
	return true
}

// ---------- vertex-star census ----------

// StarSignature returns the canonical (rotation- and reflection-invariant) description of the
// tiles around interior vertex v: the cyclic sequence of "acuteAngle@cornerAngle" tokens.
func (t *Tiling) StarSignature(v int, inc []incid) string {
	type w struct {
		start float64
		tok   string
	}
	ws := make([]w, 0, len(inc))
	for _, in := range inc {
		tl := t.Tiles[in.tile]
		a, b := t.Verts[tl.V[in.pos]], t.Verts[tl.V[(in.pos+1)%4]]
		ang := math.Atan2(b.Y-a.Y, b.X-a.X)
		ws = append(ws, w{ang, fmt.Sprintf("%d@%d", tl.Kind/10, int(math.Round(10*t.angleAt(tl, in.pos)))/10)})
	}
	sort.Slice(ws, func(i, j int) bool { return ws[i].start < ws[j].start })
	toks := make([]string, len(ws))
	for i := range ws {
		toks[i] = ws[i].tok
	}
	best := ""
	for dir := 0; dir < 2; dir++ {
		seq := append([]string(nil), toks...)
		if dir == 1 {
			for i, j := 0, len(seq)-1; i < j; i, j = i+1, j-1 {
				seq[i], seq[j] = seq[j], seq[i]
			}
		}
		for r := 0; r < len(seq); r++ {
			s := strings.Join(append(append([]string(nil), seq[r:]...), seq[:r]...), " ")
			if best == "" || s < best {
				best = s
			}
		}
	}
	return best
}

// Census counts interior vertex stars by type.
func Census(t *Tiling) map[string]int {
	inc := t.incidence()
	inter := t.interiorFlags()
	out := map[string]int{}
	for v := range t.Verts {
		if inter[v] {
			out[t.StarSignature(v, inc[v])]++
		}
	}
	return out
}

// ---------- ribbons (de Bruijn worms) recovered from adjacency alone ----------

type RibbonInfo struct {
	Count         int
	Directions    int      // number of distinct edge directions (mod 180°) among ribbons
	MaxCrossings  int      // largest number of tiles shared by any two ribbons (must be ≤1)
	TileRibbons   [][2]int // per tile: ribbon ids for (edge V0V1 class, edge V1V2 class)
	RibbonDir     []int    // per ribbon: direction class
	RibbonLen     []int    // tiles per ribbon
	SelfCrossings int      // tiles whose two ribbons coincide
}

func undirected(a, b int) dedge {
	if a > b {
		a, b = b, a
	}
	return dedge{a, b}
}

// Ribbons follows parallel edges across tiles (a ribbon is a maximal chain of tiles linked by
// opposite edges) using only the tile adjacency structure.
func Ribbons(t *Tiling) RibbonInfo {
	idx := map[dedge]int{}
	var parent []int
	var find func(int) int
	find = func(x int) int {
		for parent[x] != x {
			parent[x] = parent[parent[x]]
			x = parent[x]
		}
		return x
	}
	get := func(e dedge) int {
		if i, ok := idx[e]; ok {
			return i
		}
		i := len(parent)
		parent = append(parent, i)
		idx[e] = i
		return i
	}
	for _, tl := range t.Tiles {
		v := tl.V
		e := [4]int{get(undirected(v[0], v[1])), get(undirected(v[1], v[2])), get(undirected(v[2], v[3])), get(undirected(v[3], v[0]))}
		parent[find(e[0])] = find(e[2])
		parent[find(e[1])] = find(e[3])
	}
	rootID := map[int]int{}
	var info RibbonInfo
	rid := func(e dedge) int {
		r := find(idx[e])
		if id, ok := rootID[r]; ok {
			return id
		}
		id := len(rootID)
		rootID[r] = id
		return id
	}
	info.TileRibbons = make([][2]int, len(t.Tiles))
	cross2 := map[[2]int]int{}
	dirOf := map[int]int{}
	for ti, tl := range t.Tiles {
		v := tl.V
		a, b := rid(undirected(v[0], v[1])), rid(undirected(v[1], v[2]))
		info.TileRibbons[ti] = [2]int{a, b}
		for k, e := range [2]dedge{undirected(v[0], v[1]), undirected(v[1], v[2])} {
			p, q := t.Verts[e[0]], t.Verts[e[1]]
			ang := math.Atan2(q.Y-p.Y, q.X-p.X)
			ang = math.Mod(ang+2*math.Pi, math.Pi)
			d := int(math.Round(ang/math.Pi*1e6)) % 1000000 // millionths of 180°
			if _, ok := dirOf[info.TileRibbons[ti][k]]; !ok {
				dirOf[info.TileRibbons[ti][k]] = d
			}
		}
		if a == b {
			info.SelfCrossings++
			continue
		}
		if a > b {
			a, b = b, a
		}
		cross2[[2]int{a, b}]++
	}
	info.Count = len(rootID)
	info.RibbonLen = make([]int, info.Count)
	for _, rr := range info.TileRibbons {
		info.RibbonLen[rr[0]]++
		info.RibbonLen[rr[1]]++
	}
	for _, c := range cross2 {
		if c > info.MaxCrossings {
			info.MaxCrossings = c
		}
	}
	dirs := map[int]int{}
	info.RibbonDir = make([]int, info.Count)
	for r, d := range dirOf {
		// merge near-equal permille values (rounding wrap at 1000 → 0)
		dd := d % 1000000
		info.RibbonDir[r] = dd
		dirs[dd]++
	}
	info.Directions = len(dirs)
	return info
}

// ---------- periodicity probe ----------

// PeriodicityProbe returns the best fraction of vertices (inside the inner disk of radius rIn around
// the origin) that are mapped onto another vertex by a translation t drawn from vertex differences
// with 0.5 ≤ |t| ≤ tMax. 1.0 means the patch is periodic along t.
func PeriodicityProbe(t *Tiling, rIn, tMax float64) (best float64, bx, by float64, err error) {
	key := func(x, y float64) [2]int64 { return [2]int64{int64(math.Round(x * 1e5)), int64(math.Round(y * 1e5))} }
	set := map[[2]int64]bool{}
	var pts [][2]float64
	used := make([]bool, len(t.Verts))
	for _, tl := range t.Tiles {
		for _, v := range tl.V {
			used[v] = true
		}
	}
	for i, v := range t.Verts {
		if !used[i] {
			continue
		}
		set[key(v.X, v.Y)] = true
		if math.Hypot(v.X, v.Y) <= rIn {
			pts = append(pts, [2]float64{v.X, v.Y})
		}
	}
	if len(pts) < 30 {
		return 0, 0, 0, fmt.Errorf("only %d vertices inside the probe disk (need ≥30): use a larger patch or radius", len(pts))
	}
	// candidate translations: differences from the vertex closest to the origin
	o := pts[0]
	for _, p := range pts {
		if math.Hypot(p[0], p[1]) < math.Hypot(o[0], o[1]) {
			o = p
		}
	}
	seen := map[[2]int64]bool{}
	for k := range set {
		x, y := float64(k[0])/1e5-o[0], float64(k[1])/1e5-o[1]
		d := math.Hypot(x, y)
		if d < 0.5 || d > tMax || seen[key(x, y)] {
			continue
		}
		seen[key(x, y)] = true
		hit := 0
		for _, p := range pts {
			if set[key(p[0]+x, p[1]+y)] {
				hit++
			}
		}
		if f := float64(hit) / float64(len(pts)); f > best {
			best, bx, by = f, x, y
		}
	}
	if len(seen) == 0 {
		return 0, 0, 0, fmt.Errorf("no candidate translations within range: patch too small")
	}
	return best, bx, by, nil
}
