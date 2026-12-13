// Package board is Viaduct's design model: outline, rules, parts placed from
// footprints, pads in absolute coordinates, nets, and (optionally) routed
// copper. It also parses and writes the .vd board language.
package board

import (
	"fmt"
	"math"
	"sort"

	"viaduct/geom"
)

// Rules are the manufacturing design rules, in millimetres.
type Rules struct {
	Track     float64 // track width
	Clearance float64 // copper-to-copper clearance
	Via       float64 // via pad diameter
	Drill     float64 // via drill diameter
	Edge      float64 // copper-to-board-edge clearance
	Ring      float64 // minimum annular ring
	Grid      float64 // routing grid pitch (0 = track+clearance)
}

// DefaultRules are typical hobby-fab rules.
func DefaultRules() Rules {
	return Rules{Track: 0.25, Clearance: 0.2, Via: 0.6, Drill: 0.3, Edge: 0.4, Ring: 0.1}
}

// Pitch returns the effective routing grid pitch.
func (r Rules) Pitch() float64 {
	if r.Grid > 0 {
		return r.Grid
	}
	return r.Track + r.Clearance
}

// PadShape is the outline of a pad.
type PadShape uint8

const (
	ShapeRect PadShape = iota
	ShapeCircle
	ShapeOval
)

func (s PadShape) String() string { return [...]string{"rect", "circle", "oval"}[s] }

// PadDef is a pad within a footprint (relative coordinates, unrotated).
type PadDef struct {
	Name  string
	Shape PadShape
	X, Y  float64
	W, H  float64
	Drill float64 // 0 = surface mount (top layer)
}

// Footprint is a named set of pads.
type Footprint struct {
	Name   string
	Pads   []PadDef
	Custom bool // defined in the board file (written back out by Write)
}

// Pad is a placed pad.
type Pad struct {
	Part  *Part
	Def   PadDef
	Pos   geom.Pt
	W, H  float64 // after rotation
	Net   int     // index into Board.Nets, -1 if unconnected
	Index int     // index into Board.Pads
}

// TH reports whether the pad is plated through-hole (present on every layer).
func (p *Pad) TH() bool { return p.Def.Drill > 0 }

// OnLayer reports whether the pad has copper on layer l.
func (p *Pad) OnLayer(l int) bool { return p.TH() || l == 0 }

// Copper returns the pad's copper shape.
func (p *Pad) Copper() geom.Shape {
	switch p.Def.Shape {
	case ShapeCircle:
		return geom.Disc(p.Pos, math.Min(p.W, p.H)/2)
	case ShapeOval:
		return geom.Oval(p.Pos, p.W, p.H)
	}
	return geom.Box(p.Pos, p.W, p.H)
}

// Name returns REF.PIN.
func (p *Pad) Name() string { return p.Part.Ref + "." + p.Def.Name }

// Part is a placed component.
type Part struct {
	Ref   string
	FP    *Footprint
	X, Y  float64
	Rot   int // 0, 90, 180, 270
	Fixed bool
	Pads  []*Pad
	Line  int
}

// Net is a set of pads to connect.
type Net struct {
	Name string
	Pads []*Pad
	Line int
}

// Track is a routed copper segment.
type Track struct {
	Layer int
	A, B  geom.Pt
	Width float64
	Net   int
}

// Via is a plated hole connecting all layers.
type Via struct {
	Pos   geom.Pt
	Dia   float64
	Drill float64
	Net   int
}

// Board is a complete design.
type Board struct {
	W, H       float64
	Layers     int
	Rules      Rules
	Footprints map[string]*Footprint
	Parts      []*Part
	Nets       []*Net
	Pads       []*Pad
	Tracks     []Track
	Vias       []Via
}

// rotate rotates (x,y) by rot degrees counter-clockwise (multiples of 90).
func rotate(x, y float64, rot int) (float64, float64) {
	switch rot {
	case 90:
		return -y, x
	case 180:
		return -x, -y
	case 270:
		return y, -x
	}
	return x, y
}

// Place (re)computes absolute pad positions for a part.
func (pt *Part) Place() {
	for i, d := range pt.FP.Pads {
		x, y := rotate(d.X, d.Y, pt.Rot)
		w, h := d.W, d.H
		if pt.Rot == 90 || pt.Rot == 270 {
			w, h = h, w
		}
		p := pt.Pads[i]
		p.Pos = geom.Pt{X: pt.X + x, Y: pt.Y + y}
		p.W, p.H = w, h
	}
}

