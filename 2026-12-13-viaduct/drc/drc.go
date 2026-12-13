// Package drc is Viaduct's independent design-rule checker. It never looks at
// the routing grid: it checks exact copper geometry (stadiums and rectangles
// in millimetres) against the rules, and derives connectivity from copper
// overlap alone.
package drc

import (
	"fmt"
	"math"
	"sort"

	"viaduct/board"
	"viaduct/geom"
)

// Kinds of violation.
const (
	Short     = "short"
	Clearance = "clearance"
	Open      = "open"
	EdgeClr   = "edge-clearance"
	Width     = "track-width"
	Ring      = "annular-ring"
	HoleClr   = "hole-clearance"
	BadLayer  = "bad-layer"
	Dangling  = "dangling" // warning
	OffBoard  = "off-board"
	NoNetCu   = "unassigned-copper"
)

// Violation is one problem, located at a point.
type Violation struct {
	Kind    string  `json:"kind"`
	Warning bool    `json:"warning"`
	Layer   int     `json:"layer"` // -1 = all / n.a.
	X       float64 `json:"x"`
	Y       float64 `json:"y"`
	Msg     string  `json:"msg"`
}

// Report is the result of a check.
type Report struct {
	Violations []Violation `json:"violations"`
	Errors     int         `json:"errors"`
	Warnings   int         `json:"warnings"`
	Nets       int         `json:"nets"`      // routable nets
	Connected  int         `json:"connected"` // routable nets fully connected
	Items      int         `json:"items"`     // copper items checked
	Pairs      int         `json:"pairs"`     // candidate pairs tested
}

// OK reports whether the board has no errors (warnings allowed).
func (r *Report) OK() bool { return r.Errors == 0 }

// Item is one piece of copper.
type Item struct {
	Shape  geom.Shape
	Layers uint32 // bit mask
	Net    int
	Kind   string // pad, track, via
	Name   string
	Hole   float64 // drill diameter, 0 if none
	Center geom.Pt
	Pad    int // pad index or -1
}

func layerMask(l int) uint32 { return 1 << uint(l) }

// Items extracts every copper item from a board.
func Items(b *board.Board) []Item {
	all := uint32(1)<<uint(b.Layers) - 1
	var out []Item
	for _, p := range b.Pads {
		m := layerMask(0)
		if p.TH() {
			m = all
		}
		out = append(out, Item{Shape: p.Copper(), Layers: m, Net: p.Net, Kind: "pad", Name: p.Name(), Hole: p.Def.Drill, Center: p.Pos, Pad: p.Index})
	}
	for i, t := range b.Tracks {
		out = append(out, Item{Shape: geom.Seg(t.A, t.B, t.Width), Layers: layerMask(t.Layer), Net: t.Net, Kind: "track", Name: fmt.Sprintf("track#%d", i), Center: t.A, Pad: -1})
	}
	for i, v := range b.Vias {
		out = append(out, Item{Shape: geom.Disc(v.Pos, v.Dia/2), Layers: all, Net: v.Net, Kind: "via", Name: fmt.Sprintf("via#%d", i), Hole: v.Drill, Center: v.Pos, Pad: -1})
	}
	return out
}

type dsu []int

func (d dsu) find(x int) int {
	for d[x] != x {
		d[x] = d[d[x]]
		x = d[x]
	}
	return x
}
func (d dsu) union(a, b int) { d[d.find(a)] = d.find(b) }

// spatial hash over item bounding boxes
type hash struct {
	size float64
	m    map[[2]int][]int
}

func (h *hash) add(i int, mn, mx geom.Pt) {
	for x := int(math.Floor(mn.X / h.size)); x <= int(math.Floor(mx.X/h.size)); x++ {
		for y := int(math.Floor(mn.Y / h.size)); y <= int(math.Floor(mx.Y/h.size)); y++ {
			h.m[[2]int{x, y}] = append(h.m[[2]int{x, y}], i)
		}
	}
}

func lowestLayer(m uint32) int {
	for l := 0; l < 32; l++ {
		if m&(1<<uint(l)) != 0 {
			return l
		}
	}
	return -1
}

