package main

import (
	"math"
	"math/rand"
	"strings"
	"testing"
)

func uniform(h float64) SizeFn { return func(Pt) float64 { return h } }

func rectDomain(w, h float64) *Domain {
	return &Domain{Outer: []Pt{{0, 0}, {w, 0}, {w, h}, {0, h}}}
}

func f64(v float64) *float64 { return &v }

// ---- mesh ----

func TestMeshShapes(t *testing.T) {
	cases := map[string]*Domain{
		"square":   rectDomain(1, 1),
		"thin":     rectDomain(10, 1),
		"L":        {Outer: []Pt{{0, 0}, {2, 0}, {2, 1}, {1, 1}, {1, 2}, {0, 2}}},
		"holes":    {Outer: []Pt{{0, 0}, {4, 0}, {4, 3}, {0, 3}}, Holes: [][]Pt{CirclePoly(1, 1.5, 0.5, 30), CirclePoly(3, 1.5, 0.4, 24)}},
		"cw-ring":  {Outer: []Pt{{0, 0}, {0, 1}, {1, 1}, {1, 0}}}, // clockwise input is re-oriented
		"triangle": {Outer: []Pt{{0, 0}, {1, 0}, {0.3, 0.9}}},
	}
	for name, d := range cases {
		m, err := GenerateMesh(d, uniform(0.1))
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		q := m.Quality()
		if math.Abs(sumArea(m)-d.Area()) > 1e-9 {
			t.Errorf("%s: area %g != %g", name, sumArea(m), d.Area())
		}
		if q.MinAngle < 10 {
			t.Errorf("%s: min angle %.1f too small", name, q.MinAngle)
		}
		// every boundary edge lies on the true boundary
		for _, e := range m.BEdges {
			mid := m.Nodes[e[0]].Add(m.Nodes[e[1]]).Scale(0.5)
			if d.BoundaryDist(mid) > 0.05*0.1+1e-6 && name != "holes" {
				t.Errorf("%s: boundary edge midpoint %v is %g from the boundary", name, mid, d.BoundaryDist(mid))
			}
		}
		// Euler: V - E + F = 1 - holes
		edges := map[[2]int]bool{}
		for _, tr := range m.Tris {
			for k := 0; k < 3; k++ {
				a, b := tr[k], tr[(k+1)%3]
				if a > b {
					a, b = b, a
				}
				edges[[2]int{a, b}] = true
			}
		}
		if chi := len(m.Nodes) - len(edges) + len(m.Tris); chi != 1-len(d.Holes) {
			t.Errorf("%s: Euler characteristic %d, want %d", name, chi, 1-len(d.Holes))
		}
	}
}

func TestMeshGradedSize(t *testing.T) {
	d := rectDomain(2, 1)
	size := func(p Pt) float64 { return 0.04 + 0.2*p.X/2 }
	m, err := GenerateMesh(d, size)
	if err != nil {
		t.Fatal(err)
	}
	left, right := 0, 0
	for _, tr := range m.Tris {
		c := m.Nodes[tr[0]].Add(m.Nodes[tr[1]]).Add(m.Nodes[tr[2]]).Scale(1.0 / 3)
		if c.X < 0.5 {
			left++
		} else if c.X > 1.5 {
			right++
		}
	}
	if left < 3*right {
		t.Errorf("grading failed: %d elements near fine side vs %d near coarse side", left, right)
	}
}

func TestMeshRejectsBadDomains(t *testing.T) {
	bad := map[string]*Domain{
		"two points":   {Outer: []Pt{{0, 0}, {1, 0}}},
		"zero area":    {Outer: []Pt{{0, 0}, {1, 0}, {2, 0}}},
		"bowtie":       {Outer: []Pt{{0, 0}, {1, 1}, {1, 0}, {0, 1}}},
		"hole outside": {Outer: []Pt{{0, 0}, {1, 0}, {1, 1}, {0, 1}}, Holes: [][]Pt{CirclePoly(5, 5, 0.2, 12)}},
		"hole crosses": {Outer: []Pt{{0, 0}, {1, 0}, {1, 1}, {0, 1}}, Holes: [][]Pt{CirclePoly(1, 0.5, 0.3, 12)}},
		"nan":          {Outer: []Pt{{0, 0}, {math.NaN(), 0}, {1, 1}}},
	}
	for name, d := range bad {
		if _, err := GenerateMesh(d, uniform(0.1)); err == nil {
			t.Errorf("%s: expected an error", name)
		}
	}
	if _, err := GenerateMesh(rectDomain(1, 1), uniform(1e-4)); err == nil {
		t.Error("absurdly fine mesh should be refused")
	}
}

