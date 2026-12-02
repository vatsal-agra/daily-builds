package main

import (
	"errors"
	"fmt"
	"math"
	"math/rand"
	"sort"
)

// SizeFn gives the desired element edge length at a point.
type SizeFn func(Pt) float64

// Mesh is a conforming triangulation (counter-clockwise triangles).
type Mesh struct {
	Nodes   []Pt
	Tris    [][3]int
	BEdges  [][2]int // boundary edges (each belongs to exactly one triangle)
	OnBound []bool   // per-node boundary flag
}

type tri struct {
	v          [3]int
	cx, cy, r2 float64
	dead       bool
}

func makeTri(pts []Pt, a, b, c int) tri {
	t := tri{v: [3]int{a, b, c}}
	A, B, C := pts[a], pts[b], pts[c]
	d := 2 * (A.X*(B.Y-C.Y) + B.X*(C.Y-A.Y) + C.X*(A.Y-B.Y))
	if d == 0 {
		t.r2 = math.Inf(1)
		return t
	}
	a2, b2, c2 := A.X*A.X+A.Y*A.Y, B.X*B.X+B.Y*B.Y, C.X*C.X+C.Y*C.Y
	t.cx = (a2*(B.Y-C.Y) + b2*(C.Y-A.Y) + c2*(A.Y-B.Y)) / d
	t.cy = (a2*(C.X-B.X) + b2*(A.X-C.X) + c2*(B.X-A.X)) / d
	t.r2 = (A.X-t.cx)*(A.X-t.cx) + (A.Y-t.cy)*(A.Y-t.cy)
	return t
}

// delaunay runs Bowyer–Watson on pts (duplicates must be removed by the caller)
// and returns triangles referencing indices into pts, CCW-oriented.
func delaunay(pts []Pt) [][3]int {
	n := len(pts)
	if n < 3 {
		return nil
	}
	lo, hi := pts[0], pts[0]
	for _, p := range pts {
		lo.X, lo.Y = math.Min(lo.X, p.X), math.Min(lo.Y, p.Y)
		hi.X, hi.Y = math.Max(hi.X, p.X), math.Max(hi.Y, p.Y)
	}
	span := math.Max(hi.X-lo.X, hi.Y-lo.Y)
	if span == 0 {
		span = 1
	}
	mid := Pt{(lo.X + hi.X) / 2, (lo.Y + hi.Y) / 2}
	all := make([]Pt, n, n+3)
	copy(all, pts)
	big := span * 1000
	all = append(all, Pt{mid.X - big, mid.Y - big}, Pt{mid.X + big, mid.Y - big}, Pt{mid.X, mid.Y + big})
	tris := []tri{makeTri(all, n, n+1, n+2)}
	type edge [2]int
	eps := 1e-14 * span * span
	for i := 0; i < n; i++ {
		p := all[i]
		isBad := make([]bool, len(tris))
		for k, t := range tris {
			dx, dy := p.X-t.cx, p.Y-t.cy
			if dx*dx+dy*dy < t.r2*(1+1e-12) {
				isBad[k] = true
			}
		}
		var ring []edge
		for {
			// directed boundary edges of the cavity (reverse edge not owned by another bad triangle)
			owned := map[edge]bool{}
			for k, t := range tris {
				if isBad[k] {
					for c := 0; c < 3; c++ {
						owned[edge{t.v[c], t.v[(c+1)%3]}] = true
					}
				}
			}
			ring = ring[:0]
			for e := range owned {
				if !owned[edge{e[1], e[0]}] {
					ring = append(ring, e)
				}
			}
			sort.Slice(ring, func(x, y int) bool {
				if ring[x][0] != ring[y][0] {
					return ring[x][0] < ring[y][0]
				}
				return ring[x][1] < ring[y][1]
			})
			// the cavity must be star-shaped around p: p strictly left of every boundary edge.
			grew := false
			for _, e := range ring {
				if cross(all[e[0]], all[e[1]], p) > eps {
					continue
				}
				for k, t := range tris {
					if isBad[k] {
						continue
					}
					for c := 0; c < 3; c++ {
						if t.v[c] == e[1] && t.v[(c+1)%3] == e[0] {
							isBad[k] = true
							grew = true
						}
					}
				}
			}
			if !grew {
				break
			}
		}
		live := tris[:0]
		for k, t := range tris {
			if !isBad[k] {
				live = append(live, t)
			}
		}
		tris = live
		for _, e := range ring {
			tris = append(tris, makeTri(all, e[0], e[1], i))
		}
	}
	var out [][3]int
	for _, t := range tris {
		if t.v[0] >= n || t.v[1] >= n || t.v[2] >= n {
			continue
		}
		a, b, c := t.v[0], t.v[1], t.v[2]
		if cross(all[a], all[b], all[c]) < 0 {
			b, c = c, b
		}
		out = append(out, [3]int{a, b, c})
	}
	return out
}

