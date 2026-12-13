package gerber

import (
	"fmt"
	"math"
	"os"
	"sort"

	"viaduct/board"
	"viaduct/geom"
)

// LVSReport compares the connectivity extracted from manufacturing files
// with the design's netlist.
type LVSReport struct {
	Islands    int      `json:"islands"`  // copper islands found (connected across layers by plated holes)
	Floating   int      `json:"floating"` // islands touching no pad
	Shapes     int      `json:"shapes"`   // copper primitives read
	Holes      int      `json:"holes"`    // drill hits read
	Problems   []string `json:"problems"` // opens, shorts, spacing, unmatched pads
	NetsOK     int      `json:"netsOk"`   // nets that are exactly one island
	NetsTotal  int      `json:"netsTotal"`
	MinSpacing float64  `json:"minSpacing"` // smallest gap between different islands (mm)
}

// OK reports whether the extracted netlist matches the design.
func (r *LVSReport) OK() bool { return len(r.Problems) == 0 }

type piece struct {
	s     geom.Shape
	layer int
}

// Extract reads the Gerber and drill files and checks them against b, using
// only b's pad list and netlist (no routed copper from the design).
func Extract(b *board.Board, files Files) (*LVSReport, error) {
	var pieces []piece
	for l, path := range files.Copper {
		f, err := os.Open(path)
		if err != nil {
			return nil, err
		}
		lay, err := ReadGerber(f)
		f.Close()
		if err != nil {
			return nil, fmt.Errorf("%s: %w", path, err)
		}
		for _, s := range lay.Shapes {
			pieces = append(pieces, piece{s, l})
		}
	}
	df, err := os.Open(files.Drill)
	if err != nil {
		return nil, err
	}
	holes, err := ReadDrill(df)
	df.Close()
	if err != nil {
		return nil, fmt.Errorf("%s: %w", files.Drill, err)
	}
	rep := &LVSReport{Shapes: len(pieces), Holes: len(holes), MinSpacing: math.Inf(1), Problems: []string{}}
	const tol = 1e-5

	parent := make([]int, len(pieces))
	for i := range parent {
		parent[i] = i
	}
	var find func(int) int
	find = func(x int) int {
		for parent[x] != x {
			parent[x] = parent[parent[x]]
			x = parent[x]
		}
		return x
	}
	union := func(a, c int) { parent[find(a)] = find(c) }

	// Spatial hash, boxes grown by the clearance so close pairs share a cell.
	cell := math.Max(2, 4*b.Rules.Clearance)
	grow := b.Rules.Clearance + tol
	buckets := map[[3]int][]int{}
	for i, p := range pieces {
		mn, mx := p.s.BBox()
		for x := int(math.Floor((mn.X - grow) / cell)); x <= int(math.Floor((mx.X+grow)/cell)); x++ {
			for y := int(math.Floor((mn.Y - grow) / cell)); y <= int(math.Floor((mx.Y+grow)/cell)); y++ {
				k := [3]int{p.layer, x, y}
				buckets[k] = append(buckets[k], i)
			}
		}
	}
	type pair struct{ a, c int }
	var near []pair
	seen := map[pair]bool{}
	for _, list := range buckets {
		for i := 0; i < len(list); i++ {
			for j := i + 1; j < len(list); j++ {
				a, c := list[i], list[j]
				if a > c {
					a, c = c, a
				}
				if seen[pair{a, c}] {
					continue
				}
				seen[pair{a, c}] = true
				d := geom.Dist(pieces[a].s, pieces[c].s)
				if d <= tol {
					union(a, c)
				} else if d < b.Rules.Clearance+1 {
					near = append(near, pair{a, c})
				}
			}
		}
	}
	// Plated holes connect every layer's copper that surrounds them.
	for _, h := range holes {
		first := -1
		for l := 0; l < len(files.Copper); l++ {
			for _, i := range buckets[[3]int{l, int(math.Floor(h.P.X / cell)), int(math.Floor(h.P.Y / cell))}] {
				if surrounds(pieces[i].s, h.P, h.Dia/2) {
					if first < 0 {
						first = i
					} else {
						union(first, i)
					}
				}
			}
		}
		if first < 0 {
			rep.Problems = append(rep.Problems, fmt.Sprintf("drill hit at (%.3f, %.3f) is not surrounded by copper", h.P.X, h.P.Y))
		}
	}
	// Spacing between different islands.
	for _, pr := range near {
		if find(pr.a) == find(pr.c) {
			continue
		}
		d := geom.Dist(pieces[pr.a].s, pieces[pr.c].s)
		if d < rep.MinSpacing {
			rep.MinSpacing = d
		}
		if d < b.Rules.Clearance-tol {
			mn, _ := pieces[pr.a].s.BBox()
			rep.Problems = append(rep.Problems, fmt.Sprintf("islands only %.3f mm apart on layer %d near (%.2f, %.2f)", d, pieces[pr.a].layer+1, mn.X, mn.Y))
		}
	}
	// Map design pads to islands: the island whose layer-1 copper covers the pad centre.
	islandNet := map[int]int{}
	islandPads := map[int][]string{}
	padIsland := map[int]int{}
	shorted := map[[2]int]bool{}
	for _, p := range b.Pads {
		c := geom.Pt{X: p.Pos.X, Y: b.H - p.Pos.Y}
		found := -1
		k := [3]int{0, int(math.Floor(c.X / cell)), int(math.Floor(c.Y / cell))}
		for _, i := range buckets[k] {
			if geom.DistPoint(c, pieces[i].s) <= tol {
				found = find(i)
				break
			}
		}
		if found < 0 {
			rep.Problems = append(rep.Problems, fmt.Sprintf("pad %s has no copper in the Gerber", p.Name()))
			continue
		}
		padIsland[p.Index] = found
		islandPads[found] = append(islandPads[found], p.Name())
		if p.Net < 0 {
			continue
		}
		if other, ok := islandNet[found]; ok && other != p.Net {
			k := [2]int{min(other, p.Net), max(other, p.Net)}
			if !shorted[k] {
				shorted[k] = true
				rep.Problems = append(rep.Problems, fmt.Sprintf("short: nets %s and %s are one copper island", b.Nets[k[0]].Name, b.Nets[k[1]].Name))
			}
		} else {
			islandNet[found] = p.Net
		}
	}
	for _, n := range b.Nets {
		if len(n.Pads) < 2 {
			continue
		}
		rep.NetsTotal++
		isl := map[int]bool{}
		for _, p := range n.Pads {
			if i, ok := padIsland[p.Index]; ok {
				isl[i] = true
			}
		}
		if len(isl) == 1 {
			rep.NetsOK++
		} else {
			rep.Problems = append(rep.Problems, fmt.Sprintf("open: net %s spans %d islands", n.Name, len(isl)))
		}
	}
	roots := map[int]bool{}
	for i := range pieces {
		roots[find(i)] = true
	}
	rep.Islands = len(roots)
	for r := range roots {
		if len(islandPads[r]) == 0 {
			rep.Floating++
		}
	}
	if math.IsInf(rep.MinSpacing, 1) {
		rep.MinSpacing = 0
	}
	sort.Strings(rep.Problems)
	return rep, nil
}

// surrounds reports whether copper s contains the whole disc of radius r at p
// (the plated barrel of a hole), i.e. the hole really lands in that copper.
func surrounds(s geom.Shape, p geom.Pt, r float64) bool {
	const tol = 1e-5
	if s.Kind == geom.Rect {
		return p.X-r >= s.Min.X-tol && p.X+r <= s.Max.X+tol && p.Y-r >= s.Min.Y-tol && p.Y+r <= s.Max.Y+tol
	}
	return geom.PointSeg(p, s.A, s.B)+r <= s.R+tol
}
