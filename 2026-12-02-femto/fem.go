package main

import (
	"errors"
	"fmt"
	"math"
)

// elemGeom returns area and shape-function gradients (b_i = dN_i/dx, c_i = dN_i/dy).
func (m *Mesh) elemGeom(e int) (area float64, b, c [3]float64) {
	t := m.Tris[e]
	p0, p1, p2 := m.Nodes[t[0]], m.Nodes[t[1]], m.Nodes[t[2]]
	area = triArea(p0, p1, p2)
	b = [3]float64{(p1.Y - p2.Y) / (2 * area), (p2.Y - p0.Y) / (2 * area), (p0.Y - p1.Y) / (2 * area)}
	c = [3]float64{(p2.X - p1.X) / (2 * area), (p0.X - p2.X) / (2 * area), (p1.X - p0.X) / (2 * area)}
	return
}

func (m *Mesh) edgeLen(e int) float64 {
	return dist(m.Nodes[m.BEdges[e][0]], m.Nodes[m.BEdges[e][1]])
}

// recoverNodal averages per-element vector quantities to nodes, weighted by element area.
func (m *Mesh) recoverNodal(elem [][]float64, ncomp int) [][]float64 {
	out := make([][]float64, len(m.Nodes))
	for i := range out {
		out[i] = make([]float64, ncomp)
	}
	w := make([]float64, len(m.Nodes))
	for e, t := range m.Tris {
		a, _, _ := m.elemGeom(e)
		for _, v := range t {
			w[v] += a
			for k := 0; k < ncomp; k++ {
				out[v][k] += a * elem[e][k]
			}
		}
	}
	for i := range out {
		if w[i] > 0 {
			for k := range out[i] {
				out[i][k] /= w[i]
			}
		}
	}
	return out
}

// EdgeLoad2 is a per-boundary-edge vector traction (force per unit length).
type EdgeLoad2 struct {
	Edge   int
	Tx, Ty float64
}

// EdgeVal is a per-boundary-edge scalar (heat flux into the body, W/m).
type EdgeVal struct {
	Edge int
	Q    float64
}

// EdgeConv is a convective (Robin) boundary: flux = H (Tinf - T).
type EdgeConv struct {
	Edge    int
	H, Tinf float64
}

// ---------------------------------------------------------------- heat -----

// HeatProblem is -div(k grad T) = q with Dirichlet, Neumann and Robin boundaries.
type HeatProblem struct {
	Mesh   *Mesh
	K      float64
	Source float64 // volumetric heat generation per unit area
	RhoC   float64 // volumetric heat capacity (transient only)
	Fixed  map[int]float64
	Flux   []EdgeVal
	Conv   []EdgeConv
	Lumped bool // row-sum lumped mass for transient runs (no overshoot)
}

// HeatResult holds the temperature field and post-processed fluxes.
type HeatResult struct {
	T          []float64
	ElemFlux   [][]float64 // q = -k grad T per element (2 comps)
	NodalFlux  [][]float64
	CG         CGResult
	FixedHeat  map[int]float64 // nodal heat leaving through fixed-T nodes (f - K T)
	SourceIn   float64         // heat generated in the body plus prescribed boundary flux
	ConvOut    float64         // heat lost through convective boundaries ∫h(T-T∞)
	MinT, MaxT float64
}

func (p *HeatProblem) validate() error {
	if p.Mesh == nil || len(p.Mesh.Tris) == 0 {
		return errors.New("heat: empty mesh")
	}
	if !(p.K > 0) || math.IsInf(p.K, 0) {
		return fmt.Errorf("heat: conductivity k must be positive and finite, got %g", p.K)
	}
	for n, v := range p.Fixed {
		if n < 0 || n >= len(p.Mesh.Nodes) {
			return fmt.Errorf("heat: fixed node %d out of range", n)
		}
		if math.IsNaN(v) || math.IsInf(v, 0) {
			return fmt.Errorf("heat: fixed value at node %d is not finite", n)
		}
	}
	hasConv := false
	for _, c := range p.Conv {
		if c.H > 0 {
			hasConv = true
		}
		if c.H < 0 {
			return errors.New("heat: convection coefficient must be >= 0")
		}
	}
	return func() error {
		if len(p.Fixed) == 0 && !hasConv {
			return errors.New("heat: steady problem has no fixed temperature or convection boundary (pure Neumann is singular)")
		}
		return nil
	}()
}