func cross(a, b, c Pt) float64 { return (b.X-a.X)*(c.Y-a.Y) - (b.Y-a.Y)*(c.X-a.X) }

// triArea is the (positive for CCW) area of triangle abc.
func triArea(a, b, c Pt) float64 { return cross(a, b, c) / 2 }

// ringPoints resamples a ring so spacing follows size(), returning the points and
// the closed segment list (indices relative to the returned slice).
func ringPoints(r []Pt, size SizeFn) []Pt {
	var out []Pt
	for i := range r {
		a, b := r[i], r[(i+1)%len(r)]
		L := dist(a, b)
		// integrate ds/size along the edge
		const sub = 48
		integ := 0.0
		for k := 0; k < sub; k++ {
			m := a.Add(b.Sub(a).Scale((float64(k) + 0.5) / sub))
			integ += (L / sub) / size(m)
		}
		nseg := int(math.Max(1, math.Round(integ)))
		for k := 0; k < nseg; k++ {
			out = append(out, a.Add(b.Sub(a).Scale(float64(k)/float64(nseg))))
		}
	}
	return out
}

// MaxNodes bounds mesh size (the O(n·T) triangulator is quadratic).
const MaxNodes = 30000

// GenerateMesh builds a conforming Delaunay mesh of d with element sizes from size.
// The returned mesh is validated: every boundary segment is an edge, total triangle
// area equals the domain area, and all triangles are positively oriented.
func GenerateMesh(d *Domain, size SizeFn) (*Mesh, error) {
	if err := d.Validate(); err != nil {
		return nil, err
	}
	outer := orient(d.Outer, true)
	holes := make([][]Pt, len(d.Holes))
	for i, h := range d.Holes {
		holes[i] = orient(h, false)
	}
	dd := &Domain{Outer: outer, Holes: holes}
	// feature checks relative to the requested size
	if gap, at := dd.minGap(); gap < 0.2*size(at) {
		return nil, fmt.Errorf("boundaries come within %.3g of each other near (%.4g, %.4g), thinner than 0.2·h: refine h or move/shrink the hole", gap, at.X, at.Y)
	}
	for _, r := range append([][]Pt{outer}, holes...) {
		for i := range r {
			if l := dist(r[i], r[(i+1)%len(r)]); l < 1e-3*size(r[i]) {
				return nil, fmt.Errorf("boundary segment of length %.3g near (%.4g, %.4g) is far smaller than h=%.3g", l, r[i].X, r[i].Y, size(r[i]))
			}
		}
	}
	if err := checkCoarse(dd, size); err != nil {
		return nil, err
	}
	size = gradeToBoundary(dd, size)

	var pts []Pt
	var segs [][2]int
	addRing := func(r []Pt) {
		rp := ringPoints(r, size)
		base := len(pts)
		pts = append(pts, rp...)
		for i := range rp {
			segs = append(segs, [2]int{base + i, base + (i+1)%len(rp)})
		}
	}
	addRing(outer)
	for _, h := range holes {
		addRing(h)
	}
	nb := len(pts)
	if nb > MaxNodes {
		return nil, fmt.Errorf("boundary alone needs %d nodes (limit %d): increase h", nb, MaxNodes)
	}

	// Interior points: greedy Poisson-disk sampling over adaptively generated candidate lattices.
	lo, hi := dd.BBox()
	cands, err := candidates(dd, size, lo, hi)
	if err != nil {
		return nil, err
	}
	hmin := math.Inf(1)
	for _, p := range pts {
		hmin = math.Min(hmin, size(p))
	}
	kd := &kdTree{}
	order := rand.New(rand.NewSource(7)).Perm(len(pts))
	for _, i := range order {
		kd.insert(pts[i])
	}
	rng := rand.New(rand.NewSource(7))
	rng.Shuffle(len(cands), func(i, j int) { cands[i], cands[j] = cands[j], cands[i] })
	for _, p := range cands {
		s := size(p)
		hmin = math.Min(hmin, s)
		if dd.BoundaryDist(p) < 0.62*s {
			continue
		}
		if kd.anyWithin(p, 0.75*s) {
			continue
		}
		pts = append(pts, p)
		kd.insert(p)
		if len(pts) > MaxNodes {
			return nil, fmt.Errorf("mesh would exceed %d nodes: increase h", MaxNodes)
		}
	}

	// Triangulate; recover any boundary segment that is not a Delaunay edge by splitting it.
	var tris [][3]int
	for iter := 0; iter < 12; iter++ {
		tris = delaunay(pts)
		have := map[[2]int]bool{}
		for _, t := range tris {
			for k := 0; k < 3; k++ {
				a, b := t[k], t[(k+1)%3]
				if a > b {
					a, b = b, a
				}
				have[[2]int{a, b}] = true
			}
		}
		var next [][2]int
		missing := 0
		for _, s := range segs {
			a, b := s[0], s[1]
			if a > b {
				a, b = b, a
			}
			if have[[2]int{a, b}] {
				next = append(next, s)
				continue
			}
			missing++
			m := pts[s[0]].Add(pts[s[1]]).Scale(0.5)
			pts = append(pts, m)
			mi := len(pts) - 1
			next = append(next, [2]int{s[0], mi}, [2]int{mi, s[1]})
		}
		segs = next
		if missing == 0 {
			break
		}
		if iter == 11 {
			return nil, errors.New("could not recover boundary conformity")
		}
	}

	// Keep triangles whose centroid is inside the domain.
	var keep [][3]int
	for _, t := range tris {
		c := pts[t[0]].Add(pts[t[1]]).Add(pts[t[2]]).Scale(1.0 / 3)
		if dd.Inside(c) && triArea(pts[t[0]], pts[t[1]], pts[t[2]]) > 1e-12*hmin*hmin {
			keep = append(keep, t)
		}
	}
	m := &Mesh{Nodes: pts, Tris: keep}
	m.compact()
	m.buildBoundary()
	m.smooth(15)
	if err := m.Validate(d.Area()); err != nil {
		return nil, err
	}
	return m, nil
}