// ---- sparse / CG ----

func TestCGAgainstDense(t *testing.T) {
	rng := rand.New(rand.NewSource(3))
	n := 40
	// SPD: A = B Bᵀ + n I
	B := make([][]float64, n)
	for i := range B {
		B[i] = make([]float64, n)
		for j := range B[i] {
			if rng.Float64() < 0.3 {
				B[i][j] = rng.NormFloat64()
			}
		}
	}
	c := NewCOO(n)
	dense := make([][]float64, n)
	for i := range dense {
		dense[i] = make([]float64, n)
		for j := 0; j < n; j++ {
			s := 0.0
			for k := 0; k < n; k++ {
				s += B[i][k] * B[j][k]
			}
			if i == j {
				s += float64(n)
			}
			dense[i][j] = s
			// split each entry in two to exercise duplicate merging
			c.Add(i, j, s/2)
			c.Add(i, j, s/2)
		}
	}
	A := c.ToCSR()
	if !A.IsSymmetric(1e-12) {
		t.Fatal("expected symmetric")
	}
	xs := make([]float64, n)
	for i := range xs {
		xs[i] = rng.NormFloat64()
	}
	b := make([]float64, n)
	for i := range b {
		for j := range xs {
			b[i] += dense[i][j] * xs[j]
		}
	}
	x, res, err := SolveCG(A, b, nil, nil, 1e-13, 0)
	if err != nil || !res.Converged {
		t.Fatalf("cg: %v %+v", err, res)
	}
	for i := range x {
		if math.Abs(x[i]-xs[i]) > 1e-8 {
			t.Fatalf("x[%d]=%g want %g", i, x[i], xs[i])
		}
	}
	// constrained: fix x[0], x[5] to given values and check the remaining solve matches
	fixed := make([]bool, n)
	fixed[0], fixed[5] = true, true
	x0 := make([]float64, n)
	x0[0], x0[5] = 2, -3
	y, _, err := SolveCG(A, b, fixed, x0, 1e-13, 0)
	if err != nil {
		t.Fatal(err)
	}
	if y[0] != 2 || y[5] != -3 {
		t.Fatal("fixed values not preserved")
	}
	// free rows must satisfy A y = b exactly
	ay := make([]float64, n)
	A.MulVec(y, ay)
	for i := range ay {
		if !fixed[i] && math.Abs(ay[i]-b[i]) > 1e-8 {
			t.Fatalf("row %d residual %g", i, ay[i]-b[i])
		}
	}
}

func TestCGDetectsSingular(t *testing.T) {
	c := NewCOO(2)
	c.Add(0, 0, 1)
	c.Add(0, 1, -1)
	c.Add(1, 0, -1)
	c.Add(1, 1, 1)
	_, _, err := SolveCG(c.ToCSR(), []float64{1, 1}, nil, nil, 1e-12, 50)
	if err == nil {
		t.Fatal("expected failure on a singular system with inconsistent rhs")
	}
	if _, _, err := SolveCG(c.ToCSR(), []float64{1}, nil, nil, 1e-12, 5); err == nil {
		t.Fatal("length mismatch must error")
	}
	if _, _, err := SolveCG(c.ToCSR(), []float64{math.NaN(), 0}, nil, nil, 1e-12, 5); err == nil {
		t.Fatal("NaN rhs must error")
	}
}

// ---- heat ----

func squareHeat(t *testing.T, h float64) (*HeatProblem, *HeatResult) {
	m, err := GenerateMesh(rectDomain(1, 1), uniform(h))
	if err != nil {
		t.Fatal(err)
	}
	p := &HeatProblem{Mesh: m, K: 1, Source: 1, Fixed: map[int]float64{}}
	for i, q := range m.Nodes {
		if m.OnBound[i] && (q.X < 1e-9 || q.X > 1-1e-9 || q.Y < 1e-9 || q.Y > 1-1e-9) {
			p.Fixed[i] = 0
		}
	}
	r, err := p.SolveSteady()
	if err != nil {
		t.Fatal(err)
	}
	return p, r
}

