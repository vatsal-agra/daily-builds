package main

import "math"

// Z5 is an element a + b·ζ + c·ζ² + d·ζ³ of the cyclotomic integer ring Z[ζ5], ζ = e^{2πi/5}.
// ζ⁴ = −1 − ζ − ζ² − ζ³ (the 5th cyclotomic polynomial), so four integers represent every
// element uniquely; equality of points is therefore exact integer equality.
type Z5 [4]int

var (
	z5One = Z5{1, 0, 0, 0}
	// φ = −(ζ² + ζ³) = 2cos(36°)
	z5Phi = Z5{0, 0, -1, -1}
	// 1/φ = φ − 1
	z5InvPhi = Z5{-1, 0, -1, -1}
	// ζ10 = e^{iπ/5} = −ζ³
	z5Zeta10 = Z5{0, 0, 0, -1}
)

func (a Z5) Add(b Z5) Z5 { return Z5{a[0] + b[0], a[1] + b[1], a[2] + b[2], a[3] + b[3]} }
func (a Z5) Sub(b Z5) Z5 { return Z5{a[0] - b[0], a[1] - b[1], a[2] - b[2], a[3] - b[3]} }
func (a Z5) Neg() Z5     { return Z5{-a[0], -a[1], -a[2], -a[3]} }

// Mul multiplies in Z[ζ5], reducing powers ≥4 with ζ⁴ = −(1+ζ+ζ²+ζ³).
func (a Z5) Mul(b Z5) Z5 {
	var c [7]int
	for i := 0; i < 4; i++ {
		for j := 0; j < 4; j++ {
			c[i+j] += a[i] * b[j]
		}
	}
	for k := 6; k >= 4; k-- {
		// ζ^k = ζ^(k-4) · ζ⁴ = −ζ^(k-4)(1+ζ+ζ²+ζ³)
		for m := 0; m < 4; m++ {
			c[k-4+m] -= c[k]
		}
		c[k] = 0
	}
	return Z5{c[0], c[1], c[2], c[3]}
}

// Pow returns a^n for n ≥ 0.
func (a Z5) Pow(n int) Z5 {
	r := z5One
	for i := 0; i < n; i++ {
		r = r.Mul(a)
	}
	return r
}

// Float projects to the complex plane.
func (a Z5) Float() (x, y float64) {
	for i := 0; i < 4; i++ {
		th := 2 * math.Pi * float64(i) / 5
		x += float64(a[i]) * math.Cos(th)
		y += float64(a[i]) * math.Sin(th)
	}
	return
}

// Slice returns the coordinates as a []int (the Tiling vertex key form).
func (a Z5) Slice() []int { return []int{a[0], a[1], a[2], a[3]} }

// z5FromSlice is the inverse of Slice.
func z5FromSlice(s []int) Z5 { return Z5{s[0], s[1], s[2], s[3]} }

// z5FromFive reduces a lattice vector Σ k_j ζ^j (j=0..4) to canonical 4-coordinates, using ζ⁴ = −(1+ζ+ζ²+ζ³).
func z5FromFive(k []int) Z5 {
	return Z5{k[0] - k[4], k[1] - k[4], k[2] - k[4], k[3] - k[4]}
}
