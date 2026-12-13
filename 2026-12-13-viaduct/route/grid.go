// Package route is Viaduct's autorouter: a multi-layer grid A* maze router
// driven by PathFinder negotiated congestion.
package route

import (
	"fmt"
	"math"

	"viaduct/board"
	"viaduct/geom"
)

// Owner values for the fixed-obstacle maps.
const (
	Free    int32 = -1 // usable by every net
	Blocked int32 = -2 // usable by no net
)

func combine(a, b int32) int32 {
	switch {
	case a == Free:
		return b
	case b == Free || a == b:
		return a
	}
	return Blocked
}

const eps = 1e-6

// Grid is the routing graph: W x H cells per layer, centred at
// (X0 + i*Pitch, Y0 + j*Pitch), plus fixed-obstacle owner maps.
type Grid struct {
	W, H, L   int
	N         int // W*H
	Pitch     float64
	X0, Y0    float64
	CellOwner [][]int32 // per layer: may a track centre sit here?
	HEdge     [][]int32 // per layer: may a track run from c to c+1?
	VEdge     [][]int32 // per layer: may a track run from c to c+W?
	ViaOwner  []int32   // may a via sit here?
	Terms     [][]int32 // per pad: terminal nodes (l*N + c)

	ttOff, tvOff, vvOff []off // conflict neighbourhoods
	holeOff             []off // same-net via drill spacing
}

type off struct{ dx, dy int }

// Center returns the millimetre position of cell c.
func (g *Grid) Center(c int) geom.Pt {
	return geom.Pt{X: g.X0 + float64(c%g.W)*g.Pitch, Y: g.Y0 + float64(c/g.W)*g.Pitch}
}

// MaxNodes bounds grid size (cells x layers) to keep memory sane.
const MaxNodes = 6_000_000

func offsets(radius, pitch float64) []off {
	var out []off
	k := int(math.Ceil(radius/pitch)) + 1
	for dy := -k; dy <= k; dy++ {
		for dx := -k; dx <= k; dx++ {
			if math.Hypot(float64(dx), float64(dy))*pitch < radius-eps {
				out = append(out, off{dx, dy})
			}
		}
	}
	return out
}

// padBuckets is a coarse spatial index of pads.
type padBuckets struct {
	size float64
	m    map[[2]int][]*board.Pad
}

func newPadBuckets(pads []*board.Pad, size float64) *padBuckets {
	pb := &padBuckets{size: size, m: map[[2]int][]*board.Pad{}}
	for _, p := range pads {
		mn, mx := p.Copper().BBox()
		for bx := int(math.Floor(mn.X / size)); bx <= int(math.Floor(mx.X/size)); bx++ {
			for by := int(math.Floor(mn.Y / size)); by <= int(math.Floor(mx.Y/size)); by++ {
				pb.m[[2]int{bx, by}] = append(pb.m[[2]int{bx, by}], p)
			}
		}
	}
	return pb
}

// near returns pads whose bounding boxes may lie within r of p.
func (pb *padBuckets) near(p geom.Pt, r float64) []*board.Pad {
	var out []*board.Pad
	seen := map[*board.Pad]bool{}
	for bx := int(math.Floor((p.X - r) / pb.size)); bx <= int(math.Floor((p.X+r)/pb.size)); bx++ {
		for by := int(math.Floor((p.Y - r) / pb.size)); by <= int(math.Floor((p.Y+r)/pb.size)); by++ {
			for _, q := range pb.m[[2]int{bx, by}] {
				if !seen[q] {
					seen[q] = true
					out = append(out, q)
				}
			}
		}
	}
	return out
}

func padOwner(p *board.Pad) int32 {
	if p.Net < 0 {
		return Blocked
	}
	return int32(p.Net)
}