// compact drops nodes not referenced by any triangle and renumbers.
func (m *Mesh) compact() {
	used := make([]int, len(m.Nodes))
	for i := range used {
		used[i] = -1
	}
	for _, t := range m.Tris {
		for _, v := range t {
			used[v] = 0
		}
	}
	var nodes []Pt
	for i, u := range used {
		if u == 0 {
			used[i] = len(nodes)
			nodes = append(nodes, m.Nodes[i])
		}
	}
	for i, t := range m.Tris {
		m.Tris[i] = [3]int{used[t[0]], used[t[1]], used[t[2]]}
	}
	m.Nodes = nodes
}

// buildBoundary finds edges owned by exactly one triangle.
func (m *Mesh) buildBoundary() {
	cnt := map[[2]int]int{}
	dir := map[[2]int][2]int{}
	for _, t := range m.Tris {
		for k := 0; k < 3; k++ {
			a, b := t[k], t[(k+1)%3]
			key := [2]int{a, b}
			if a > b {
				key = [2]int{b, a}
			}
			cnt[key]++
			dir[key] = [2]int{a, b}
		}
	}
	m.BEdges = m.BEdges[:0]
	m.OnBound = make([]bool, len(m.Nodes))
	for k, c := range cnt {
		if c == 1 {
			m.BEdges = append(m.BEdges, dir[k])
			m.OnBound[k[0]] = true
			m.OnBound[k[1]] = true
		}
	}
	sort.Slice(m.BEdges, func(i, j int) bool {
		if m.BEdges[i][0] != m.BEdges[j][0] {
			return m.BEdges[i][0] < m.BEdges[j][0]
		}
		return m.BEdges[i][1] < m.BEdges[j][1]
	})
}

