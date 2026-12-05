package main

import "fmt"

// Robinson-triangle deflation of the Penrose P3 (rhomb) tiling, in exact Z[ζ5] arithmetic.
//
// colour 0: acute golden triangle (36°-72°-72°, apex A, legs 1, base 1/φ)
// colour 1: obtuse golden triangle (108°-36°-36°, apex A)
// Two same-colour triangles glued along their shared base BC form one rhomb (thin / thick).
type robTri struct {
	col     int
	a, b, c Z5
}

func subdivide(ts []robTri) []robTri {
	out := make([]robTri, 0, len(ts)*3)
	for _, t := range ts {
		if t.col == 0 {
			p := t.a.Add(t.b.Sub(t.a).Mul(z5InvPhi))
			out = append(out, robTri{0, t.c, p, t.b}, robTri{1, p, t.c, t.a})
		} else {
			q := t.b.Add(t.a.Sub(t.b).Mul(z5InvPhi))
			r := t.b.Add(t.c.Sub(t.b).Mul(z5InvPhi))
			out = append(out, robTri{1, r, t.c, t.a}, robTri{1, q, r, t.b}, robTri{0, r, q, t.a})
		}
	}
	return out
}

// SubstReport describes the triangle→rhomb pairing.
type SubstReport struct {
	Triangles int
	Unpaired  int // boundary half-rhombs that are dropped
}

// Substitution builds the Penrose tiling obtained from the 10-triangle "sun" wheel after `level`
// deflations. All coordinates are exact elements of Z[ζ5], scaled by φ^level so rhomb sides are unit.
func Substitution(level int) (*Tiling, SubstReport, error) {
	if level < 1 || level > 12 {
		return nil, SubstReport{}, fmt.Errorf("level must be in 1..12, got %d", level)
	}
	var ts []robTri
	for i := 0; i < 10; i++ {
		b := z5Zeta10.Pow(i % 10)
		c := z5Zeta10.Pow((i + 1) % 10)
		if i%2 == 0 {
			b, c = c, b
		}
		ts = append(ts, robTri{0, Z5{}, b, c})
	}
	for i := 0; i < level; i++ {
		ts = subdivide(ts)
	}
	scale := z5One
	for i := 0; i < level; i++ {
		scale = scale.Mul(z5Phi)
	}
	type ekey [8]int
	mk := func(p, q Z5) ekey {
		if less(q, p) {
			p, q = q, p
		}
		return ekey{p[0], p[1], p[2], p[3], q[0], q[1], q[2], q[3]}
	}
	type pend struct{ a, b, c Z5 }
	waiting := map[[9]int]robTri{}
	t := NewTiling(fmt.Sprintf("penrose-substitution-L%d", level), "Z5", 5)
	rep := SubstReport{Triangles: len(ts)}
	vid := func(p Z5) int {
		s := p.Mul(scale)
		x, y := s.Float()
		return t.Vertex(s.Slice(), x, y)
	}
	for _, tr := range ts {
		k := mk(tr.b, tr.c)
		var key [9]int
		key[0] = tr.col
		copy(key[1:], k[:])
		if other, ok := waiting[key]; ok {
			delete(waiting, key)
			if err := t.AddTile([4]int{vid(other.a), vid(tr.b), vid(tr.a), vid(tr.c)}); err != nil {
				return nil, rep, err
			}
		} else {
			waiting[key] = tr
		}
	}
	rep.Unpaired = len(waiting)
	return t, rep, nil
}

func less(p, q Z5) bool {
	for i := 0; i < 4; i++ {
		if p[i] != q[i] {
			return p[i] < q[i]
		}
	}
	return false
}
