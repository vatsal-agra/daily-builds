package main

import (
	"math"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestAdaptiveReducesError(t *testing.T) {
	for _, name := range []string{"bracket", "heatsink", "plate_hole"} {
		s, err := LoadScene("scenes/" + name + ".json")
		if err != nil {
			t.Fatal(err)
		}
		sol, err := RunScene(s)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		ps := sol.Passes
		if len(ps) < 3 {
			t.Fatalf("%s: only %d passes", name, len(ps))
		}
		if ps[len(ps)-1].EstError > 0.75*ps[0].EstError {
			t.Errorf("%s: error %.3g -> %.3g not reduced enough", name, ps[0].EstError, ps[len(ps)-1].EstError)
		}
		if ps[len(ps)-1].Nodes <= ps[0].Nodes {
			t.Errorf("%s: mesh did not grow", name)
		}
		if sol.FirstMesh == nil || len(sol.FirstMesh.Nodes) != ps[0].Nodes {
			t.Errorf("%s: first mesh not retained", name)
		}
	}
}

func TestKirschStressConcentration(t *testing.T) {
	s, _ := LoadScene("scenes/plate_hole.json")
	sol, err := RunScene(s)
	if err != nil {
		t.Fatal(err)
	}
	// σx at the hole's crown (0,a) → ≈3σ (Heywood finite-width ≈ 3.03). Use recovered nodal σx near (0,1).
	// single-node recovery at a symmetry-plane node is noisy (few elements share it), so average the
	// recovered σx over hole-boundary nodes within 0.15a of the crown.
	sum, cnt, bd := 0.0, 0, 0.0
	for i, p := range sol.Mesh.Nodes {
		if math.Abs(dist(p, Pt{0, 0})-1) < 1e-6 && dist(p, Pt{0, 1}) < 0.15 {
			sum += sol.Elastic.NodalStress[i][0]
			cnt++
		}
	}
	if cnt < 3 {
		t.Fatalf("only %d crown nodes", cnt)
	}
	best := sum / float64(cnt)
	_ = bd
	kt := best / 100
	if kt < 2.85 || kt > 3.2 {
		t.Errorf("Kt = %.3f, want ≈3.0 (nearest node %.3g away)", kt, bd)
	}
	// far-field σx → 100 at the loaded edge, σy ≈ 0
	v, _ := sol.Mesh.EvalNodal(func() []float64 {
		o := make([]float64, len(sol.Mesh.Nodes))
		for i := range o {
			o[i] = sol.Elastic.NodalStress[i][0]
		}
		return o
	}(), Pt{9.9, 5})
	if math.Abs(v-100) > 6 {
		t.Errorf("far-field σx = %g, want ≈100", v)
	}
}

func TestAdaptRespectsNodeBudget(t *testing.T) {
	s, _ := LoadScene("scenes/heatsink.json")
	s.Adapt = &AdaptSpec{Tol: 1e-6, MaxIter: 6, MaxNodes: 1500}
	sol, err := RunScene(s)
	if err != nil {
		t.Fatal(err)
	}
	if n := len(sol.Mesh.Nodes); n > 1500*3/2 {
		t.Errorf("budget exceeded: %d nodes", n)
	}
}

func TestConvergeStudy(t *testing.T) {
	s, _ := LoadScene("scenes/poisson_square.json")
	rows, err := Converge(s, Pt{0.5, 0.5}, []float64{0.2, 0.1, 0.05, 0.025})
	if err != nil {
		t.Fatal(err)
	}
	last := rows[len(rows)-1]
	if math.Abs(last.Value-0.0736713533) > 2e-4 {
		t.Errorf("finest value %g", last.Value)
	}
	if math.IsNaN(last.Order) || last.Order < 1.3 {
		t.Errorf("observed order %v", last.Order)
	}
	if _, err := Converge(s, Pt{5, 5}, []float64{0.2, 0.1}); err == nil {
		t.Error("probe outside domain must error")
	}
	if _, err := Converge(s, Pt{0.5, 0.5}, []float64{0.2}); err == nil {
		t.Error("single level must error")
	}
}

func TestReportContents(t *testing.T) {
	dir := t.TempDir()
	for _, name := range []string{"quench", "bracket", "heatsink"} {
		s, _ := LoadScene("scenes/" + name + ".json")
		sol, err := RunScene(s)
		if err != nil {
			t.Fatal(err)
		}
		out := filepath.Join(dir, name+".html")
		if err := writeReport(sol, out); err != nil {
			t.Fatal(err)
		}
		b, _ := os.ReadFile(out)
		h := string(b)
		for _, want := range []string{"<!doctype html>", `id="data"`, "prefers-color-scheme", "viewBox"} {
			if !strings.Contains(h, want) {
				t.Errorf("%s: missing %q", name, want)
			}
		}
		if strings.Contains(h, "NaN") {
			t.Errorf("%s: NaN in report", name)
		}
	}
	// HTML-escaping of hostile names
	s, _ := ParseScene([]byte(`{"name":"<script>alert(1)</script>","domain":{"rect":[0,0,1,1]},"h":0.25,"physics":"heat","material":{"k":1},"source":1,"fixed":[{"region":{"xmin":0,"xmax":0},"value":0}]}`))
	sol, err := RunScene(s)
	if err != nil {
		t.Fatal(err)
	}
	out := filepath.Join(dir, "x.html")
	writeReport(sol, out)
	b, _ := os.ReadFile(out)
	if strings.Contains(string(b), "<script>alert(1)</script>") {
		t.Error("scene name not escaped")
	}
	if writeReport(sol, filepath.Join(dir, "nodir", "x.html")) == nil {
		t.Error("unwritable path must error")
	}
}

func TestAllShippedScenesSolve(t *testing.T) {
	files, _ := filepath.Glob("scenes/*.json")
	if len(files) < 6 {
		t.Fatalf("expected shipped scenes, found %d", len(files))
	}
	for _, f := range files {
		s, err := LoadScene(f)
		if err != nil {
			t.Fatalf("%s: %v", f, err)
		}
		if _, err := RunScene(s); err != nil {
			t.Errorf("%s: %v", f, err)
		}
	}
}