// assembleHeat returns stiffness K (conduction + convection), consistent mass M, and load f.
func (p *HeatProblem) assemble(withMass bool) (*CSR, *CSR, []float64) {
	m := p.Mesh
	n := len(m.Nodes)
	kc := NewCOO(n)
	var mc *COO
	if withMass {
		mc = NewCOO(n)
	}
	f := make([]float64, n)
	for e, t := range m.Tris {
		a, b, c := m.elemGeom(e)
		for i := 0; i < 3; i++ {
			f[t[i]] += p.Source * a / 3
			for j := 0; j < 3; j++ {
				kc.Add(t[i], t[j], p.K*a*(b[i]*b[j]+c[i]*c[j]))
				if withMass {
					mm := p.RhoC * a / 12
					if i == j {
						mm *= 2
					}
					if p.Lumped {
						mm = 0
						if i == j {
							mm = p.RhoC * a / 3
						}
					}
					mc.Add(t[i], t[j], mm)
				}
			}
		}
	}
	for _, fl := range p.Flux {
		l := m.edgeLen(fl.Edge)
		be := m.BEdges[fl.Edge]
		f[be[0]] += fl.Q * l / 2
		f[be[1]] += fl.Q * l / 2
	}
	for _, cv := range p.Conv {
		l := m.edgeLen(cv.Edge)
		be := m.BEdges[cv.Edge]
		for i := 0; i < 2; i++ {
			for j := 0; j < 2; j++ {
				v := cv.H * l / 6
				if i == j {
					v *= 2
				}
				kc.Add(be[i], be[j], v)
			}
			f[be[i]] += cv.H * cv.Tinf * l / 2
		}
	}
	var mat *CSR
	if withMass {
		mat = mc.ToCSR()
	}
	return kc.ToCSR(), mat, f
}

func (p *HeatProblem) fixedMask() ([]bool, []float64) {
	n := len(p.Mesh.Nodes)
	mask := make([]bool, n)
	x0 := make([]float64, n)
	for k, v := range p.Fixed {
		mask[k] = true
		x0[k] = v
	}
	return mask, x0
}

// SolveSteady solves the steady-state problem.
func (p *HeatProblem) SolveSteady() (*HeatResult, error) {
	if err := p.validate(); err != nil {
		return nil, err
	}
	K, _, f := p.assemble(false)
	mask, x0 := p.fixedMask()
	T, cg, err := SolveCG(K, f, mask, x0, 1e-11, 0)
	if err != nil {
		return nil, fmt.Errorf("heat solve: %w", err)
	}
	return p.post(K, f, T, cg), nil
}

func (p *HeatProblem) post(K *CSR, f, T []float64, cg CGResult) *HeatResult {
	m := p.Mesh
	r := &HeatResult{T: T, CG: cg, FixedHeat: map[int]float64{}}
	ku := make([]float64, len(T))
	K.MulVec(T, ku)
	for n := range p.Fixed {
		r.FixedHeat[n] = f[n] - ku[n] // heat leaving through the fixed node
	}
	r.ElemFlux = make([][]float64, len(m.Tris))
	for e, t := range m.Tris {
		_, b, c := m.elemGeom(e)
		gx, gy := 0.0, 0.0
		for i := 0; i < 3; i++ {
			gx += b[i] * T[t[i]]
			gy += c[i] * T[t[i]]
		}
		r.ElemFlux[e] = []float64{-p.K * gx, -p.K * gy}
	}
	r.NodalFlux = m.recoverNodal(r.ElemFlux, 2)
	r.MinT, r.MaxT = math.Inf(1), math.Inf(-1)
	for _, v := range T {
		r.MinT, r.MaxT = math.Min(r.MinT, v), math.Max(r.MaxT, v)
	}
	for e, t := range m.Tris {
		a, _, _ := m.elemGeom(e)
		_ = t
		r.SourceIn += p.Source * a
	}
	for _, fl := range p.Flux {
		r.SourceIn += fl.Q * m.edgeLen(fl.Edge)
	}
	for _, cv := range p.Conv {
		be := m.BEdges[cv.Edge]
		l := m.edgeLen(cv.Edge)
		// exact integral of h(T-Tinf) for linear T on the edge
		r.ConvOut += cv.H * l * ((T[be[0]]+T[be[1]])/2 - cv.Tinf)
	}
	return r
}

