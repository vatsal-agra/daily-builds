package main

import (
	"errors"
	"fmt"
	"math"
	"sort"
)

// COO accumulates (row, col, value) triplets; duplicates are summed on conversion.
type COO struct {
	N    int
	I, J []int32
	V    []float64
}

func NewCOO(n int) *COO { return &COO{N: n} }

func (c *COO) Add(i, j int, v float64) {
	c.I = append(c.I, int32(i))
	c.J = append(c.J, int32(j))
	c.V = append(c.V, v)
}

// CSR is a compressed-sparse-row square matrix.
type CSR struct {
	N      int
	RowPtr []int
	Col    []int32
	Val    []float64
}

// ToCSR sorts triplets, merges duplicates and returns a CSR matrix.
func (c *COO) ToCSR() *CSR {
	idx := make([]int, len(c.V))
	for i := range idx {
		idx[i] = i
	}
	sort.Slice(idx, func(a, b int) bool {
		x, y := idx[a], idx[b]
		if c.I[x] != c.I[y] {
			return c.I[x] < c.I[y]
		}
		return c.J[x] < c.J[y]
	})
	m := &CSR{N: c.N, RowPtr: make([]int, c.N+1)}
	lastI, lastJ := int32(-1), int32(-1)
	for _, k := range idx {
		if c.I[k] == lastI && c.J[k] == lastJ {
			m.Val[len(m.Val)-1] += c.V[k]
			continue
		}
		m.Col = append(m.Col, c.J[k])
		m.Val = append(m.Val, c.V[k])
		m.RowPtr[c.I[k]+1]++
		lastI, lastJ = c.I[k], c.J[k]
	}
	for i := 0; i < c.N; i++ {
		m.RowPtr[i+1] += m.RowPtr[i]
	}
	return m
}

// MulVec computes y = A x.
func (a *CSR) MulVec(x, y []float64) {
	for i := 0; i < a.N; i++ {
		s := 0.0
		for k := a.RowPtr[i]; k < a.RowPtr[i+1]; k++ {
			s += a.Val[k] * x[a.Col[k]]
		}
		y[i] = s
	}
}

func (a *CSR) Diag() []float64 {
	d := make([]float64, a.N)
	for i := 0; i < a.N; i++ {
		for k := a.RowPtr[i]; k < a.RowPtr[i+1]; k++ {
			if int(a.Col[k]) == i {
				d[i] += a.Val[k]
			}
		}
	}
	return d
}

// NNZ is the number of stored entries.
func (a *CSR) NNZ() int { return len(a.Val) }

// IsSymmetric checks A == Aᵀ within a relative tolerance.
func (a *CSR) IsSymmetric(tol float64) bool {
	get := func(i, j int) float64 {
		lo, hi := a.RowPtr[i], a.RowPtr[i+1]
		k := lo + sort.Search(hi-lo, func(p int) bool { return int(a.Col[lo+p]) >= j })
		if k < hi && int(a.Col[k]) == j {
			return a.Val[k]
		}
		return 0
	}
	maxv := 0.0
	for _, v := range a.Val {
		maxv = math.Max(maxv, math.Abs(v))
	}
	for i := 0; i < a.N; i++ {
		for k := a.RowPtr[i]; k < a.RowPtr[i+1]; k++ {
			if math.Abs(a.Val[k]-get(int(a.Col[k]), i)) > tol*maxv {
				return false
			}
		}
	}
	return true
}

func dot(a, b []float64) float64 {
	s := 0.0
	for i := range a {
		s += a[i] * b[i]
	}
	return s
}

// CGResult reports how a conjugate-gradient solve ended.
type CGResult struct {
	Iterations int
	Residual   float64 // final ‖b-Ax‖/‖b‖
	Converged  bool
}

// ErrSingular signals a non-positive-definite system (e.g. missing supports).
var ErrSingular = errors.New("system is singular or indefinite: the model is under-constrained (add supports / fixed values)")

// SolveCG solves A x = b with Jacobi-preconditioned CG. fixed (may be nil) marks
// constrained unknowns whose values are prescribed in x0: they are held exactly
// and their coupling is moved to the right-hand side (symmetric elimination).
func SolveCG(a *CSR, b []float64, fixed []bool, x0 []float64, tol float64, maxIter int) ([]float64, CGResult, error) {
	n := a.N
	if len(b) != n {
		return nil, CGResult{}, fmt.Errorf("rhs length %d != matrix size %d", len(b), n)
	}
	for _, v := range b {
		if math.IsNaN(v) || math.IsInf(v, 0) {
			return nil, CGResult{}, errors.New("right-hand side contains NaN/Inf")
		}
	}
	x := make([]float64, n)
	if x0 != nil {
		copy(x, x0)
	}
	isFixed := func(i int) bool { return fixed != nil && fixed[i] }
	// residual of the full initial guess, restricted to free rows (fixed values enter via A·x).
	r := make([]float64, n)
	ax := make([]float64, n)
	xf := make([]float64, n)
	bnorm := 0.0
	for i := 0; i < n; i++ {
		if isFixed(i) {
			xf[i] = x[i]
		}
	}
	a.MulVec(x, ax)
	for i := 0; i < n; i++ {
		if !isFixed(i) {
			r[i] = b[i] - ax[i]
		}
	}
	// norm used for the relative tolerance: of b - A x_fixed (free rows), so a good warm start still has to reduce r
	axf := make([]float64, n)
	a.MulVec(xf, axf)
	for i := 0; i < n; i++ {
		if !isFixed(i) {
			bnorm += (b[i] - axf[i]) * (b[i] - axf[i])
		}
	}
	bnorm = math.Sqrt(bnorm)
	finish := func(res CGResult) ([]float64, CGResult, error) {
		for i := 0; i < n; i++ {
			if isFixed(i) {
				x[i] = xf[i]
			}
		}
		return x, res, nil
	}
	if bnorm == 0 {
		return finish(CGResult{Converged: true})
	}
	diag := a.Diag()
	z := make([]float64, n)
	for i := range z {
		if isFixed(i) {
			continue
		}
		if diag[i] <= 0 {
			return nil, CGResult{}, ErrSingular
		}
		z[i] = r[i] / diag[i]
	}
	p := append([]float64(nil), z...)
	rz := dot(r, z)
	ap := make([]float64, n)
	if maxIter <= 0 {
		maxIter = 10 * n
	}
	res := CGResult{}
	for it := 1; it <= maxIter; it++ {
		a.MulVec(p, ap)
		for i := 0; i < n; i++ {
			if isFixed(i) {
				ap[i] = 0
			}
		}
		pap := dot(p, ap)
		if !(pap > 0) {
			return nil, CGResult{Iterations: it}, ErrSingular
		}
		alpha := rz / pap
		rn := 0.0
		for i := 0; i < n; i++ {
			x[i] += alpha * p[i]
			r[i] -= alpha * ap[i]
			rn += r[i] * r[i]
		}
		res.Iterations = it
		res.Residual = math.Sqrt(rn) / bnorm
		if res.Residual < tol {
			res.Converged = true
			break
		}
		for i := 0; i < n; i++ {
			if isFixed(i) {
				z[i] = 0
			} else {
				z[i] = r[i] / diag[i]
			}
		}
		rzNew := dot(r, z)
		beta := rzNew / rz
		rz = rzNew
		for i := 0; i < n; i++ {
			p[i] = z[i] + beta*p[i]
		}
	}
	if !res.Converged {
		return nil, res, fmt.Errorf("CG did not converge in %d iterations (residual %.3g)", res.Iterations, res.Residual)
	}
	return finish(res)
}
