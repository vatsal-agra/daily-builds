package main

import (
	"math"
	"math/rand"
	"reflect"
	"strings"
	"testing"
)

// Regression tests for every issue recorded in REVIEW.md.

func TestMeshDeterministic(t *testing.T) { // R-09
	d := &Domain{Outer: []Pt{{0, 0}, {4, 0}, {4, 3}, {0, 3}}, Holes: [][]Pt{CirclePoly(2, 1.5, 0.6, 30)}}
	a, err := GenerateMesh(d, uniform(0.2))
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 5; i++ {
		b, _ := GenerateMesh(d, uniform(0.2))
		if !reflect.DeepEqual(a.Nodes, b.Nodes) || !reflect.DeepEqual(a.Tris, b.Tris) {
			t.Fatal("mesh differs between runs")
		}
	}
}

func TestMeshFuzz(t *testing.T) { // R-01: cocircular/collinear robustness
	rng := rand.New(rand.NewSource(11))
	ok := 0
	for it := 0; it < 120; it++ {
		// star-shaped polygon around origin
		n := 5 + rng.Intn(9)
		var outer []Pt
		for i := 0; i < n; i++ {
			a := 2 * math.Pi * float64(i) / float64(n)
			r := 3 + 2*rng.Float64()
			outer = append(outer, Pt{r * math.Cos(a), r * math.Sin(a)})
		}
		d := &Domain{Outer: outer}
		if rng.Intn(2) == 0 {
			d.Holes = append(d.Holes, CirclePoly(0.3*rng.Float64()-0.15, 0.3*rng.Float64()-0.15, 0.4+0.5*rng.Float64(), 20))
		}
		h := 0.25 + 0.4*rng.Float64()
		m, err := GenerateMesh(d, uniform(h))
		if err != nil {
			// errors are allowed only if they are explicit, never panics/invalid meshes
			if err.Error() == "" {
				t.Fatal("empty error")
			}
			continue
		}
		ok++
		if err := m.Validate(d.Area()); err != nil {
			t.Fatalf("iteration %d: %v", it, err)
		}
	}
	if ok < 100 {
		t.Errorf("only %d/120 random domains meshed", ok)
	}
}

func TestMeshRejectsNarrowAndNested(t *testing.T) { // R-03..R-06
	sq := []Pt{{0, 0}, {4, 0}, {4, 4}, {0, 4}}
	cases := map[string]*Domain{
		"nested":   {Outer: sq, Holes: [][]Pt{CirclePoly(2, 2, 1, 24), CirclePoly(2, 2, 0.4, 16)}},
		"tangent":  {Outer: sq, Holes: [][]Pt{CirclePoly(1, 2, 1, 24)}},
		"sliver":   {Outer: sq, Holes: [][]Pt{{{0.05, 1}, {3, 1}, {3, 2}, {0.05, 2}}}},
		"repeated": {Outer: []Pt{{0, 0}, {1, 0}, {1, 0}, {1, 1}, {0, 1}}},
	}
	for name, d := range cases {
		if _, err := GenerateMesh(d, uniform(0.3)); err == nil {
			t.Errorf("%s: expected an error", name)
		}
	}
	if _, err := GenerateMesh(rectDomain(1, 1), uniform(50)); err == nil || !strings.Contains(err.Error(), "smaller h") {
		t.Errorf("huge h should be refused with advice, got %v", err)
	}
}

func TestScaleInvariance(t *testing.T) { // R-07: millimetre-scale and kilometre-scale models behave the same
	for _, scale := range []float64{1e-6, 1e-3, 1, 1e3} {
		d := rectDomain(2*scale, scale)
		m, err := GenerateMesh(d, uniform(0.1*scale))
		if err != nil {
			t.Fatalf("scale %g: %v", scale, err)
		}
		if m.Quality().MinAngle < 15 {
			t.Errorf("scale %g: min angle %.1f", scale, m.Quality().MinAngle)
		}
		p := &ElasticProblem{Mesh: m, E: 1e9, Nu: 0.25, Thickness: scale, Fixed: map[int]float64{}}
		for i, q := range m.Nodes {
			if q.X < 1e-9*scale {
				p.Fixed[2*i], p.Fixed[2*i+1] = 0, 0
			}
		}
		for e, be := range m.BEdges {
			if m.Nodes[be[0]].X > 2*scale*(1-1e-9) && m.Nodes[be[1]].X > 2*scale*(1-1e-9) {
				p.Tractions = append(p.Tractions, EdgeLoad2{e, 1e6, 0})
			}
		}
		r, err := p.Solve()
		if err != nil {
			t.Fatalf("scale %g: %v", scale, err)
		}
		// stress is scale-free: ≈1e6 away from the clamp
		if r.MaxVM < 0.9e6 || r.MaxVM > 1.8e6 {
			t.Errorf("scale %g: max von Mises %g", scale, r.MaxVM)
		}
	}
}