// alignScore counts pads that get at least one legal terminal cell for a grid
// origin, so the grid can be shifted to suit the footprints on the board.
func alignScore(b *board.Board, pb *padBuckets, pitch, x0, y0 float64) (int, int) {
	tw := b.Rules.Track
	kt := tw/2 + b.Rules.Clearance
	reach, total := 0, 0
	for _, p := range b.Pads {
		if p.Net < 0 {
			continue
		}
		cop := p.Copper()
		mn, mx := cop.BBox()
		got := 0
		for j := int(math.Ceil((mn.Y - tw/2 - y0) / pitch)); float64(j)*pitch+y0 <= mx.Y+tw/2; j++ {
			for i := int(math.Ceil((mn.X - tw/2 - x0) / pitch)); float64(i)*pitch+x0 <= mx.X+tw/2; i++ {
				c := geom.Pt{X: x0 + float64(i)*pitch, Y: y0 + float64(j)*pitch}
				if geom.DistPoint(c, cop) >= tw/2-eps {
					continue
				}
				ok := true
				for _, q := range pb.near(c, kt+3) {
					if q.Net != p.Net && geom.DistPoint(c, q.Copper()) < kt-eps {
						ok = false
						break
					}
				}
				if ok {
					got++
				}
			}
		}
		if got > 0 {
			reach++
		}
		if got > 4 {
			got = 4
		}
		total += got
	}
	return reach, total
}

// BuildGrid constructs the routing grid and its fixed-obstacle maps.
func BuildGrid(b *board.Board) (*Grid, error) {
	r := b.Rules
	pitch := r.Pitch()
	tw, clr := r.Track, r.Clearance
	viaR := r.Via / 2
	pb := newPadBuckets(b.Pads, 4)

	// Choose the grid origin (within one pitch) that reaches the most pads.
	bestX, bestY, bestR, bestT := 0.0, 0.0, -1, -1
	const steps = 8
	for ky := 0; ky < steps; ky++ {
		for kx := 0; kx < steps; kx++ {
			x0, y0 := float64(kx)*pitch/steps, float64(ky)*pitch/steps
			rc, tc := alignScore(b, pb, pitch, x0, y0)
			if rc > bestR || (rc == bestR && tc > bestT) {
				bestX, bestY, bestR, bestT = x0, y0, rc, tc
			}
		}
	}
	g := &Grid{Pitch: pitch, X0: bestX, Y0: bestY, L: b.Layers}
	g.W = int(math.Floor((b.W-g.X0)/pitch)) + 1
	g.H = int(math.Floor((b.H-g.Y0)/pitch)) + 1
	g.N = g.W * g.H
	if g.N*g.L > MaxNodes {
		return nil, fmt.Errorf("routing grid %dx%dx%d is too large (limit %d nodes); use a coarser 'grid' rule or a smaller board", g.W, g.H, g.L, MaxNodes)
	}
	g.ttOff = offsets(tw+clr, pitch)
	g.tvOff = offsets(viaR+tw/2+clr, pitch)
	g.vvOff = offsets(2*viaR+clr, pitch)
	g.holeOff = offsets(r.Drill+clr, pitch)

	g.CellOwner = make([][]int32, g.L)
	g.HEdge = make([][]int32, g.L)
	g.VEdge = make([][]int32, g.L)
	for l := 0; l < g.L; l++ {
		g.CellOwner[l] = filled(g.N, Free)
		g.HEdge[l] = filled(g.N, Free)
		g.VEdge[l] = filled(g.N, Free)
	}
	g.ViaOwner = filled(g.N, Free)

	// Board edge.
	for c := 0; c < g.N; c++ {
		p := g.Center(c)
		d := math.Min(math.Min(p.X, p.Y), math.Min(b.W-p.X, b.H-p.Y))
		if d < r.Edge+tw/2-eps {
			for l := 0; l < g.L; l++ {
				g.CellOwner[l][c] = Blocked
			}
		}
		if d < r.Edge+viaR-eps {
			g.ViaOwner[c] = Blocked
		}
	}
	for l := 0; l < g.L; l++ {
		for c := 0; c < g.N; c++ {
			if g.CellOwner[l][c] == Blocked {
				g.HEdge[l][c] = Blocked
				g.VEdge[l][c] = Blocked
				if c%g.W > 0 {
					g.HEdge[l][c-1] = Blocked
				}
				if c >= g.W {
					g.VEdge[l][c-g.W] = Blocked
				}
			}
		}
		for c := 0; c < g.N; c++ {
			if c%g.W == g.W-1 {
				g.HEdge[l][c] = Blocked
			}
			if c/g.W == g.H-1 {
				g.VEdge[l][c] = Blocked
			}
		}
	}

	// Pads: keepouts for tracks (cells and edges) and vias.
	for _, p := range b.Pads {
		o := padOwner(p)
		cop := p.Copper()
		mn, mx := cop.BBox()
		reach := math.Max(kt(tw, clr), viaR+clr) + pitch
		i0, i1 := g.colRange(mn.X-reach, mx.X+reach)
		j0, j1 := g.rowRange(mn.Y-reach, mx.Y+reach)
		for j := j0; j <= j1; j++ {
			for i := i0; i <= i1; i++ {
				c := j*g.W + i
				pc := g.Center(c)
				d := geom.DistPoint(pc, cop)
				if d < viaR+clr-eps {
					g.ViaOwner[c] = combine(g.ViaOwner[c], o)
				}
				if p.TH() && pc.DistTo(p.Pos) < r.Drill/2+p.Def.Drill/2+clr-eps {
					g.ViaOwner[c] = Blocked // drill-to-drill spacing, even for the same net
				}
				for l := 0; l < g.L; l++ {
					if !p.OnLayer(l) {
						continue
					}
					if d < kt(tw, clr)-eps {
						g.CellOwner[l][c] = combine(g.CellOwner[l][c], o)
					}
					if i+1 < g.W && geom.DistSeg(pc, g.Center(c+1), cop) < kt(tw, clr)-eps {
						g.HEdge[l][c] = combine(g.HEdge[l][c], o)
					}
					if j+1 < g.H && geom.DistSeg(pc, g.Center(c+g.W), cop) < kt(tw, clr)-eps {
						g.VEdge[l][c] = combine(g.VEdge[l][c], o)
					}
				}
			}
		}
	}

	// Terminals: cells whose track copper overlaps the pad, legal for its net.
	g.Terms = make([][]int32, len(b.Pads))
	for pi, p := range b.Pads {
		if p.Net < 0 {
			continue
		}
		cop := p.Copper()
		mn, mx := cop.BBox()
		i0, i1 := g.colRange(mn.X-tw, mx.X+tw)
		j0, j1 := g.rowRange(mn.Y-tw, mx.Y+tw)
		for j := j0; j <= j1; j++ {
			for i := i0; i <= i1; i++ {
				c := j*g.W + i
				if geom.DistPoint(g.Center(c), cop) >= tw/2-eps {
					continue
				}
				for l := 0; l < g.L; l++ {
					if p.OnLayer(l) && (g.CellOwner[l][c] == Free || g.CellOwner[l][c] == int32(p.Net)) {
						g.Terms[pi] = append(g.Terms[pi], int32(l*g.N+c))
					}
				}
			}
		}
	}
	return g, nil
}

