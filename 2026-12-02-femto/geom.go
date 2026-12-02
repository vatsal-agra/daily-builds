package main

import (
	"fmt"
	"math"
)

// Pt is a 2D point.
type Pt struct{ X, Y float64 }

func (a Pt) Sub(b Pt) Pt        { return Pt{a.X - b.X, a.Y - b.Y} }
func (a Pt) Add(b Pt) Pt        { return Pt{a.X + b.X, a.Y + b.Y} }
func (a Pt) Scale(s float64) Pt { return Pt{a.X * s, a.Y * s} }
func (a Pt) Norm() float64      { return math.Hypot(a.X, a.Y) }
func dist(a, b Pt) float64      { return a.Sub(b).Norm() }

// Domain is a planar region: one outer ring minus zero or more hole rings.
// Rings are closed implicitly (last point connects to first).
type Domain struct {
	Outer []Pt
	Holes [][]Pt
}

// signedArea returns the shoelace area (positive for counter-clockwise rings).
func signedArea(r []Pt) float64 {
	s := 0.0
	for i := range r {
		j := (i + 1) % len(r)
		s += r[i].X*r[j].Y - r[j].X*r[i].Y
	}
	return s / 2
}

// Area is the true area of the domain (outer minus holes).
func (d *Domain) Area() float64 {
	a := math.Abs(signedArea(d.Outer))
	for _, h := range d.Holes {
		a -= math.Abs(signedArea(h))
	}
	return a
}

func inRing(p Pt, r []Pt) bool {
	in := false
	for i, j := 0, len(r)-1; i < len(r); j, i = i, i+1 {
		a, b := r[i], r[j]
		if (a.Y > p.Y) != (b.Y > p.Y) && p.X < (b.X-a.X)*(p.Y-a.Y)/(b.Y-a.Y)+a.X {
			in = !in
		}
	}
	return in
}

// Inside reports whether p lies in the domain interior.
func (d *Domain) Inside(p Pt) bool {
	if !inRing(p, d.Outer) {
		return false
	}
	for _, h := range d.Holes {
		if inRing(p, h) {
			return false
		}
	}
	return true
}

func segDist(p, a, b Pt) float64 {
	ab := b.Sub(a)
	l2 := ab.X*ab.X + ab.Y*ab.Y
	if l2 == 0 {
		return dist(p, a)
	}
	t := ((p.X-a.X)*ab.X + (p.Y-a.Y)*ab.Y) / l2
	t = math.Max(0, math.Min(1, t))
	return dist(p, a.Add(ab.Scale(t)))
}

// BoundaryDist is the distance from p to the nearest boundary segment.
func (d *Domain) BoundaryDist(p Pt) float64 {
	best := math.Inf(1)
	ring := func(r []Pt) {
		for i := range r {
			if v := segDist(p, r[i], r[(i+1)%len(r)]); v < best {
				best = v
			}
		}
	}
	ring(d.Outer)
	for _, h := range d.Holes {
		ring(h)
	}
	return best
}

// BBox returns the bounding box of the outer ring.
func (d *Domain) BBox() (lo, hi Pt) {
	lo = Pt{math.Inf(1), math.Inf(1)}
	hi = Pt{math.Inf(-1), math.Inf(-1)}
	for _, p := range d.Outer {
		lo.X, lo.Y = math.Min(lo.X, p.X), math.Min(lo.Y, p.Y)
		hi.X, hi.Y = math.Max(hi.X, p.X), math.Max(hi.Y, p.Y)
	}
	return
}

func segsCross(a, b, c, d Pt) bool {
	o := func(p, q, r Pt) float64 { return (q.X-p.X)*(r.Y-p.Y) - (q.Y-p.Y)*(r.X-p.X) }
	d1, d2 := o(a, b, c), o(a, b, d)
	d3, d4 := o(c, d, a), o(c, d, b)
	return d1*d2 < 0 && d3*d4 < 0
}