func TestPressureSign(t *testing.T) { // R-08: positive pressure compresses
	scn := `{"domain":{"rect":[0,0,2,1]},"h":0.2,"physics":"elastic","material":{"E":1000,"nu":0.3},
	 "fixed":[{"region":{"xmin":0,"xmax":0},"ux":0},{"region":{"xmin":0,"xmax":0,"ymin":0,"ymax":0},"uy":0}],
	 "loads":[{"region":{"xmin":2,"xmax":2},"pressure":5}]}`
	s, err := ParseScene([]byte(scn))
	if err != nil {
		t.Fatal(err)
	}
	sol, err := RunScene(s)
	if err != nil {
		t.Fatal(err)
	}
	for _, st := range sol.Elastic.Stress {
		if math.Abs(st[0]+5) > 1e-6 {
			t.Fatalf("σx=%g, want -5 (compressive)", st[0])
		}
	}
}

func TestSceneStrictness(t *testing.T) { // R-02, R-10..R-13
	good := `"h":0.2,"physics":"heat","material":{"k":1},"fixed":[{"region":{"xmin":0,"xmax":0},"value":1}]`
	bad := map[string]string{
		"rect len 3":        `{"domain":{"rect":[0,0,1]},` + good + `}`,
		"rect len 5":        `{"domain":{"rect":[0,0,1,1,9]},` + good + `}`,
		"circle len 4":      `{"domain":{"rect":[0,0,4,4],"holes":[{"circle":[1,1,0.3,9]}]},` + good + `}`,
		"outer pair len":    `{"domain":{"outer":[[0,0],[1,0,5],[1,1]]},` + good + `}`,
		"empty region":      `{"domain":{"rect":[0,0,1,1]},"h":0.2,"physics":"heat","material":{"k":1},"fixed":[{"region":{},"value":1}]}`,
		"empty circle":      `{"domain":{"rect":[0,0,1,1]},"h":0.2,"physics":"heat","material":{"k":1},"fixed":[{"region":{"circle":[]},"value":1}]}`,
		"unknown field":     `{"domain":{"rect":[0,0,1,1]},"hh":1,` + good + `}`,
		"bad physics":       `{"domain":{"rect":[0,0,1,1]},"h":0.2,"physics":"plasma","material":{"k":1}}`,
		"elastic w/ k":      `{"domain":{"rect":[0,0,1,1]},"h":0.2,"physics":"elastic","material":{"k":1,"E":1,"nu":0.3},"fixed":[{"region":{"xmin":0,"xmax":0},"ux":0}]}`,
		"heat w/ E":         `{"domain":{"rect":[0,0,1,1]},"h":0.2,"physics":"heat","material":{"k":1,"E":5},"fixed":[{"region":{"xmin":0,"xmax":0},"value":1}]}`,
		"traction heat":     `{"domain":{"rect":[0,0,1,1]},"h":0.2,"physics":"heat","material":{"k":1},"fixed":[{"region":{"xmin":0,"xmax":0},"value":1}],"loads":[{"region":{"xmin":1},"traction":[1,0]}]}`,
		"two load kinds":    `{"domain":{"rect":[0,0,1,1]},"h":0.2,"physics":"heat","material":{"k":1},"fixed":[{"region":{"xmin":0,"xmax":0},"value":1}],"loads":[{"region":{"xmin":1},"flux":1,"convection":{"h":1,"T":1}}]}`,
		"transient nil":     `{"domain":{"rect":[0,0,1,1]},"h":0.2,"physics":"transient","material":{"k":1,"rho_c":1},"fixed":[{"region":{"xmin":0,"xmax":0},"value":1}]}`,
		"transient dt<0":    `{"domain":{"rect":[0,0,1,1]},"h":0.2,"physics":"transient","material":{"k":1,"rho_c":1},"transient":{"initial":0,"dt":-1,"steps":4},"fixed":[{"region":{"xmin":0,"xmax":0},"value":1}]}`,
		"transient on heat": `{"domain":{"rect":[0,0,1,1]},` + good + `,"transient":{"initial":0,"dt":1,"steps":4}}`,
		"traction len":      `{"domain":{"rect":[0,0,1,1]},"h":0.2,"physics":"elastic","material":{"E":1,"nu":0.3},"fixed":[{"region":{"xmin":0,"xmax":0},"ux":0,"uy":0}],"loads":[{"region":{"xmin":1},"traction":[1]}]}`,
		"k missing":         `{"domain":{"rect":[0,0,1,1]},"h":0.2,"physics":"heat","fixed":[{"region":{"xmin":0,"xmax":0},"value":1}]}`,
		"E missing":         `{"domain":{"rect":[0,0,1,1]},"h":0.2,"physics":"elastic","fixed":[{"region":{"xmin":0,"xmax":0},"ux":0,"uy":0}]}`,
	}
	for name, js := range bad {
		s, err := ParseScene([]byte(js))
		if err == nil {
			_, err = RunScene(s)
		}
		if err == nil {
			t.Errorf("%s: expected an error", name)
		}
	}
	if _, err := ParseScene([]byte(`{"domain":{"rect":[0,0,1,1]},` + good + `} trailing`)); err == nil {
		t.Error("trailing garbage must be rejected")
	}
}