func kt(tw, clr float64) float64 { return tw/2 + clr }

func filled(n int, v int32) []int32 {
	s := make([]int32, n)
	for i := range s {
		s[i] = v
	}
	return s
}

func (g *Grid) colRange(a, b float64) (int, int) {
	i0 := int(math.Floor((a - g.X0) / g.Pitch))
	i1 := int(math.Ceil((b - g.X0) / g.Pitch))
	return clampI(i0, 0, g.W-1), clampI(i1, 0, g.W-1)
}

func (g *Grid) rowRange(a, b float64) (int, int) {
	j0 := int(math.Floor((a - g.Y0) / g.Pitch))
	j1 := int(math.Ceil((b - g.Y0) / g.Pitch))
	return clampI(j0, 0, g.H-1), clampI(j1, 0, g.H-1)
}

func clampI(v, lo, hi int) int {
	if v < lo {
		return lo
	}
	if v > hi {
		return hi
	}
	return v
}

// Unreachable lists pads (in nets with 2+ pads) that have no legal terminal
// cell on the grid the router would build for this board.
func Unreachable(b *board.Board) ([]string, *Grid, error) {
	g, err := BuildGrid(b)
	if err != nil {
		return nil, nil, err
	}
	var out []string
	for _, n := range b.Nets {
		if len(n.Pads) < 2 {
			continue
		}
		for _, p := range n.Pads {
			if len(g.Terms[p.Index]) == 0 {
				out = append(out, p.Name())
			}
		}
	}
	return out, g, nil
}