// Frame is one stored time level of a transient run.
type Frame struct {
	Time float64
	T    []float64
}

// TransientResult is a time history.
type TransientResult struct {
	Frames []Frame
	Final  *HeatResult
	Steps  int
	CGIter int
}

// SolveTransient integrates RhoC dT/dt - div(k grad T) = q by implicit Euler from a uniform T0.
func (p *HeatProblem) SolveTransient(t0, dt float64, steps, snapshots int) (*TransientResult, error) {
	if err := p.validate(); err != nil {
		return nil, err
	}
	if !(p.RhoC > 0) {
		return nil, errors.New("transient: rho_c (volumetric heat capacity) must be positive")
	}
	if !(dt > 0) || steps < 1 {
		return nil, errors.New("transient: need dt > 0 and steps >= 1")
	}
	if snapshots < 1 {
		snapshots = 1
	}
	K, M, f := p.assemble(true)
	n := len(p.Mesh.Nodes)
	// A = M/dt + K
	ac := NewCOO(n)
	for i := 0; i < n; i++ {
		for k := K.RowPtr[i]; k < K.RowPtr[i+1]; k++ {
			ac.Add(i, int(K.Col[k]), K.Val[k])
		}
		for k := M.RowPtr[i]; k < M.RowPtr[i+1]; k++ {
			ac.Add(i, int(M.Col[k]), M.Val[k]/dt)
		}
	}
	A := ac.ToCSR()
	mask, _ := p.fixedMask()
	T := make([]float64, n)
	for i := range T {
		T[i] = t0
	}
	for k, v := range p.Fixed {
		T[k] = v
	}
	res := &TransientResult{Steps: steps}
	res.Frames = append(res.Frames, Frame{0, append([]float64(nil), T...)})
	every := steps / snapshots
	if every < 1 {
		every = 1
	}
	mt := make([]float64, n)
	rhs := make([]float64, n)
	var last CGResult
	for s := 1; s <= steps; s++ {
		M.MulVec(T, mt)
		for i := range rhs {
			rhs[i] = f[i] + mt[i]/dt
		}
		var err error
		var cg CGResult
		T, cg, err = SolveCG(A, rhs, mask, T, 1e-12, 0)
		if err != nil {
			return nil, fmt.Errorf("transient step %d: %w", s, err)
		}
		last = cg
		res.CGIter += cg.Iterations
		if s%every == 0 || s == steps {
			res.Frames = append(res.Frames, Frame{float64(s) * dt, append([]float64(nil), T...)})
		}
	}
	res.Final = p.post(K, f, T, last)
	return res, nil
}

// ------------------------------------------------------------- elastic -----

// ElasticProblem is linear plane stress/strain with constant-strain triangles.
type ElasticProblem struct {
	Mesh        *Mesh
	E, Nu       float64
	Thickness   float64
	PlaneStrain bool
	Body        [2]float64      // body force per unit volume (gx, gy)
	Fixed       map[int]float64 // dof (2*node+comp) -> prescribed displacement
	Tractions   []EdgeLoad2
}

// ElasticResult holds displacements and recovered stresses.
type ElasticResult struct {
	U           []float64   // 2 per node
	Stress      [][]float64 // per element σx,σy,τxy
	VonMises    []float64   // per element
	NodalStress [][]float64
	NodalVM     []float64
	MaxVM       float64
	MaxDisp     float64
	Energy      float64 // strain energy ½uᵀKu
	Reaction    map[int]float64
	CG          CGResult
	Load        [2]float64 // total applied force
}

