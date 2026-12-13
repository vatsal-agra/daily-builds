// Package place is a simulated-annealing component placer. It minimises
// half-perimeter wirelength plus courtyard overlap, out-of-board area and a
// RUDY (rectangular uniform wire density) congestion overflow, then
// legalises so no courtyards overlap.
package place

import (
	"fmt"
	"math"
	"math/rand"

	"viaduct/board"
	"viaduct/geom"
)

// Options tune the placer.
type Options struct {
	Seed     int64
	Effort   float64 // move budget multiplier (1 = default)
	Margin   float64 // courtyard margin around pads, mm
	WOverlap float64 // weight per mm^2 of courtyard overlap
	WRudy    float64 // weight per unit of RUDY overflow
	Scramble bool    // start from random positions instead of the file's
}

// DefaultOptions are sensible for hobby boards.
func DefaultOptions() Options {
	return Options{Seed: 1, Effort: 1, Margin: 1.0, WOverlap: 20, WRudy: 4}
}

// Metrics describe a placement.
type Metrics struct {
	HPWL    float64 `json:"hpwl"`
	Overlap float64 `json:"overlap"` // mm^2 of courtyard overlap
	Outside float64 `json:"outside"` // mm^2 of courtyard outside the usable board
	Rudy    float64 `json:"rudy"`    // congestion overflow
	Cost    float64 `json:"cost"`
}

// Result reports what the placer did.
type Result struct {
	Before, After Metrics
	Moves         int
	Accepted      int
	Temps         int
	Movable       int
	Legalized     int // parts moved by the legaliser
}

type local struct {
	pads   [4][]geom.Pt // per rotation index
	mn, mx [4]geom.Pt   // courtyard offsets per rotation
}

type state struct {
	b      *board.Board
	opt    Options
	parts  []*board.Part
	loc    []*local
	x, y   []float64
	rot    []int // rotation index 0..3
	nets   [][]pinRef
	pnets  [][]int // nets touching each part
	netBox [][4]float64
	// RUDY
	bin      float64
	bw, bh   int
	usage    []float64
	cap      float64
	overflow float64
	pitch    float64
	edge     float64
}

type pinRef struct{ part, pad int }

func newState(b *board.Board, opt Options) *state {
	s := &state{b: b, opt: opt, parts: b.Parts, edge: b.Rules.Edge, pitch: b.Rules.Pitch()}
	idx := map[*board.Part]int{}
	for i, pt := range b.Parts {
		idx[pt] = i
		l := &local{}
		for r := 0; r < 4; r++ {
			cp := &board.Part{FP: pt.FP, Rot: 90 * r, Pads: make([]*board.Pad, len(pt.Pads))}
			for k := range cp.Pads {
				cp.Pads[k] = &board.Pad{Part: cp, Def: pt.FP.Pads[k]}
			}
			cp.Place()
			for _, p := range cp.Pads {
				l.pads[r] = append(l.pads[r], p.Pos)
			}
			l.mn[r], l.mx[r] = cp.Courtyard(opt.Margin)
		}
		s.loc = append(s.loc, l)
		s.x = append(s.x, pt.X)
		s.y = append(s.y, pt.Y)
		s.rot = append(s.rot, pt.Rot/90)
	}
	s.pnets = make([][]int, len(b.Parts))
	for ni, n := range b.Nets {
		var refs []pinRef
		seen := map[int]bool{}
		for _, p := range n.Pads {
			pi := idx[p.Part]
			k := 0
			for k = range p.Part.Pads {
				if p.Part.Pads[k] == p {
					break
				}
			}
			refs = append(refs, pinRef{pi, k})
			if !seen[pi] {
				seen[pi] = true
				s.pnets[pi] = append(s.pnets[pi], ni)
			}
		}
		s.nets = append(s.nets, refs)
	}
	s.netBox = make([][4]float64, len(s.nets))
	s.bin = 2.0
	s.bw, s.bh = int(math.Ceil(b.W/s.bin)), int(math.Ceil(b.H/s.bin))
	s.usage = make([]float64, s.bw*s.bh)
	// Capacity: fraction of a bin's routing tracks a net may use, all layers, 50% utilisation target.
	s.cap = (s.bin / s.pitch) * s.bin * float64(b.Layers) * 0.5
	return s
}