func TestWarningsForTrivialScenes(t *testing.T) { // R-14
	s, _ := ParseScene([]byte(`{"domain":{"rect":[0,0,1,1]},"h":0.25,"physics":"elastic","material":{"E":1,"nu":0.3},"fixed":[{"region":{"xmin":0,"xmax":0},"ux":0,"uy":0}]}`))
	sol, err := RunScene(s)
	if err != nil || len(sol.Warnings) == 0 {
		t.Errorf("expected a no-load warning, err=%v warnings=%v", err, sol)
	}
	s, _ = ParseScene([]byte(`{"domain":{"rect":[0,0,1,1]},"h":0.25,"physics":"heat","material":{"k":1},"fixed":[{"region":{"xmin":0,"xmax":0},"value":5}]}`))
	sol, err = RunScene(s)
	if err != nil || len(sol.Warnings) == 0 {
		t.Errorf("expected a uniform-field warning, err=%v", err)
	}
}

func TestHeatBalanceWithConvection(t *testing.T) { // R-15
	s, err := LoadScene("scenes/heatsink.json")
	if err != nil {
		t.Fatal(err)
	}
	s.Adapt = nil
	sol, err := RunScene(s)
	if err != nil {
		t.Fatal(err)
	}
	out := 0.0
	for _, v := range sol.Heat.FixedHeat {
		out += v
	}
	if math.Abs(sol.Heat.SourceIn-out-sol.Heat.ConvOut) > 1e-6*math.Abs(sol.Heat.ConvOut) {
		t.Errorf("imbalance: in %g out %g conv %g", sol.Heat.SourceIn, out, sol.Heat.ConvOut)
	}
	if sol.Heat.ConvOut <= 0 || out >= 0 {
		t.Errorf("expected chip to supply heat (out<0) and convection to lose it: out=%g conv=%g", out, sol.Heat.ConvOut)
	}
}

func TestLumpedTransientNoOvershoot(t *testing.T) { // R-16
	mk := func(lumped bool) float64 {
		m, _ := GenerateMesh(rectDomain(1, 1), uniform(0.05))
		p := &HeatProblem{Mesh: m, K: 1, RhoC: 1, Fixed: map[int]float64{}, Lumped: lumped}
		for i, q := range m.Nodes {
			if q.X < 1e-9 {
				p.Fixed[i] = 0
			}
		}
		r, err := p.SolveTransient(100, 1e-4, 20, 1)
		if err != nil {
			t.Fatal(err)
		}
		mx := 0.0
		for _, v := range r.Final.T {
			mx = math.Max(mx, v)
		}
		return mx
	}
	if mk(true) > 100+1e-9 {
		t.Error("lumped mass must satisfy the discrete maximum principle")
	}
	if mk(false) <= 100+1e-9 {
		t.Log("consistent mass did not overshoot in this configuration (informational)")
	}
}

func TestCGWarmStartResidual(t *testing.T) { // R-17: warm start must use the true residual
	c := NewCOO(3)
	for i := 0; i < 3; i++ {
		c.Add(i, i, 2)
		if i > 0 {
			c.Add(i, i-1, -1)
			c.Add(i-1, i, -1)
		}
	}
	A := c.ToCSR()
	b := []float64{1, 2, 3}
	exact, _, _ := SolveCG(A, b, nil, nil, 1e-14, 0)
	warm, res, err := SolveCG(A, b, nil, []float64{10, -10, 10}, 1e-13, 0)
	if err != nil || !res.Converged {
		t.Fatal(err)
	}
	for i := range exact {
		if math.Abs(exact[i]-warm[i]) > 1e-9 {
			t.Fatalf("warm start changed the answer: %v vs %v", warm, exact)
		}
	}
}