func (p *ElasticProblem) dmat() [3][3]float64 {
	E, nu := p.E, p.Nu
	if p.PlaneStrain {
		c := E / ((1 + nu) * (1 - 2*nu))
		return [3][3]float64{{c * (1 - nu), c * nu, 0}, {c * nu, c * (1 - nu), 0}, {0, 0, c * (1 - 2*nu) / 2}}
	}
	c := E / (1 - nu*nu)
	return [3][3]float64{{c, c * nu, 0}, {c * nu, c, 0}, {0, 0, c * (1 - nu) / 2}}
}

func (p *ElasticProblem) validate() error {
	if p.Mesh == nil || len(p.Mesh.Tris) == 0 {
		return errors.New("elastic: empty mesh")
	}
	if !(p.E > 0) || math.IsInf(p.E, 0) {
		return fmt.Errorf("elastic: Young's modulus must be positive and finite, got %g", p.E)
	}
	maxNu := 0.5
	if !p.PlaneStrain {
		maxNu = 1
	}
	if !(p.Nu > -1) || !(p.Nu < maxNu) {
		return fmt.Errorf("elastic: Poisson ratio %g outside valid range (-1, %g)", p.Nu, maxNu)
	}
	if !(p.Thickness > 0) {
		return fmt.Errorf("elastic: thickness must be positive, got %g", p.Thickness)
	}
	nd := 2 * len(p.Mesh.Nodes)
	for d, v := range p.Fixed {
		if d < 0 || d >= nd {
			return fmt.Errorf("elastic: fixed dof %d out of range", d)
		}
		if math.IsNaN(v) || math.IsInf(v, 0) {
			return errors.New("elastic: fixed displacement is not finite")
		}
	}
	if len(p.Fixed) < 3 {
		return fmt.Errorf("elastic: only %d constrained dofs; need at least 3 to remove rigid-body motion", len(p.Fixed))
	}
	// rigid-body check: the constraints must pin both translations and rotation.
	// Equivalent: the constraint set must not admit a nonzero rigid motion u = (a - w y, b + w x).
	if !p.pinsRigidBody() {
		return errors.New("elastic: supports do not prevent all rigid-body motion (translation + rotation)")
	}
	return nil
}

// pinsRigidBody tests whether rigid motions (a,b,w) are all excluded by the fixed dofs.
func (p *ElasticProblem) pinsRigidBody() bool {
	// Each fixed dof gives one linear equation in (a,b,w): rows [1,0,-y] or [0,1,x]. Need rank 3.
	var rows [][3]float64
	for d := range p.Fixed {
		n, comp := d/2, d%2
		q := p.Mesh.Nodes[n]
		if comp == 0 {
			rows = append(rows, [3]float64{1, 0, -q.Y})
		} else {
			rows = append(rows, [3]float64{0, 1, q.X})
		}
	}
	return rank3(rows) == 3
}

func rank3(rows [][3]float64) int {
	m := append([][3]float64(nil), rows...)
	scale := 0.0
	for _, r := range m {
		for _, v := range r {
			scale = math.Max(scale, math.Abs(v))
		}
	}
	rank := 0
	for col := 0; col < 3 && rank < len(m); col++ {
		piv, best := -1, 1e-9*math.Max(scale, 1)
		for i := rank; i < len(m); i++ {
			if math.Abs(m[i][col]) > best {
				piv, best = i, math.Abs(m[i][col])
			}
		}
		if piv < 0 {
			continue
		}
		m[rank], m[piv] = m[piv], m[rank]
		for i := rank + 1; i < len(m); i++ {
			f := m[i][col] / m[rank][col]
			for k := col; k < 3; k++ {
				m[i][k] -= f * m[rank][k]
			}
		}
		rank++
	}
	return rank
}