func (s *state) pinPos(r pinRef) geom.Pt {
	o := s.loc[r.part].pads[s.rot[r.part]][r.pad]
	return geom.Pt{X: s.x[r.part] + o.X, Y: s.y[r.part] + o.Y}
}

func (s *state) box(i int) (geom.Pt, geom.Pt) {
	l, r := s.loc[i], s.rot[i]
	return geom.Pt{X: s.x[i] + l.mn[r].X, Y: s.y[i] + l.mn[r].Y}, geom.Pt{X: s.x[i] + l.mx[r].X, Y: s.y[i] + l.mx[r].Y}
}

func (s *state) netBBox(n int) [4]float64 {
	bb := [4]float64{math.Inf(1), math.Inf(1), math.Inf(-1), math.Inf(-1)}
	for _, r := range s.nets[n] {
		p := s.pinPos(r)
		bb[0], bb[1] = math.Min(bb[0], p.X), math.Min(bb[1], p.Y)
		bb[2], bb[3] = math.Max(bb[2], p.X), math.Max(bb[3], p.Y)
	}
	return bb
}

func hpwlOf(bb [4]float64) float64 {
	if math.IsInf(bb[0], 0) {
		return 0
	}
	return (bb[2] - bb[0]) + (bb[3] - bb[1])
}

func overlapArea(amn, amx, bmn, bmx geom.Pt) float64 {
	w := math.Min(amx.X, bmx.X) - math.Max(amn.X, bmn.X)
	h := math.Min(amx.Y, bmx.Y) - math.Max(amn.Y, bmn.Y)
	if w <= 0 || h <= 0 {
		return 0
	}
	return w * h
}

func (s *state) outside(i int) float64 {
	mn, mx := s.box(i)
	full := (mx.X - mn.X) * (mx.Y - mn.Y)
	in := overlapArea(mn, mx, geom.Pt{X: s.edge, Y: s.edge}, geom.Pt{X: s.b.W - s.edge, Y: s.b.H - s.edge})
	return full - in
}

func (s *state) partOverlap(i int) float64 {
	mn, mx := s.box(i)
	t := 0.0
	for j := range s.parts {
		if j != i {
			bmn, bmx := s.box(j)
			t += overlapArea(mn, mx, bmn, bmx)
		}
	}
	return t
}

// rudy adds (sign=+1) or removes (-1) a net's wire density; returns the change in overflow.
func (s *state) rudy(bb [4]float64, nPins int, sign float64) float64 {
	if nPins < 2 || math.IsInf(bb[0], 0) {
		return 0
	}
	x0, y0, x1, y1 := bb[0], bb[1], bb[2], bb[3]
	if x1-x0 < s.pitch {
		c := (x0 + x1) / 2
		x0, x1 = c-s.pitch/2, c+s.pitch/2
	}
	if y1-y0 < s.pitch {
		c := (y0 + y1) / 2
		y0, y1 = c-s.pitch/2, c+s.pitch/2
	}
	w, h := x1-x0, y1-y0
	dens := (w + h) / (w * h) // wire length per unit area
	delta := 0.0
	i0, i1 := clamp(int(x0/s.bin), 0, s.bw-1), clamp(int(x1/s.bin), 0, s.bw-1)
	j0, j1 := clamp(int(y0/s.bin), 0, s.bh-1), clamp(int(y1/s.bin), 0, s.bh-1)
	for j := j0; j <= j1; j++ {
		for i := i0; i <= i1; i++ {
			a := overlapArea(geom.Pt{X: x0, Y: y0}, geom.Pt{X: x1, Y: y1},
				geom.Pt{X: float64(i) * s.bin, Y: float64(j) * s.bin}, geom.Pt{X: float64(i+1) * s.bin, Y: float64(j+1) * s.bin})
			if a == 0 {
				continue
			}
			k := j*s.bw + i
			before := math.Max(0, s.usage[k]-s.cap)
			s.usage[k] += sign * dens * a
			delta += math.Max(0, s.usage[k]-s.cap) - before
		}
	}
	return delta
}