func TestPoissonConvergence(t *testing.T) {
	// Unit square, T=0 on all sides, -ΔT = 1 → T(½,½) = 0.0736713532...
	const exact = 0.07367135328
	prev := math.Inf(1)
	var errs []float64
	for _, h := range []float64{0.2, 0.1, 0.05, 0.025} {
		p, r := squareHeat(t, h)
		v, ok := p.Mesh.EvalNodal(r.T, Pt{0.5, 0.5})
		if !ok {
			t.Fatal("center not found")
		}
		e := math.Abs(v - exact)
		errs = append(errs, e)
		if e >= prev*1.2 {
			t.Errorf("h=%g: error %g did not shrink (prev %g)", h, e, prev)
		}
		prev = e
	}
	// measured order between coarsest and finest (h ratio 8): expect ≈ 2
	order := math.Log(errs[0]/errs[3]) / math.Log(8)
	if order < 1.4 {
		t.Errorf("convergence order %.2f < 1.4 (errors %v)", order, errs)
	}
	if errs[3] > 2e-4 {
		t.Errorf("finest error %g too large", errs[3])
	}
}

func TestHeatEnergyBalance(t *testing.T) {
	p, r := squareHeat(t, 0.07)
	out := 0.0
	for _, v := range r.FixedHeat {
		out += v
	}
	want := p.Source * 1.0 // q × area
	if math.Abs(out-want) > 1e-8 || math.Abs(r.SourceIn-want) > 1e-8 {
		t.Errorf("heat out %g in %g want %g", out, r.SourceIn, want)
	}
}

func TestHeatLinearPatch(t *testing.T) {
	// T = 3x + 2y + 1 is reproduced exactly with Dirichlet data on all boundary nodes, no source.
	m, _ := GenerateMesh(&Domain{Outer: []Pt{{0, 0}, {2, 0}, {2, 1}, {1, 1}, {1, 2}, {0, 2}}}, uniform(0.15))
	p := &HeatProblem{Mesh: m, K: 2.5, Fixed: map[int]float64{}}
	for i, q := range m.Nodes {
		if m.OnBound[i] {
			p.Fixed[i] = 3*q.X + 2*q.Y + 1
		}
	}
	r, err := p.SolveSteady()
	if err != nil {
		t.Fatal(err)
	}
	for i, q := range m.Nodes {
		if math.Abs(r.T[i]-(3*q.X+2*q.Y+1)) > 1e-8 {
			t.Fatalf("node %d: %g want %g", i, r.T[i], 3*q.X+2*q.Y+1)
		}
	}
	for _, f := range r.ElemFlux {
		if math.Abs(f[0]+2.5*3) > 1e-7 || math.Abs(f[1]+2.5*2) > 1e-7 {
			t.Fatalf("flux %v want (-7.5,-5)", f)
		}
	}
}

func TestHeatNeumannAndConvection(t *testing.T) {
	// 1D-like bar 4×1: T=100 on left, uniform inward flux q on right wall with convection absent:
	// insulated top/bottom. With flux -q (i.e. heat leaving) steady T(x)=100 - ... linear: k*dT/dx = ...
	m, _ := GenerateMesh(rectDomain(4, 1), uniform(0.1))
	p := &HeatProblem{Mesh: m, K: 2, Fixed: map[int]float64{}}
	for i, q := range m.Nodes {
		if q.X < 1e-9 {
			p.Fixed[i] = 100
		}
	}
	for e, be := range m.BEdges {
		if m.Nodes[be[0]].X > 4-1e-9 && m.Nodes[be[1]].X > 4-1e-9 {
			p.Flux = append(p.Flux, EdgeVal{e, -10}) // 10 W/m leaves through the right wall (length 1)
		}
	}
	r, err := p.SolveSteady()
	if err != nil {
		t.Fatal(err)
	}
	// q = -k dT/dx = 10 W/m² flowing right → dT/dx = -5 → T(4)=80
	v, _ := m.EvalNodal(r.T, Pt{4, 0.5})
	if math.Abs(v-80) > 1e-6 {
		t.Errorf("T(4)=%g want 80", v)
	}
	// Add convection on right wall instead: -k dT/dx = h (T - Tinf)
	p.Flux = nil
	for e, be := range m.BEdges {
		if m.Nodes[be[0]].X > 4-1e-9 && m.Nodes[be[1]].X > 4-1e-9 {
			p.Conv = append(p.Conv, EdgeConv{e, 5, 20})
		}
	}
	r, err = p.SolveSteady()
	if err != nil {
		t.Fatal(err)
	}
	// T(x)=100 - g x ; flux = k g = h (T(4)-20) → 2g = 5 (80 - 4g) → g = 400/22
	g := 400.0 / 22
	v, _ = m.EvalNodal(r.T, Pt{4, 0.5})
	if math.Abs(v-(100-4*g)) > 1e-6 {
		t.Errorf("convection T(4)=%g want %g", v, 100-4*g)
	}
}