// Validate checks ring sizes, finiteness, simple (non self-intersecting) rings,
// non-crossing between rings, and that holes lie strictly inside the outer ring.
func (d *Domain) Validate() error {
	rings := [][]Pt{d.Outer}
	rings = append(rings, d.Holes...)
	for ri, r := range rings {
		name := "outer ring"
		if ri > 0 {
			name = fmt.Sprintf("hole %d", ri-1)
		}
		if len(r) < 3 {
			return fmt.Errorf("%s needs at least 3 points, has %d", name, len(r))
		}
		for _, p := range r {
			if math.IsNaN(p.X) || math.IsNaN(p.Y) || math.IsInf(p.X, 0) || math.IsInf(p.Y, 0) {
				return fmt.Errorf("%s has a non-finite coordinate", name)
			}
		}
		lo, hi := ringBox(r)
		ext := math.Max(hi.X-lo.X, hi.Y-lo.Y)
		if math.Abs(signedArea(r)) <= 1e-12*ext*ext {
			return fmt.Errorf("%s is degenerate (zero area)", name)
		}
		for i := range r {
			j := (i + 1) % len(r)
			if dist(r[i], r[j]) <= 1e-12*ext {
				return fmt.Errorf("%s has a repeated point at index %d (%g, %g)", name, i, r[i].X, r[i].Y)
			}
		}
	}
	for ri, r := range rings {
		for si, s := range rings {
			if si < ri {
				continue
			}
			for i := range r {
				a, b := r[i], r[(i+1)%len(r)]
				for j := range s {
					if si == ri && j <= i {
						continue
					}
					c, e := s[j], s[(j+1)%len(s)]
					if si == ri && (j == (i+1)%len(r) || (j+1)%len(s) == i) {
						continue
					}
					if segsCross(a, b, c, e) {
						return fmt.Errorf("boundary segments cross (ring %d seg %d x ring %d seg %d)", ri, i, si, j)
					}
				}
			}
		}
	}
	for i, h := range d.Holes {
		for _, p := range h {
			if !inRing(p, d.Outer) {
				return fmt.Errorf("hole %d lies outside (or touches) the outer boundary", i)
			}
		}
	}
	for i, h := range d.Holes {
		for j, o := range d.Holes {
			if i == j {
				continue
			}
			for _, p := range o {
				if inRing(p, h) {
					return fmt.Errorf("hole %d lies inside hole %d (nested holes are not supported)", j, i)
				}
			}
		}
	}
	return nil
}

// ccw returns the ring oriented counter-clockwise (outer) or clockwise (holes).
func orient(r []Pt, wantCCW bool) []Pt {
	if (signedArea(r) > 0) == wantCCW {
		return r
	}
	out := make([]Pt, len(r))
	for i := range r {
		out[i] = r[len(r)-1-i]
	}
	return out
}

// CirclePoly approximates a circle with n segments (inscribed polygon).
func CirclePoly(cx, cy, r float64, n int) []Pt {
	pts := make([]Pt, n)
	for i := range pts {
		a := 2 * math.Pi * float64(i) / float64(n)
		pts[i] = Pt{cx + r*math.Cos(a), cy + r*math.Sin(a)}
	}
	return pts
}

func ringBox(r []Pt) (lo, hi Pt) {
	lo = Pt{math.Inf(1), math.Inf(1)}
	hi = Pt{math.Inf(-1), math.Inf(-1)}
	for _, p := range r {
		lo.X, lo.Y = math.Min(lo.X, p.X), math.Min(lo.Y, p.Y)
		hi.X, hi.Y = math.Max(hi.X, p.X), math.Max(hi.Y, p.Y)
	}
	return
}

// minGap reports the smallest distance between distinct rings, a proxy for the thinnest ligament.
func (d *Domain) minGap() (gap float64, at Pt) {
	rings := [][]Pt{d.Outer}
	rings = append(rings, d.Holes...)
	gap = math.Inf(1)
	for i, r := range rings {
		for j, o := range rings {
			if i == j {
				continue
			}
			for _, p := range r {
				for k := range o {
					if v := segDist(p, o[k], o[(k+1)%len(o)]); v < gap {
						gap, at = v, p
					}
				}
			}
		}
	}
	return
}
