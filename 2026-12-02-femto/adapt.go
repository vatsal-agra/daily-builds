package main

import (
	"fmt"
	"math"
)

// estimate holds a Zienkiewicz–Zhu a-posteriori error estimate.
type estimate struct {
	Rel  float64   // global relative error estimate η / sqrt(‖σh‖² + η²)
	Elem []float64 // per-element η_e (same units as ∫|σ|²)
	Norm float64   // sqrt(Σ ∫|σh|²)
}

// zz computes the ZZ estimator for a piecewise-constant flux/stress field using its
// area-averaged nodal recovery. The integral of |σ*-σh|² over each P1 triangle is
// evaluated exactly with the 3-edge-midpoint rule (exact for quadratics).
func zz(m *Mesh, elem, nodal [][]float64) estimate {
	est := estimate{Elem: make([]float64, len(m.Tris))}
	var eta2, sig2 float64
	nc := len(elem[0])
	for e, t := range m.Tris {
		a, _, _ := m.elemGeom(e)
		sum := 0.0
		for k := 0; k < 3; k++ {
			i, j := t[k], t[(k+1)%3]
			d := 0.0
			for c := 0; c < nc; c++ {
				v := 0.5*(nodal[i][c]+nodal[j][c]) - elem[e][c]
				d += v * v
			}
			sum += d
		}
		e2 := a / 3 * sum
		est.Elem[e] = math.Sqrt(e2)
		eta2 += e2
		s := 0.0
		for c := 0; c < nc; c++ {
			s += elem[e][c] * elem[e][c]
		}
		sig2 += s * a
	}
	est.Norm = math.Sqrt(sig2)
	den := math.Sqrt(sig2 + eta2)
	if den > 0 {
		est.Rel = math.Sqrt(eta2) / den
	}
	return est
}

func (sol *Solution) estimate() estimate {
	switch {
	case sol.Elastic != nil:
		return zz(sol.Mesh, sol.Elastic.Stress, sol.Elastic.NodalStress)
	case sol.Heat != nil:
		return zz(sol.Mesh, sol.Heat.ElemFlux, sol.Heat.NodalFlux)
	}
	return estimate{}
}

// sizeFieldFrom builds a size function from per-element target sizes: the size at p is
// min over elements of (s_e + g·|p-c_e|), so refinement spreads smoothly (gradation g).
func sizeFieldFrom(m *Mesh, target []float64, g float64) SizeFn {
	n := len(m.Tris)
	cent := make([]Pt, n)
	maxS := 0.0
	for e, t := range m.Tris {
		cent[e] = m.Nodes[t[0]].Add(m.Nodes[t[1]]).Add(m.Nodes[t[2]]).Scale(1.0 / 3)
		maxS = math.Max(maxS, target[e])
	}
	cell := 3 * maxS
	type key struct{ i, j int }
	grid := map[key][]int{}
	kf := func(p Pt) key { return key{int(math.Floor(p.X / cell)), int(math.Floor(p.Y / cell))} }
	for e := range cent {
		k := kf(cent[e])
		grid[k] = append(grid[k], e)
	}
	return func(p Pt) float64 {
		k := kf(p)
		best := math.Inf(1)
		for di := -1; di <= 1; di++ {
			for dj := -1; dj <= 1; dj++ {
				for _, e := range grid[key{k.i + di, k.j + dj}] {
					if v := target[e] + g*dist(p, cent[e]); v < best {
						best = v
					}
				}
			}
		}
		if math.IsInf(best, 1) {
			return maxS
		}
		return best
	}
}

// adaptLoop repeatedly estimates the error, derives a size field that equidistributes it
// and re-meshes, until the target tolerance, the pass limit or the node budget is hit.
func adaptLoop(sol *Solution) (*Solution, error) {
	cfg := sol.Scene.Adapt
	maxIter := cfg.MaxIter
	if maxIter == 0 {
		maxIter = 5
	}
	maxNodes := cfg.MaxNodes
	if maxNodes == 0 {
		maxNodes = 10000
	}
	if maxNodes > MaxNodes {
		maxNodes = MaxNodes
	}
	sol.Tol = cfg.Tol
	first := sol.Mesh
	cur := sol
	for it := 0; it < maxIter; it++ {
		est := cur.estimate()
		if est.Rel <= cfg.Tol {
			break
		}
		m := cur.Mesh
		n := len(m.Tris)
		hcur := make([]float64, n)
		for e := range m.Tris {
			a, _, _ := m.elemGeom(e)
			hcur[e] = math.Sqrt(4 * a / math.Sqrt(3))
		}
		target := cfg.Tol * est.Norm / math.Sqrt(float64(n))
		// factor per element, with exponent θ shrunk until the predicted node count fits the budget
		theta := 1.0
		build := func(th float64) ([]float64, float64) {
			s := make([]float64, n)
			predicted := 0.0
			for e := range s {
				f := 1.0
				if est.Elem[e] > target {
					f = math.Pow(math.Max(0.35, math.Sqrt(target/est.Elem[e])), th)
				}
				s[e] = hcur[e] * f
				predicted += 0.5 * (hcur[e] / s[e]) * (hcur[e] / s[e])
			}
			return s, predicted
		}
		s, pred := build(theta)
		for pred > float64(maxNodes) && theta > 0.05 {
			theta *= 0.8
			s, pred = build(theta)
		}
		if pred > float64(maxNodes)*1.05 {
			break
		}
		fn := sizeFieldFrom(m, s, 0.5)
		nm, err := GenerateMesh(cur.Domain, fn)
		if err != nil {
			return cur, fmt.Errorf("adaptive pass %d: %w", it+1, err)
		}
		if len(nm.Nodes) > maxNodes*3/2 {
			break
		}
		next, err := solveOnMesh(cur.Scene, cur.Domain, nm)
		if err != nil {
			return cur, fmt.Errorf("adaptive pass %d: %w", it+1, err)
		}
		next.Passes = append(append([]Pass(nil), cur.Passes...), Pass{})
		ne := next.estimate()
		next.Passes[len(next.Passes)-1] = Pass{Nodes: len(nm.Nodes), Elements: len(nm.Tris), EstError: ne.Rel, Metric: next.metric()}
		next.Tol = cfg.Tol
		next.FirstMesh = first
		cur = next
	}
	cur.FirstMesh = first
	cur.addWarnings()
	return cur, nil
}