func TestHeatRejectsBadProblems(t *testing.T) {
	m, _ := GenerateMesh(rectDomain(1, 1), uniform(0.2))
	if _, err := (&HeatProblem{Mesh: m, K: 1}).SolveSteady(); err == nil {
		t.Error("pure Neumann must be rejected")
	}
	if _, err := (&HeatProblem{Mesh: m, K: -1, Fixed: map[int]float64{0: 1}}).SolveSteady(); err == nil {
		t.Error("negative k must be rejected")
	}
	if _, err := (&HeatProblem{Mesh: m, K: 1, Fixed: map[int]float64{9999: 1}}).SolveSteady(); err == nil {
		t.Error("out-of-range node must be rejected")
	}
	if _, err := (&HeatProblem{Mesh: m, K: 1, Fixed: map[int]float64{0: math.NaN()}}).SolveSteady(); err == nil {
		t.Error("NaN temperature must be rejected")
	}
}

// ---- elasticity ----

func TestElasticPatchTest(t *testing.T) {
	// Uniaxial tension on a rectangle: σx = s everywhere, exactly reproduced by CST.
	for _, plane := range []bool{false, true} {
		m, err := GenerateMesh(rectDomain(3, 1), uniform(0.2))
		if err != nil {
			t.Fatal(err)
		}
		E, nu, s := 200e3, 0.3, 50.0
		p := &ElasticProblem{Mesh: m, E: E, Nu: nu, Thickness: 2, PlaneStrain: plane, Fixed: map[int]float64{}}
		for i, q := range m.Nodes {
			if q.X < 1e-9 {
				p.Fixed[2*i] = 0
			}
			if q.X < 1e-9 && q.Y < 1e-9 {
				p.Fixed[2*i+1] = 0
			}
		}
		for e, be := range m.BEdges {
			if m.Nodes[be[0]].X > 3-1e-9 && m.Nodes[be[1]].X > 3-1e-9 {
				p.Tractions = append(p.Tractions, EdgeLoad2{e, s, 0})
			}
		}
		r, err := p.Solve()
		if err != nil {
			t.Fatal(err)
		}
		for e, st := range r.Stress {
			if math.Abs(st[0]-s) > 1e-6 || math.Abs(st[1]) > 1e-6 || math.Abs(st[2]) > 1e-6 {
				t.Fatalf("plane-strain=%v elem %d stress %v want (%g,0,0)", plane, e, st, s)
			}
		}
		// displacement field: ux = s x / E' (plane strain uses E/(1-ν²))
		Ep := E
		if plane {
			Ep = E / (1 - nu*nu)
		}
		for i, q := range m.Nodes {
			if math.Abs(r.U[2*i]-s*q.X/Ep) > 1e-9 {
				t.Fatalf("ux at node %d = %g want %g", i, r.U[2*i], s*q.X/Ep)
			}
		}
		// equilibrium: reactions cancel applied force = s * height * thickness
		rx := 0.0
		for d, v := range p.Fixed {
			_ = v
			if d%2 == 0 {
				rx += r.Reaction[d]
			}
		}
		if math.Abs(rx+s*1*2) > 1e-6 || math.Abs(r.Load[0]-s*2) > 1e-9 {
			t.Errorf("reaction %g, load %g want ∓%g", rx, r.Load[0], s*2)
		}
		// energy: ½ ∫σ:ε = ½ (s²/E') × area × thickness
		want := 0.5 * s * s / Ep * 3 * 1 * 2
		if math.Abs(r.Energy-want) > 1e-8*want {
			t.Errorf("energy %g want %g", r.Energy, want)
		}
		// von Mises under uniaxial stress equals |σ| for plane stress
		if !plane && math.Abs(r.MaxVM-s) > 1e-6 {
			t.Errorf("von Mises %g want %g", r.MaxVM, s)
		}
	}
}