// smooth applies Laplacian smoothing to interior nodes, rejecting inverting moves.
func (m *Mesh) smooth(iters int) {
	nbr := make([][]int, len(m.Nodes))
	inc := make([][]int, len(m.Nodes))
	seen := map[[2]int]bool{}
	for ti, t := range m.Tris {
		for k := 0; k < 3; k++ {
			a, b := t[k], t[(k+1)%3]
			inc[a] = append(inc[a], ti)
			if !seen[[2]int{a, b}] {
				seen[[2]int{a, b}], seen[[2]int{b, a}] = true, true
				nbr[a] = append(nbr[a], b)
				nbr[b] = append(nbr[b], a)
			}
		}
	}
	for it := 0; it < iters; it++ {
		for i := range m.Nodes {
			if m.OnBound[i] || len(nbr[i]) == 0 {
				continue
			}
			var c Pt
			for _, j := range nbr[i] {
				c = c.Add(m.Nodes[j])
			}
			c = c.Scale(1 / float64(len(nbr[i])))
			old := m.Nodes[i]
			before := make([]float64, len(inc[i]))
			for k, ti := range inc[i] {
				t := m.Tris[ti]
				before[k] = triArea(m.Nodes[t[0]], m.Nodes[t[1]], m.Nodes[t[2]])
			}
			m.Nodes[i] = old.Add(c.Sub(old).Scale(0.7))
			for k, ti := range inc[i] {
				t := m.Tris[ti]
				if triArea(m.Nodes[t[0]], m.Nodes[t[1]], m.Nodes[t[2]]) < 0.05*before[k] {
					m.Nodes[i] = old
					break
				}
			}
		}
	}
}

// Validate checks structural soundness against the exact domain area.
func (m *Mesh) Validate(domainArea float64) error {
	sum := 0.0
	for i, t := range m.Tris {
		a := triArea(m.Nodes[t[0]], m.Nodes[t[1]], m.Nodes[t[2]])
		if !(a > 0) {
			return fmt.Errorf("triangle %d is inverted or degenerate (area %g)", i, a)
		}
		sum += a
	}
	if math.Abs(sum-domainArea) > 1e-9*math.Max(1, domainArea) {
		return fmt.Errorf("mesh area %.12g differs from domain area %.12g", sum, domainArea)
	}
	// Each interior edge must be shared by exactly two triangles with opposite directions.
	dirs := map[[2]int]int{}
	for _, t := range m.Tris {
		for k := 0; k < 3; k++ {
			dirs[[2]int{t[k], t[(k+1)%3]}]++
		}
	}
	for e, c := range dirs {
		if c > 1 {
			return fmt.Errorf("directed edge %v used %d times (non-manifold)", e, c)
		}
	}
	return nil
}

// Quality summarises element shape.
type Quality struct {
	Nodes, Elements  int
	MinAngle         float64 // degrees
	MeanMinAngle     float64
	MaxAspect        float64 // longest edge / inradius-based ratio
	MinArea, MaxArea float64
}