func clamp(v, lo, hi int) int { return max(lo, min(hi, v)) }

func (s *state) metrics() Metrics {
	var m Metrics
	for n := range s.nets {
		m.HPWL += hpwlOf(s.netBBox(n))
	}
	for i := range s.parts {
		m.Overlap += s.partOverlap(i) / 2
		m.Outside += s.outside(i)
	}
	for k := range s.usage {
		s.usage[k] = 0
	}
	m.Rudy = 0
	for n := range s.nets {
		m.Rudy += s.rudy(s.netBBox(n), len(s.nets[n]), 1)
	}
	s.overflow = m.Rudy
	m.Cost = m.HPWL + s.opt.WOverlap*(m.Overlap+m.Outside) + s.opt.WRudy*m.Rudy
	return m
}

// moveCost is the cost of everything that depends on the given parts.
func (s *state) localCost(ps []int) float64 {
	c := 0.0
	seenNet := map[int]bool{}
	for _, p := range ps {
		for _, n := range s.pnets[p] {
			if !seenNet[n] {
				seenNet[n] = true
				c += hpwlOf(s.netBBox(n))
			}
		}
		c += s.opt.WOverlap * (s.partOverlap(p) + s.outside(p))
	}
	if len(ps) == 2 { // the pair's mutual overlap was counted twice
		amn, amx := s.box(ps[0])
		bmn, bmx := s.box(ps[1])
		c -= s.opt.WOverlap * overlapArea(amn, amx, bmn, bmx)
	}
	return c
}

func (s *state) touchedNets(ps []int) []int {
	var out []int
	seen := map[int]bool{}
	for _, p := range ps {
		for _, n := range s.pnets[p] {
			if !seen[n] {
				seen[n] = true
				out = append(out, n)
			}
		}
	}
	return out
}