func (p *ElasticProblem) assemble() (*CSR, []float64) {
	m := p.Mesh
	nd := 2 * len(m.Nodes)
	kc := NewCOO(nd)
	f := make([]float64, nd)
	D := p.dmat()
	for e, t := range m.Tris {
		a, b, c := m.elemGeom(e)
		var B [3][6]float64
		for i := 0; i < 3; i++ {
			B[0][2*i] = b[i]
			B[1][2*i+1] = c[i]
			B[2][2*i] = c[i]
			B[2][2*i+1] = b[i]
		}
		var DB [3][6]float64
		for i := 0; i < 3; i++ {
			for j := 0; j < 6; j++ {
				for k := 0; k < 3; k++ {
					DB[i][j] += D[i][k] * B[k][j]
				}
			}
		}
		for i := 0; i < 6; i++ {
			gi := 2*t[i/2] + i%2
			for j := 0; j < 6; j++ {
				s := 0.0
				for k := 0; k < 3; k++ {
					s += B[k][i] * DB[k][j]
				}
				kc.Add(gi, 2*t[j/2]+j%2, s*a*p.Thickness)
			}
			f[gi] += p.Body[i%2] * a * p.Thickness / 3
		}
	}
	for _, tr := range p.Tractions {
		be := m.BEdges[tr.Edge]
		l := m.edgeLen(tr.Edge)
		for _, nn := range be {
			f[2*nn] += tr.Tx * l * p.Thickness / 2
			f[2*nn+1] += tr.Ty * l * p.Thickness / 2
		}
	}
	return kc.ToCSR(), f
}

// Solve computes displacements and stresses.
func (p *ElasticProblem) Solve() (*ElasticResult, error) {
	if err := p.validate(); err != nil {
		return nil, err
	}
	K, f := p.assemble()
	nd := len(f)
	mask := make([]bool, nd)
	x0 := make([]float64, nd)
	for d, v := range p.Fixed {
		mask[d] = true
		x0[d] = v
	}
	u, cg, err := SolveCG(K, f, mask, x0, 1e-11, 0)
	if err != nil {
		return nil, fmt.Errorf("elastic solve: %w", err)
	}
	m := p.Mesh
	r := &ElasticResult{U: u, CG: cg, Reaction: map[int]float64{}}
	ku := make([]float64, nd)
	K.MulVec(u, ku)
	r.Energy = 0.5 * dot(u, ku)
	for d := range p.Fixed {
		r.Reaction[d] = ku[d] - f[d]
	}
	for i := 0; i < nd; i += 2 {
		r.Load[0] += f[i]
		r.Load[1] += f[i+1]
		r.MaxDisp = math.Max(r.MaxDisp, math.Hypot(u[i], u[i+1]))
	}
	D := p.dmat()
	r.Stress = make([][]float64, len(m.Tris))
	r.VonMises = make([]float64, len(m.Tris))
	vmElem := make([][]float64, len(m.Tris))
	for e, t := range m.Tris {
		_, b, c := m.elemGeom(e)
		var eps [3]float64
		for i := 0; i < 3; i++ {
			ux, uy := u[2*t[i]], u[2*t[i]+1]
			eps[0] += b[i] * ux
			eps[1] += c[i] * uy
			eps[2] += c[i]*ux + b[i]*uy
		}
		s := make([]float64, 3)
		for i := 0; i < 3; i++ {
			for k := 0; k < 3; k++ {
				s[i] += D[i][k] * eps[k]
			}
		}
		r.Stress[e] = s
		r.VonMises[e] = p.vonMises(s)
		vmElem[e] = []float64{r.VonMises[e]}
		r.MaxVM = math.Max(r.MaxVM, r.VonMises[e])
	}
	r.NodalStress = m.recoverNodal(r.Stress, 3)
	nv := m.recoverNodal(vmElem, 1)
	r.NodalVM = make([]float64, len(nv))
	for i := range nv {
		r.NodalVM[i] = nv[i][0]
	}
	return r, nil
}

func (p *ElasticProblem) vonMises(s []float64) float64 {
	sx, sy, t := s[0], s[1], s[2]
	if p.PlaneStrain {
		sz := p.Nu * (sx + sy)
		return math.Sqrt(math.Max(0, sx*sx+sy*sy+sz*sz-sx*sy-sy*sz-sz*sx+3*t*t))
	}
	return math.Sqrt(math.Max(0, sx*sx-sx*sy+sy*sy+3*t*t))
}