func TestElasticCantilever(t *testing.T) {
	// L=8, H=1, tip shear P at the free end. Euler–Bernoulli + shear: δ = PL³/(3EI) + PL/(κGA).
	L, H, E, nu, P := 8.0, 1.0, 1000.0, 0.3, 1.0
	I := H * H * H / 12
	beam := P * L * L * L / (3 * E * I)
	shear := 1.2 * P * L / (E / (2 * (1 + nu)) * H)
	theory := beam + shear
	var errs []float64
	for _, h := range []float64{0.25, 0.125} {
		m, err := GenerateMesh(rectDomain(L, H), uniform(h))
		if err != nil {
			t.Fatal(err)
		}
		p := &ElasticProblem{Mesh: m, E: E, Nu: nu, Thickness: 1, Fixed: map[int]float64{}}
		for i, q := range m.Nodes {
			if q.X < 1e-9 {
				p.Fixed[2*i], p.Fixed[2*i+1] = 0, 0
			}
		}
		for e, be := range m.BEdges {
			if m.Nodes[be[0]].X > L-1e-9 && m.Nodes[be[1]].X > L-1e-9 {
				p.Tractions = append(p.Tractions, EdgeLoad2{e, 0, -P / H})
			}
		}
		r, err := p.Solve()
		if err != nil {
			t.Fatal(err)
		}
		// mean tip deflection
		sum, cnt := 0.0, 0
		for i, q := range m.Nodes {
			if q.X > L-1e-9 {
				sum += -r.U[2*i+1]
				cnt++
			}
		}
		errs = append(errs, math.Abs(sum/float64(cnt)-theory)/theory)
		ry := 0.0
		for d, v := range r.Reaction {
			if d%2 == 1 {
				ry += v
			}
		}
		if math.Abs(ry-P) > 1e-8 {
			t.Errorf("vertical reaction %g want %g", ry, P)
		}
	}
	if errs[1] >= errs[0] {
		t.Errorf("refinement did not improve tip deflection: %v", errs)
	}
	if errs[1] > 0.15 {
		t.Errorf("tip deflection error %.1f%% too large", 100*errs[1])
	}
}

func TestElasticRejectsBadProblems(t *testing.T) {
	m, _ := GenerateMesh(rectDomain(1, 1), uniform(0.25))
	base := func() *ElasticProblem {
		return &ElasticProblem{Mesh: m, E: 1, Nu: 0.3, Thickness: 1, Fixed: map[int]float64{0: 0, 1: 0, 3: 0}}
	}
	// pin ux,uy at node 0 and uy at another node → pins rotation only if second node not on the same x... check explicit
	cases := map[string]func(*ElasticProblem){
		"neg E":        func(p *ElasticProblem) { p.E = -1 },
		"nu too big":   func(p *ElasticProblem) { p.Nu = 0.5; p.PlaneStrain = true },
		"nu=-1":        func(p *ElasticProblem) { p.Nu = -1 },
		"zero thick":   func(p *ElasticProblem) { p.Thickness = 0 },
		"too few dofs": func(p *ElasticProblem) { p.Fixed = map[int]float64{0: 0, 1: 0} },
		"bad dof":      func(p *ElasticProblem) { p.Fixed[9999] = 0 },
		"nan disp":     func(p *ElasticProblem) { p.Fixed[0] = math.NaN() },
		"only ux":      func(p *ElasticProblem) { p.Fixed = map[int]float64{0: 0, 2: 0, 4: 0, 6: 0} },
	}
	for name, mut := range cases {
		p := base()
		mut(p)
		if _, err := p.Solve(); err == nil {
			t.Errorf("%s: expected error", name)
		}
	}
	// rotation not pinned: both nodes on the same vertical line, all ux/uy fixed there is OK (2 pts pin rotation);
	// but fixing two nodes' ux only and one uy at a node collinear in the pinned direction is rigid-body free.
	var a, b int = -1, -1
	for i, q := range m.Nodes {
		if q.X < 1e-9 && q.Y < 1e-9 {
			a = i
		}
		if q.X < 1e-9 && q.Y > 1-1e-9 {
			b = i
		}
	}
	p := base()
	p.Fixed = map[int]float64{2 * a: 0, 2*a + 1: 0, 2 * b: 0} // pins ux at two points on x=0, uy at one: rotation pinned? ux(a),ux(b) pins w since y differs
	if _, err := p.Solve(); err != nil {
		t.Errorf("valid 3-dof pinning rejected: %v", err)
	}
	p.Fixed = map[int]float64{2 * a: 0, 2*a + 1: 0, 2*b + 1: 0} // uy at two points with same x → rotation free
	if _, err := p.Solve(); err == nil || !strings.Contains(err.Error(), "rigid") {
		t.Errorf("rotation-free pinning should be rejected, got %v", err)
	}
}