// Place runs the annealer on b's movable parts, updating them in place.
func Place(b *board.Board, opt Options) (*Result, error) {
	if opt.Effort <= 0 {
		return nil, fmt.Errorf("effort must be positive")
	}
	s := newState(b, opt)
	rng := rand.New(rand.NewSource(opt.Seed))
	var mov []int
	for i, pt := range b.Parts {
		if !pt.Fixed {
			mov = append(mov, i)
		}
	}
	res := &Result{Movable: len(mov)}
	res.Before = s.metrics()
	if len(mov) == 0 {
		res.After = res.Before
		return res, nil
	}
	if opt.Scramble {
		for _, i := range mov {
			s.x[i] = s.edge + rng.Float64()*(b.W-2*s.edge)
			s.y[i] = s.edge + rng.Float64()*(b.H-2*s.edge)
			s.rot[i] = rng.Intn(4)
		}
		res.Before = s.metrics()
	}
	cur := s.metrics().Cost

	// Initial temperature from the spread of random move deltas.
	span := math.Max(b.W, b.H)
	trial := func(temp, rangeMM float64, accept bool) (float64, bool) {
		i := mov[rng.Intn(len(mov))]
		kind := rng.Intn(10)
		ps := []int{i}
		var j int
		if kind == 0 && len(mov) > 1 { // swap
			j = mov[rng.Intn(len(mov))]
			if j == i {
				return 0, false
			}
			ps = append(ps, j)
		}
		nets := s.touchedNets(ps)
		oldBB := make([][4]float64, len(nets))
		for k, n := range nets {
			oldBB[k] = s.netBBox(n)
		}
		before := s.localCost(ps)
		ox, oy, or := s.x[i], s.y[i], s.rot[i]
		var jx, jy float64
		switch {
		case len(ps) == 2:
			jx, jy = s.x[j], s.y[j]
			s.x[i], s.y[i], s.x[j], s.y[j] = jx, jy, ox, oy
		case kind == 1:
			s.rot[i] = (s.rot[i] + 1 + rng.Intn(3)) % 4
		default:
			s.x[i] += (rng.Float64()*2 - 1) * rangeMM
			s.y[i] += (rng.Float64()*2 - 1) * rangeMM
			s.x[i] = math.Max(0, math.Min(b.W, s.x[i]))
			s.y[i] = math.Max(0, math.Min(b.H, s.y[i]))
		}
		after := s.localCost(ps)
		dr := 0.0
		newBB := make([][4]float64, len(nets))
		for k, n := range nets {
			newBB[k] = s.netBBox(n)
			dr += s.rudy(oldBB[k], len(s.nets[n]), -1)
			dr += s.rudy(newBB[k], len(s.nets[n]), 1)
		}
		delta := after - before + opt.WRudy*dr
		ok := accept && (delta <= 0 || rng.Float64() < math.Exp(-delta/temp))
		if !ok {
			for k, n := range nets {
				s.rudy(newBB[k], len(s.nets[n]), -1)
				s.rudy(oldBB[k], len(s.nets[n]), 1)
			}
			s.x[i], s.y[i], s.rot[i] = ox, oy, or
			if len(ps) == 2 {
				s.x[j], s.y[j] = jx, jy
			}
		} else {
			s.overflow += dr
		}
		return delta, ok
	}
	var sum, sum2 float64
	const probes = 200
	for k := 0; k < probes; k++ {
		d, _ := trial(1, span/4, false)
		sum += d
		sum2 += d * d
	}
	sd := math.Sqrt(math.Max(sum2/probes-(sum/probes)*(sum/probes), 1e-9))
	temp := 2 * sd
	t0 := temp
	rangeMM := span / 2
	perTemp := int(math.Max(100, 40*float64(len(mov))) * opt.Effort)
	for temp > 0.002*t0 && res.Temps < 400 {
		acc := 0
		for k := 0; k < perTemp; k++ {
			d, ok := trial(temp, rangeMM, true)
			res.Moves++
			if ok {
				acc++
				cur += d
			}
		}
		res.Accepted += acc
		res.Temps++
		rate := float64(acc) / float64(perTemp)
		// Lam-style range control keeps acceptance near 44%.
		rangeMM = math.Max(0.5, math.Min(span, rangeMM*(1-0.44+rate)))
		temp *= 0.92
	}
	// Snap to a 0.05 mm grid and legalise remaining overlaps.
	for _, i := range mov {
		s.x[i] = math.Round(s.x[i]*20) / 20
		s.y[i] = math.Round(s.y[i]*20) / 20
	}
	res.Legalized = s.legalize(mov)
	res.After = s.metrics()
	for _, i := range mov {
		pt := b.Parts[i]
		pt.X, pt.Y, pt.Rot = s.x[i], s.y[i], s.rot[i]*90
		pt.Place()
	}
	if res.After.Overlap > 1e-9 || res.After.Outside > 1e-9 {
		return res, fmt.Errorf("placement could not be legalised: %.2f mm^2 overlap, %.2f mm^2 outside the board — the board is too small for its parts", res.After.Overlap, res.After.Outside)
	}
	return res, nil
}

// legalize moves each still-overlapping part to the nearest free spot
// (spiral search on a 0.25 mm lattice). Returns the number of parts moved.
func (s *state) legalize(mov []int) int {
	moved := 0
	bad := func(i int) bool { return s.partOverlap(i) > 1e-9 || s.outside(i) > 1e-9 }
	for _, i := range mov {
		if !bad(i) {
			continue
		}
		ox, oy := s.x[i], s.y[i]
		found := false
		step := 0.25
		maxR := int(math.Max(s.b.W, s.b.H)/step) + 1
		for r := 1; r <= maxR && !found; r++ {
			for dx := -r; dx <= r && !found; dx++ {
				for _, dy := range []int{-r, r} {
					for _, sw := range []bool{false, true} {
						ddx, ddy := dx, dy
						if sw {
							ddx, ddy = dy, dx
						}
						s.x[i], s.y[i] = ox+float64(ddx)*step, oy+float64(ddy)*step
						if !bad(i) {
							found = true
							break
						}
					}
					if found {
						break
					}
				}
			}
		}
		if !found {
			s.x[i], s.y[i] = ox, oy
		} else {
			moved++
		}
	}
	return moved
}
