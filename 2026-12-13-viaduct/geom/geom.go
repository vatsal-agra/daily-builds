// Package geom holds the exact 2-D primitives used by the design-rule checker,
// the Gerber reader and the obstacle builder. All copper is one of two shapes:
// a stadium (a segment swept by a disc: tracks, round/oval pads, vias) or an
// axis-aligned rectangle (rectangular pads). Distances are exact.
package geom

import "math"

// Pt is a point in millimetres.
type Pt struct{ X, Y float64 }

func (p Pt) Sub(q Pt) Pt         { return Pt{p.X - q.X, p.Y - q.Y} }
func (p Pt) Add(q Pt) Pt         { return Pt{p.X + q.X, p.Y + q.Y} }
func (p Pt) Dot(q Pt) float64    { return p.X*q.X + p.Y*q.Y }
func (p Pt) Cross(q Pt) float64  { return p.X*q.Y - p.Y*q.X }
func (p Pt) Len() float64        { return math.Hypot(p.X, p.Y) }
func (p Pt) DistTo(q Pt) float64 { return p.Sub(q).Len() }
func (p Pt) Scale(k float64) Pt  { return Pt{p.X * k, p.Y * k} }

// Kind distinguishes the two primitive shapes.
type Kind uint8

const (
	Stadium Kind = iota // segment A-B swept by radius R (A==B gives a disc)
	Rect                // axis-aligned rectangle Min..Max
)

// Shape is a copper primitive.
type Shape struct {
	Kind     Kind
	A, B     Pt
	R        float64
	Min, Max Pt
}

// Disc returns a circle of the given radius.
func Disc(c Pt, r float64) Shape { return Shape{Kind: Stadium, A: c, B: c, R: r} }

// Seg returns a stadium (track) of the given full width.
func Seg(a, b Pt, width float64) Shape { return Shape{Kind: Stadium, A: a, B: b, R: width / 2} }

// Box returns an axis-aligned rectangle centred at c with size w x h.
func Box(c Pt, w, h float64) Shape {
	return Shape{Kind: Rect, Min: Pt{c.X - w/2, c.Y - h/2}, Max: Pt{c.X + w/2, c.Y + h/2}}
}

// Oval returns an obround of overall size w x h centred at c.
func Oval(c Pt, w, h float64) Shape {
	if w >= h {
		d := (w - h) / 2
		return Shape{Kind: Stadium, A: Pt{c.X - d, c.Y}, B: Pt{c.X + d, c.Y}, R: h / 2}
	}
	d := (h - w) / 2
	return Shape{Kind: Stadium, A: Pt{c.X, c.Y - d}, B: Pt{c.X, c.Y + d}, R: w / 2}
}

// BBox returns the exact bounding box of the shape.
func (s Shape) BBox() (Pt, Pt) {
	if s.Kind == Rect {
		return s.Min, s.Max
	}
	return Pt{math.Min(s.A.X, s.B.X) - s.R, math.Min(s.A.Y, s.B.Y) - s.R},
		Pt{math.Max(s.A.X, s.B.X) + s.R, math.Max(s.A.Y, s.B.Y) + s.R}
}

// Translate moves the shape.
func (s Shape) Translate(d Pt) Shape {
	s.A, s.B, s.Min, s.Max = s.A.Add(d), s.B.Add(d), s.Min.Add(d), s.Max.Add(d)
	return s
}

// PointSeg returns the distance from p to segment a-b.
func PointSeg(p, a, b Pt) float64 {
	ab := b.Sub(a)
	l2 := ab.Dot(ab)
	if l2 == 0 {
		return p.DistTo(a)
	}
	t := p.Sub(a).Dot(ab) / l2
	if t < 0 {
		t = 0
	} else if t > 1 {
		t = 1
	}
	return p.DistTo(a.Add(ab.Scale(t)))
}

func orient(a, b, c Pt) float64 { return b.Sub(a).Cross(c.Sub(a)) }

func onSeg(a, b, p Pt) bool {
	return math.Min(a.X, b.X) <= p.X && p.X <= math.Max(a.X, b.X) &&
		math.Min(a.Y, b.Y) <= p.Y && p.Y <= math.Max(a.Y, b.Y)
}