// ---- transient ----

func TestTransientApproachesSteady(t *testing.T) {
	m, _ := GenerateMesh(rectDomain(1, 1), uniform(0.1))
	p := &HeatProblem{Mesh: m, K: 1, RhoC: 1, Source: 1, Fixed: map[int]float64{}}
	for i, q := range m.Nodes {
		if q.X < 1e-9 || q.X > 1-1e-9 || q.Y < 1e-9 || q.Y > 1-1e-9 {
			p.Fixed[i] = 0
		}
	}
	steady, err := p.SolveSteady()
	if err != nil {
		t.Fatal(err)
	}
	tr, err := p.SolveTransient(0, 0.02, 400, 10)
	if err != nil {
		t.Fatal(err)
	}
	for i := range steady.T {
		if math.Abs(tr.Final.T[i]-steady.T[i]) > 1e-4 {
			t.Fatalf("node %d: transient %g steady %g", i, tr.Final.T[i], steady.T[i])
		}
	}
	// monotone heating from T0=0 under positive source; frames strictly increasing in time
	prevMax := -1.0
	for i, fr := range tr.Frames {
		mx := 0.0
		for _, v := range fr.T {
			mx = math.Max(mx, v)
		}
		if mx < prevMax-1e-12 {
			t.Errorf("frame %d: max T decreased", i)
		}
		prevMax = mx
		if i > 0 && fr.Time <= tr.Frames[i-1].Time {
			t.Errorf("non-increasing frame times")
		}
	}
	if _, err := p.SolveTransient(0, 0, 10, 1); err == nil {
		t.Error("dt=0 must error")
	}
	p.RhoC = 0
	if _, err := p.SolveTransient(0, 0.1, 10, 1); err == nil {
		t.Error("rho_c=0 must error")
	}
}

func TestTransientExactDecayRate(t *testing.T) {
	// T=0 on boundary, no source, initial T0=1: dominant mode decays as exp(-2π² k t/ρc) (unit square).
	m, _ := GenerateMesh(rectDomain(1, 1), uniform(0.04))
	p := &HeatProblem{Mesh: m, K: 1, RhoC: 1, Fixed: map[int]float64{}}
	for i, q := range m.Nodes {
		if q.X < 1e-9 || q.X > 1-1e-9 || q.Y < 1e-9 || q.Y > 1-1e-9 {
			p.Fixed[i] = 0
		}
	}
	dt := 0.001
	tr, err := p.SolveTransient(1, dt, 100, 100)
	if err != nil {
		t.Fatal(err)
	}
	a, _ := m.EvalNodal(tr.Frames[50].T, Pt{.5, .5})
	b, _ := m.EvalNodal(tr.Frames[100].T, Pt{.5, .5})
	rate := -math.Log(b/a) / (50 * dt)
	want := 2 * math.Pi * math.Pi
	if math.Abs(rate-want)/want > 0.04 {
		t.Errorf("decay rate %g want %g", rate, want)
	}
}
