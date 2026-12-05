package main

import (
	"fmt"
	"math"
	"math/rand"
)

// Generalized dual method of N. G. de Bruijn: n families of parallel lines
//   x·e_j + γ_j ∈ Z,   e_j = unit vectors (angles 2πj/n for odd n, πj/n for even n).
// Every crossing of line a of family j with line b of family l becomes a rhomb with sides e_j, e_l.
// The vertex of a region of the plane where the integer parts are (k_0..k_{n-1}) is Σ k_m e_m, so
// vertices are exact integer vectors. n=5 → Penrose (for Σγ ∈ Z), n=4 → Ammann–Beenker, n=3 periodic.

func dualDirs(n int) (cs, sn []float64) {
	cs, sn = make([]float64, n), make([]float64, n)
	for j := 0; j < n; j++ {
		th := 2 * math.Pi * float64(j) / float64(n)
		if n%2 == 0 {
			th = math.Pi * float64(j) / float64(n)
		}
		cs[j], sn[j] = math.Cos(th), math.Sin(th)
	}
	return
}

// DefaultGamma returns deterministic generic offsets with Σγ = 0 (regular Penrose-type tilings).
func DefaultGamma(n int, seed int64) []float64 {
	r := rand.New(rand.NewSource(seed))
	g := make([]float64, n)
	s := 0.0
	for j := 0; j < n-1; j++ {
		g[j] = r.Float64()
		s += g[j]
	}
	g[n-1] = -s
	if n == 3 { // Σγ ∈ Z makes three lines concurrent for n=3; use a generic half-integer sum
		g[n-1] = 0.5 - s
	}
	return g
}

// Dual builds the tiling of all rhombs whose centroid lies within distance R of the origin.
func Dual(n int, gamma []float64, R float64) (*Tiling, error) {
	if n < 3 || n > 12 {
		return nil, fmt.Errorf("n must be in 3..12, got %d", n)
	}
	if len(gamma) != n {
		return nil, fmt.Errorf("need %d offsets, got %d", n, len(gamma))
	}
	if !(R > 0) || R > 400 {
		return nil, fmt.Errorf("radius must be in (0,400], got %g", R)
	}
	for _, g := range gamma {
		if math.IsNaN(g) || math.IsInf(g, 0) {
			return nil, fmt.Errorf("non-finite offset")
		}
	}
	cs, sn := dualDirs(n)
	ring := "lattice"
	if n == 5 {
		ring = "Z5"
	}
	name := fmt.Sprintf("dual-n%d", n)
	sum := 0.0
	for _, g := range gamma {
		sum += g
	}
	if n%2 == 1 && n != 3 && math.Abs(sum-math.Round(sum)) > 1e-9 {
		name += "-generalized (Σγ not an integer: not a regular Penrose-type tiling)"
	}
	t := NewTiling(name, ring, n)
	rx := 2*R/float64(n) + 3
	k := make([]int, n)
	for j := 0; j < n; j++ {
		for l := j + 1; l < n; l++ {
			det := cross(cs[j], sn[j], cs[l], sn[l])
			if math.Abs(det) < 1e-9 {
				return nil, fmt.Errorf("parallel families %d,%d", j, l)
			}
			aLo, aHi := int(math.Floor(-rx+gamma[j]))-1, int(math.Ceil(rx+gamma[j]))+1
			bLo, bHi := int(math.Floor(-rx+gamma[l]))-1, int(math.Ceil(rx+gamma[l]))+1
			for a := aLo; a <= aHi; a++ {
				A := float64(a) - gamma[j]
				for b := bLo; b <= bHi; b++ {
					B := float64(b) - gamma[l]
					x := (A*sn[l] - B*sn[j]) / det
					y := (cs[j]*B - cs[l]*A) / det
					if x*x+y*y > rx*rx {
						continue
					}
					for m := 0; m < n; m++ {
						if m == j || m == l {
							k[m] = 0
							continue
						}
						v := x*cs[m] + y*sn[m] + gamma[m]
						if d := math.Abs(v - math.Round(v)); d < 1e-9 {
							return nil, fmt.Errorf("degenerate offsets: three grid lines meet at one point (family %d,%d,%d)", j, l, m)
						}
						k[m] = int(math.Ceil(v))
					}
					// centroid of the rhomb
					cx, cy := 0.0, 0.0
					for m := 0; m < n; m++ {
						if m == j || m == l {
							continue
						}
						cx += float64(k[m]) * cs[m]
						cy += float64(k[m]) * sn[m]
					}
					cx += (float64(a)+0.5)*cs[j] + (float64(b)+0.5)*cs[l]
					cy += (float64(a)+0.5)*sn[j] + (float64(b)+0.5)*sn[l]
					if cx*cx+cy*cy > R*R {
						continue
					}
					var ids [4]int
					for q, ab := range [4][2]int{{a, b}, {a + 1, b}, {a + 1, b + 1}, {a, b + 1}} {
						k[j], k[l] = ab[0], ab[1]
						px, py := 0.0, 0.0
						for m := 0; m < n; m++ {
							px += float64(k[m]) * cs[m]
							py += float64(k[m]) * sn[m]
						}
						key := k
						if n == 5 {
							key = z5FromFive(k).Slice()
						}
						ids[q] = t.Vertex(key, px, py)
					}
					if err := t.AddTile(ids); err != nil {
						return nil, err
					}
				}
			}
		}
	}
	if len(t.Tiles) == 0 {
		return nil, fmt.Errorf("no tiles in radius %g", R)
	}
	return t, nil
}