// SegsIntersect reports whether closed segments a-b and c-d share a point.
func SegsIntersect(a, b, c, d Pt) bool {
	d1, d2 := orient(c, d, a), orient(c, d, b)
	d3, d4 := orient(a, b, c), orient(a, b, d)
	if ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0)) {
		return true
	}
	return (d1 == 0 && onSeg(c, d, a)) || (d2 == 0 && onSeg(c, d, b)) ||
		(d3 == 0 && onSeg(a, b, c)) || (d4 == 0 && onSeg(a, b, d))
}

// SegSeg returns the distance between segments a-b and c-d.
func SegSeg(a, b, c, d Pt) float64 {
	if SegsIntersect(a, b, c, d) {
		return 0
	}
	return math.Min(math.Min(PointSeg(a, c, d), PointSeg(b, c, d)),
		math.Min(PointSeg(c, a, b), PointSeg(d, a, b)))
}

// PointRect returns the distance from p to rectangle [mn,mx] (0 inside).
func PointRect(p, mn, mx Pt) float64 {
	dx := math.Max(math.Max(mn.X-p.X, 0), p.X-mx.X)
	dy := math.Max(math.Max(mn.Y-p.Y, 0), p.Y-mx.Y)
	return math.Hypot(dx, dy)
}

func inRect(p, mn, mx Pt) bool { return p.X >= mn.X && p.X <= mx.X && p.Y >= mn.Y && p.Y <= mx.Y }

// SegRect returns the distance from segment a-b to rectangle [mn,mx].
func SegRect(a, b, mn, mx Pt) float64 {
	if inRect(a, mn, mx) || inRect(b, mn, mx) {
		return 0
	}
	c := [4]Pt{mn, {mx.X, mn.Y}, mx, {mn.X, mx.Y}}
	for i := 0; i < 4; i++ {
		if SegsIntersect(a, b, c[i], c[(i+1)%4]) {
			return 0
		}
	}
	d := math.Min(PointRect(a, mn, mx), PointRect(b, mn, mx))
	for i := 0; i < 4; i++ {
		d = math.Min(d, PointSeg(c[i], a, b))
	}
	return d
}

// RectRect returns the distance between two rectangles (0 if they touch/overlap).
func RectRect(amn, amx, bmn, bmx Pt) float64 {
	dx := math.Max(math.Max(bmn.X-amx.X, amn.X-bmx.X), 0)
	dy := math.Max(math.Max(bmn.Y-amx.Y, amn.Y-bmx.Y), 0)
	return math.Hypot(dx, dy)
}

// Dist returns the boundary-to-boundary distance between two shapes. A value
// <= 0 means the copper touches or overlaps (for stadiums it can be negative,
// giving the penetration depth).
func Dist(s, t Shape) float64 {
	switch {
	case s.Kind == Stadium && t.Kind == Stadium:
		return SegSeg(s.A, s.B, t.A, t.B) - s.R - t.R
	case s.Kind == Stadium && t.Kind == Rect:
		return SegRect(s.A, s.B, t.Min, t.Max) - s.R
	case s.Kind == Rect && t.Kind == Stadium:
		return SegRect(t.A, t.B, s.Min, s.Max) - t.R
	default:
		return RectRect(s.Min, s.Max, t.Min, t.Max)
	}
}

// DistPoint returns the distance from a point to the shape's copper (<=0 inside).
func DistPoint(p Pt, s Shape) float64 { return Dist(Disc(p, 0), s) }

// DistSeg returns the distance from a zero-width segment to the shape's copper.
func DistSeg(a, b Pt, s Shape) float64 { return Dist(Shape{Kind: Stadium, A: a, B: b}, s) }

// Area returns the copper area of the shape.
func (s Shape) Area() float64 {
	if s.Kind == Rect {
		return (s.Max.X - s.Min.X) * (s.Max.Y - s.Min.Y)
	}
	return math.Pi*s.R*s.R + 2*s.R*s.A.DistTo(s.B)
}