// Check runs every rule on the board.
func Check(b *board.Board) *Report {
	rep := &Report{Violations: []Violation{}}
	items := Items(b)
	rep.Items = len(items)
	r := b.Rules
	tol := tolerance
	add := func(v Violation) {
		if v.Warning {
			rep.Warnings++
		} else {
			rep.Errors++
		}
		rep.Violations = append(rep.Violations, v)
	}
	netName := func(n int) string {
		if n >= 0 && n < len(b.Nets) {
			return b.Nets[n].Name
		}
		return "(no net)"
	}

	// Per-item rules.
	for _, t := range b.Tracks {
		mid := geom.Pt{X: (t.A.X + t.B.X) / 2, Y: (t.A.Y + t.B.Y) / 2}
		if t.Layer < 0 || t.Layer >= b.Layers {
			add(Violation{Kind: BadLayer, Layer: t.Layer, X: mid.X, Y: mid.Y, Msg: fmt.Sprintf("track of net %s on layer %d, board has %d layers", netName(t.Net), t.Layer, b.Layers)})
		}
		if t.Width < r.Track-tol {
			add(Violation{Kind: Width, Layer: t.Layer, X: mid.X, Y: mid.Y, Msg: fmt.Sprintf("track width %.3f < minimum %.3f (net %s)", t.Width, r.Track, netName(t.Net))})
		}
		if t.Net < 0 {
			add(Violation{Kind: NoNetCu, Layer: t.Layer, X: mid.X, Y: mid.Y, Msg: "track belongs to no net"})
		}
	}
	for _, v := range b.Vias {
		if (v.Dia-v.Drill)/2 < r.Ring-tol {
			add(Violation{Kind: Ring, Layer: -1, X: v.Pos.X, Y: v.Pos.Y, Msg: fmt.Sprintf("via annular ring %.3f < %.3f", (v.Dia-v.Drill)/2, r.Ring)})
		}
		if v.Net < 0 {
			add(Violation{Kind: NoNetCu, Layer: -1, X: v.Pos.X, Y: v.Pos.Y, Msg: "via belongs to no net"})
		}
	}
	for _, it := range items {
		mn, mx := it.Shape.BBox()
		if mn.X < -tol || mn.Y < -tol || mx.X > b.W+tol || mx.Y > b.H+tol {
			add(Violation{Kind: OffBoard, Layer: lowestLayer(it.Layers), X: it.Center.X, Y: it.Center.Y, Msg: fmt.Sprintf("%s (net %s) extends beyond the board outline", it.Name, netName(it.Net))})
			continue
		}
		d := math.Min(math.Min(mn.X, mn.Y), math.Min(b.W-mx.X, b.H-mx.Y))
		if it.Kind == "pad" && d < r.Edge-tol {
			add(Violation{Kind: EdgeClr, Warning: true, Layer: lowestLayer(it.Layers), X: it.Center.X, Y: it.Center.Y, Msg: fmt.Sprintf("pad %s is %.3f from the board edge (< %.3f): move the part", it.Name, d, r.Edge)})
		} else if it.Kind != "pad" && d < r.Edge-tol {
			add(Violation{Kind: EdgeClr, Layer: lowestLayer(it.Layers), X: it.Center.X, Y: it.Center.Y, Msg: fmt.Sprintf("%s (net %s) is %.3f from the board edge (< %.3f)", it.Name, netName(it.Net), d, r.Edge)})
		}
	}

	// Pairwise rules via a spatial hash.
	h := &hash{size: math.Max(2, 4*r.Clearance), m: map[[2]int][]int{}}
	// Boxes are inflated by the clearance so that any two items closer than
	// the clearance are guaranteed to share at least one hash cell.
	infl := r.Clearance + tol
	for i, it := range items {
		mn, mx := it.Shape.BBox()
		h.add(i, geom.Pt{X: mn.X - infl, Y: mn.Y - infl}, geom.Pt{X: mx.X + infl, Y: mx.Y + infl})
	}
	d := make(dsu, len(items))
	for i := range d {
		d[i] = i
	}
	seen := map[[2]int]bool{}
	reach := r.Clearance + tol
	for _, cell := range h.m {
		for x := 0; x < len(cell); x++ {
			for y := x + 1; y < len(cell); y++ {
				i, j := cell[x], cell[y]
				if i > j {
					i, j = j, i
				}
				if seen[[2]int{i, j}] {
					continue
				}
				seen[[2]int{i, j}] = true
				a, c := items[i], items[j]
				amn, amx := a.Shape.BBox()
				cmn, cmx := c.Shape.BBox()
				if geom.RectRect(amn, amx, cmn, cmx) > reach && (a.Hole == 0 || c.Hole == 0) {
					continue
				}
				rep.Pairs++
				// Drill-to-drill applies regardless of layers or nets.
				if a.Hole > 0 && c.Hole > 0 {
					hd := a.Center.DistTo(c.Center) - a.Hole/2 - c.Hole/2
					if hd < r.Clearance-tol {
						add(Violation{Kind: HoleClr, Layer: -1, X: (a.Center.X + c.Center.X) / 2, Y: (a.Center.Y + c.Center.Y) / 2,
							Msg: fmt.Sprintf("drill holes of %s and %s are %.3f apart (< %.3f)", a.Name, c.Name, hd, r.Clearance)})
					}
				}
				common := a.Layers & c.Layers
				if common == 0 {
					continue
				}
				dist := geom.Dist(a.Shape, c.Shape)
				sameNet := a.Net >= 0 && a.Net == c.Net
				if sameNet {
					if dist <= tol {
						d.union(i, j)
					}
					continue
				}
				px, py := closest(a, c)
				l := lowestLayer(common)
				if dist <= tol {
					add(Violation{Kind: Short, Layer: l, X: px, Y: py,
						Msg: fmt.Sprintf("%s (net %s) touches %s (net %s) on %s", a.Name, netName(a.Net), c.Name, netName(c.Net), b.LayerName(l))})
				} else if dist < r.Clearance-tol {
					add(Violation{Kind: Clearance, Layer: l, X: px, Y: py,
						Msg: fmt.Sprintf("%s (net %s) is %.3f from %s (net %s) on %s (< %.3f)", a.Name, netName(a.Net), dist, c.Name, netName(c.Net), b.LayerName(l), r.Clearance)})
				}
			}
		}
	}

	// Connectivity.
	padItem := map[int]int{}
	for i, it := range items {
		if it.Pad >= 0 {
			padItem[it.Pad] = i
		}
	}
	for _, n := range b.Nets {
		if len(n.Pads) < 2 {
			continue
		}
		rep.Nets++
		groups := map[int][]string{}
		for _, p := range n.Pads {
			root := d.find(padItem[p.Index])
			groups[root] = append(groups[root], p.Name())
		}
		if len(groups) == 1 {
			rep.Connected++
			continue
		}
		var parts []string
		for _, g := range groups {
			sort.Strings(g)
			parts = append(parts, fmt.Sprint(g))
		}
		sort.Strings(parts)
		p0 := n.Pads[0].Pos
		add(Violation{Kind: Open, Layer: -1, X: p0.X, Y: p0.Y, Msg: fmt.Sprintf("net %s is split into %d islands: %v", n.Name, len(groups), parts)})
	}

	// Dangling track ends: an end cap touching no other same-net copper.
	for i, it := range items {
		if it.Kind != "track" || it.Net < 0 {
			continue
		}
		t := b.Tracks[i-len(b.Pads)]
		for _, e := range []geom.Pt{t.A, t.B} {
			touch := false
			for _, j := range h.near(e, t.Width/2+tol) {
				if j == i || items[j].Net != it.Net || items[j].Layers&it.Layers == 0 {
					continue
				}
				if geom.Dist(geom.Disc(e, t.Width/2), items[j].Shape) <= tol {
					touch = true
					break
				}
			}
			if !touch {
				add(Violation{Kind: Dangling, Warning: true, Layer: t.Layer, X: e.X, Y: e.Y, Msg: fmt.Sprintf("track end of net %s connects to nothing", netName(t.Net))})
			}
			if t.A == t.B {
				break
			}
		}
	}

	sort.SliceStable(rep.Violations, func(i, j int) bool {
		if rep.Violations[i].Warning != rep.Violations[j].Warning {
			return !rep.Violations[i].Warning
		}
		return rep.Violations[i].Kind < rep.Violations[j].Kind
	})
	return rep
}

// near returns items whose (inflated) boxes touch the square of half-size r around p.
func (h *hash) near(p geom.Pt, r float64) []int {
	var out []int
	seen := map[int]bool{}
	for x := int(math.Floor((p.X - r) / h.size)); x <= int(math.Floor((p.X+r)/h.size)); x++ {
		for y := int(math.Floor((p.Y - r) / h.size)); y <= int(math.Floor((p.Y+r)/h.size)); y++ {
			for _, i := range h.m[[2]int{x, y}] {
				if !seen[i] {
					seen[i] = true
					out = append(out, i)
				}
			}
		}
	}
	return out
}

// closest returns an approximate location between two items for reporting.
func closest(a, c Item) (float64, float64) {
	amn, amx := a.Shape.BBox()
	cmn, cmx := c.Shape.BBox()
	x := (math.Max(amn.X, cmn.X) + math.Min(amx.X, cmx.X)) / 2
	y := (math.Max(amn.Y, cmn.Y) + math.Min(amx.Y, cmx.Y)) / 2
	return x, y
}

// tolerance absorbs floating-point noise (10 nm, far below fab resolution).
const tolerance = 1e-5