func (m *Mesh) Quality() Quality {
	q := Quality{Nodes: len(m.Nodes), Elements: len(m.Tris), MinAngle: 180, MinArea: math.Inf(1)}
	for _, t := range m.Tris {
		p := [3]Pt{m.Nodes[t[0]], m.Nodes[t[1]], m.Nodes[t[2]]}
		minA := 180.0
		var l [3]float64
		for k := 0; k < 3; k++ {
			a, b, c := p[k], p[(k+1)%3], p[(k+2)%3]
			l[k] = dist(a, b)
			u, v := b.Sub(a), c.Sub(a)
			ang := math.Acos(math.Max(-1, math.Min(1, (u.X*v.X+u.Y*v.Y)/(u.Norm()*v.Norm())))) * 180 / math.Pi
			minA = math.Min(minA, ang)
		}
		area := triArea(p[0], p[1], p[2])
		per := l[0] + l[1] + l[2]
		inr := 2 * area / per
		asp := math.Max(l[0], math.Max(l[1], l[2])) / (2 * math.Sqrt(3) * inr)
		q.MinAngle = math.Min(q.MinAngle, minA)
		q.MeanMinAngle += minA
		q.MaxAspect = math.Max(q.MaxAspect, asp)
		q.MinArea = math.Min(q.MinArea, area)
		q.MaxArea = math.Max(q.MaxArea, area)
	}
	if len(m.Tris) > 0 {
		q.MeanMinAngle /= float64(len(m.Tris))
	}
	return q
}

// Locate finds the triangle containing p and its barycentric coordinates.
func (m *Mesh) Locate(p Pt) (int, [3]float64, bool) {
	for e, t := range m.Tris {
		a, b, c := m.Nodes[t[0]], m.Nodes[t[1]], m.Nodes[t[2]]
		A := triArea(a, b, c)
		l0 := triArea(p, b, c) / A
		l1 := triArea(a, p, c) / A
		l2 := 1 - l0 - l1
		const eps = -1e-9
		if l0 >= eps && l1 >= eps && l2 >= eps {
			return e, [3]float64{l0, l1, l2}, true
		}
	}
	return -1, [3]float64{}, false
}

// EvalNodal interpolates a nodal scalar field at p.
func (m *Mesh) EvalNodal(f []float64, p Pt) (float64, bool) {
	e, l, ok := m.Locate(p)
	if !ok {
		return 0, false
	}
	t := m.Tris[e]
	return l[0]*f[t[0]] + l[1]*f[t[1]] + l[2]*f[t[2]], true
}

// gradeToBoundary limits the size field so that elements cannot be much larger than
// the nearby boundary segments (otherwise short polygon edges next to a coarse
// interior produce slivers). Growth away from a segment is bounded by gradation 0.5.
func gradeToBoundary(d *Domain, size SizeFn) SizeFn {
	type seg struct {
		a, b Pt
		l    float64
	}
	var segs []seg
	add := func(r []Pt) {
		for i := range r {
			a, b := r[i], r[(i+1)%len(r)]
			segs = append(segs, seg{a, b, dist(a, b)})
		}
	}
	add(d.Outer)
	for _, h := range d.Holes {
		add(h)
	}
	const g = 0.5
	return func(p Pt) float64 {
		s := size(p)
		for _, sg := range segs {
			if sg.l >= s {
				continue
			}
			// cheap reject: distance lower bound via bounding box
			if v := sg.l + g*segDist(p, sg.a, sg.b); v < s {
				s = v
			}
		}
		return s
	}
}

// checkCoarse refuses element sizes so large the domain would be a handful of triangles.
func checkCoarse(d *Domain, size SizeFn) error {
	lo, hi := d.BBox()
	mid := Pt{(lo.X + hi.X) / 2, (lo.Y + hi.Y) / 2}
	narrow := math.Min(hi.X-lo.X, hi.Y-lo.Y)
	if s := size(mid); s > narrow {
		return fmt.Errorf("element size %.3g exceeds the domain's smaller extent %.3g: use a smaller h", s, narrow)
	}
	return nil
}