// Courtyard returns the part's pad bounding box grown by margin.
func (pt *Part) Courtyard(margin float64) (geom.Pt, geom.Pt) {
	mn := geom.Pt{X: math.Inf(1), Y: math.Inf(1)}
	mx := geom.Pt{X: math.Inf(-1), Y: math.Inf(-1)}
	for _, p := range pt.Pads {
		a, b := p.Copper().BBox()
		mn.X, mn.Y = math.Min(mn.X, a.X), math.Min(mn.Y, a.Y)
		mx.X, mx.Y = math.Max(mx.X, b.X), math.Max(mx.Y, b.Y)
	}
	return geom.Pt{X: mn.X - margin, Y: mn.Y - margin}, geom.Pt{X: mx.X + margin, Y: mx.Y + margin}
}

// PadByName finds REF.PIN.
func (b *Board) PadByName(ref, pin string) (*Pad, error) {
	for _, pt := range b.Parts {
		if pt.Ref == ref {
			for _, p := range pt.Pads {
				if p.Def.Name == pin {
					return p, nil
				}
			}
			names := make([]string, 0, len(pt.Pads))
			for _, p := range pt.Pads {
				names = append(names, p.Def.Name)
			}
			return nil, fmt.Errorf("part %s (%s) has no pin %q (pins: %s)", ref, pt.FP.Name, pin, summarize(names))
		}
	}
	return nil, fmt.Errorf("unknown part %q", ref)
}

func summarize(names []string) string {
	if len(names) <= 8 {
		return fmt.Sprint(names)
	}
	return fmt.Sprintf("%v ... %v", names[:4], names[len(names)-2:])
}

// NetIndex returns the index of the named net or -1.
func (b *Board) NetIndex(name string) int {
	for i, n := range b.Nets {
		if n.Name == name {
			return i
		}
	}
	return -1
}

// LayerName returns a human name for layer l.
func (b *Board) LayerName(l int) string {
	if l == 0 {
		return "top"
	}
	if l == b.Layers-1 {
		return "bottom"
	}
	return fmt.Sprintf("in%d", l)
}

// RoutableNets returns indices of nets with at least two pads, in index order.
func (b *Board) RoutableNets() []int {
	var out []int
	for i, n := range b.Nets {
		if len(n.Pads) >= 2 {
			out = append(out, i)
		}
	}
	return out
}

// HPWL returns the half-perimeter wirelength of all nets.
func (b *Board) HPWL() float64 {
	t := 0.0
	for _, n := range b.Nets {
		t += NetHPWL(n)
	}
	return t
}

// NetHPWL returns the half-perimeter of a net's pad bounding box.
func NetHPWL(n *Net) float64 {
	if len(n.Pads) < 2 {
		return 0
	}
	mnx, mny, mxx, mxy := math.Inf(1), math.Inf(1), math.Inf(-1), math.Inf(-1)
	for _, p := range n.Pads {
		mnx, mny = math.Min(mnx, p.Pos.X), math.Min(mny, p.Pos.Y)
		mxx, mxy = math.Max(mxx, p.Pos.X), math.Max(mxy, p.Pos.Y)
	}
	return (mxx - mnx) + (mxy - mny)
}

// Clone deep-copies the board (parts, pads, nets, routing).
func (b *Board) Clone() *Board {
	nb := &Board{W: b.W, H: b.H, Layers: b.Layers, Rules: b.Rules, Footprints: b.Footprints}
	pmap := map[*Pad]*Pad{}
	for _, pt := range b.Parts {
		np := *pt
		np.Pads = nil
		for _, p := range pt.Pads {
			q := *p
			q.Part = &np
			np.Pads = append(np.Pads, &q)
			pmap[p] = &q
		}
		nb.Parts = append(nb.Parts, &np)
	}
	for _, p := range b.Pads {
		nb.Pads = append(nb.Pads, pmap[p])
	}
	for _, n := range b.Nets {
		nn := &Net{Name: n.Name, Line: n.Line}
		for _, p := range n.Pads {
			nn.Pads = append(nn.Pads, pmap[p])
		}
		nb.Nets = append(nb.Nets, nn)
	}
	nb.Tracks = append([]Track(nil), b.Tracks...)
	nb.Vias = append([]Via(nil), b.Vias...)
	return nb
}

// Stats summarises routed copper.
type Stats struct {
	Wirelength float64
	Vias       int
	Segments   int
	PerLayer   []float64
}

// CopperStats measures routed copper.
func (b *Board) CopperStats() Stats {
	s := Stats{PerLayer: make([]float64, b.Layers), Vias: len(b.Vias), Segments: len(b.Tracks)}
	for _, t := range b.Tracks {
		l := t.A.DistTo(t.B)
		s.Wirelength += l
		if t.Layer >= 0 && t.Layer < b.Layers {
			s.PerLayer[t.Layer] += l
		}
	}
	return s
}

// SortedFootprintNames lists the custom footprints in the board.
func (b *Board) SortedFootprintNames() []string {
	var out []string
	for k := range b.Footprints {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}