// MeanNodal is the area-weighted mean of a P1 nodal field over the mesh.
func (m *Mesh) MeanNodal(f []float64) float64 {
	num, den := 0.0, 0.0
	for e, t := range m.Tris {
		a, _, _ := m.elemGeom(e)
		num += a * (f[t[0]] + f[t[1]] + f[t[2]]) / 3
		den += a
	}
	return num / den
}

// candidates generates hex-lattice candidate points inside d whose spacing follows the
// size field, using a quadtree so that fine regions do not force a fine global lattice.
func candidates(d *Domain, size SizeFn, lo, hi Pt) ([]Pt, error) {
	const maxCand = 6000000
	var out []Pt
	side := math.Max(hi.X-lo.X, hi.Y-lo.Y)
	var rec func(x0, y0, w float64) error
	rec = func(x0, y0, w float64) error {
		c := Pt{x0 + w/2, y0 + w/2}
		if !d.Inside(c) && d.BoundaryDist(c) > 0.75*w {
			return nil
		}
		s := math.Inf(1)
		for _, fx := range []float64{0, 0.5, 1} {
			for _, fy := range []float64{0, 0.5, 1} {
				s = math.Min(s, size(Pt{x0 + fx*w, y0 + fy*w}))
			}
		}
		if w > 3*s {
			h := w / 2
			for _, dx := range []float64{0, h} {
				for _, dy := range []float64{0, h} {
					if err := rec(x0+dx, y0+dy, h); err != nil {
						return err
					}
				}
			}
			return nil
		}
		step := 0.45 * s
		row := 0
		for y := y0 + step/2; y < y0+w; y += step * math.Sqrt(3) / 2 {
			off := 0.0
			if row%2 == 1 {
				off = step / 2
			}
			for x := x0 + step/2 + off; x < x0+w; x += step {
				if p := (Pt{x, y}); d.Inside(p) {
					out = append(out, p)
					if len(out) > maxCand {
						return errors.New("size field too fine for the domain extent (more than 6M candidate points)")
					}
				}
			}
			row++
		}
		return nil
	}
	if err := rec(lo.X, lo.Y, side); err != nil {
		return nil, err
	}
	return out, nil
}

// kdTree is an insertion-only 2-d tree (balanced in expectation for random insertion order).
type kdTree struct {
	pts         []Pt
	left, right []int32
	axis        []uint8
}

func (t *kdTree) insert(p Pt) {
	idx := int32(len(t.pts))
	t.pts = append(t.pts, p)
	t.left = append(t.left, -1)
	t.right = append(t.right, -1)
	t.axis = append(t.axis, 0)
	if idx == 0 {
		return
	}
	cur := int32(0)
	for {
		ax := t.axis[cur]
		var goLeft bool
		if ax == 0 {
			goLeft = p.X < t.pts[cur].X
		} else {
			goLeft = p.Y < t.pts[cur].Y
		}
		next := &t.right[cur]
		if goLeft {
			next = &t.left[cur]
		}
		if *next < 0 {
			*next = idx
			t.axis[idx] = 1 - ax
			return
		}
		cur = *next
	}
}

func (t *kdTree) anyWithin(p Pt, r float64) bool {
	if len(t.pts) == 0 {
		return false
	}
	var rec func(n int32) bool
	rec = func(n int32) bool {
		q := t.pts[n]
		if dist(p, q) < r {
			return true
		}
		var d float64
		if t.axis[n] == 0 {
			d = p.X - q.X
		} else {
			d = p.Y - q.Y
		}
		first, second := t.left[n], t.right[n]
		if d >= 0 {
			first, second = second, first
		}
		if first >= 0 && rec(first) {
			return true
		}
		if second >= 0 && math.Abs(d) < r && rec(second) {
			return true
		}
		return false
	}
	return rec(0)
}
