package main

import (
	"bytes"
	"encoding/json"
	"encoding/xml"
	"math"
	"math/cmplx"
	"math/rand"
	"strings"
	"testing"
)

func mustSubst(t *testing.T, level int) *Tiling {
	t.Helper()
	s, _, err := Substitution(level)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func mustDual(t *testing.T, n int, seed int64, r float64) *Tiling {
	t.Helper()
	d, err := Dual(n, DefaultGamma(n, seed), r)
	if err != nil {
		t.Fatal(err)
	}
	return d
}

// ---- feature 1: exact ring + substitution ----

func TestRingMatchesComplexArithmetic(t *testing.T) {
	cplx := func(a Z5) complex128 { x, y := a.Float(); return complex(x, y) }
	rng := rand.New(rand.NewSource(1))
	for i := 0; i < 500; i++ {
		a := Z5{rng.Intn(21) - 10, rng.Intn(21) - 10, rng.Intn(21) - 10, rng.Intn(21) - 10}
		b := Z5{rng.Intn(21) - 10, rng.Intn(21) - 10, rng.Intn(21) - 10, rng.Intn(21) - 10}
		if d := cmplx.Abs(cplx(a.Mul(b)) - cplx(a)*cplx(b)); d > 1e-9 {
			t.Fatalf("Mul mismatch %v*%v: %g", a, b, d)
		}
		if d := cmplx.Abs(cplx(a.Add(b)) - cplx(a) - cplx(b)); d > 1e-9 {
			t.Fatal("Add mismatch")
		}
	}
}

func TestRingIdentities(t *testing.T) {
	zeta := Z5{0, 1, 0, 0}
	if zeta.Pow(5) != z5One {
		t.Fatal("ζ^5 != 1")
	}
	if z5Phi.Mul(z5Phi) != z5Phi.Add(z5One) {
		t.Fatal("φ² != φ+1")
	}
	if z5Phi.Mul(z5InvPhi) != z5One {
		t.Fatal("φ·φ⁻¹ != 1")
	}
	if z5Zeta10.Pow(10) != z5One || z5Zeta10.Pow(5) != z5One.Neg() {
		t.Fatal("ζ10 has wrong order")
	}
	x, y := z5Phi.Float()
	if math.Abs(x-(1+math.Sqrt(5))/2) > 1e-12 || math.Abs(y) > 1e-12 {
		t.Fatalf("φ float = %v,%v", x, y)
	}
}

func TestSubstitutionValidAcrossLevels(t *testing.T) {
	prev := 0
	for level := 1; level <= 7; level++ {
		s, rep, err := Substitution(level)
		if err != nil {
			t.Fatal(err)
		}
		r := Validate(s, 7)
		if !r.OK() {
			t.Fatalf("level %d invalid: %v", level, r.Problems)
		}
		if len(s.Tiles) <= prev {
			t.Fatalf("level %d did not grow", level)
		}
		prev = len(s.Tiles)
		if level >= 3 && rep.Unpaired > rep.Triangles/8 {
			t.Fatalf("level %d: too many unpaired half-rhombs %d/%d", level, rep.Unpaired, rep.Triangles)
		}
		if len(r.KindCounts) != 2 {
			t.Fatalf("level %d kinds %v", level, r.KindCounts)
		}
	}
}

func TestSubstitutionGoldenRatioAndUnitSides(t *testing.T) {
	s := mustSubst(t, 9)
	r := Validate(s, 1)
	ratio := float64(r.KindCounts[720]) / float64(r.KindCounts[360])
	if math.Abs(ratio-(1+math.Sqrt(5))/2) > 0.01 {
		t.Fatalf("thick:thin = %.4f, want φ", ratio)
	}
	for _, tl := range s.Tiles[:50] {
		a, b := s.Verts[tl.V[0]], s.Verts[tl.V[1]]
		if math.Abs(math.Hypot(a.X-b.X, a.Y-b.Y)-1) > 1e-9 {
			t.Fatal("rhomb side is not 1 after φ^N scaling")
		}
	}
}

func TestSubstitutionBadLevel(t *testing.T) {
	for _, l := range []int{-1, 0, 13, 100} {
		if _, _, err := Substitution(l); err == nil {
			t.Fatalf("level %d accepted", l)
		}
	}
}

// ---- feature 2: de Bruijn dual ----

func TestDualValidForAllN(t *testing.T) {
	for n := 3; n <= 12; n++ {
		for seed := int64(1); seed <= 3; seed++ {
			d := mustDual(t, n, seed, 11)
			if r := Validate(d, seed); !r.OK() {
				t.Fatalf("n=%d seed=%d invalid: %v", n, seed, r.Problems)
			}
		}
	}
}

func TestDualDeterministicAndSeedSensitive(t *testing.T) {
	a, b, c := mustDual(t, 5, 4, 9), mustDual(t, 5, 4, 9), mustDual(t, 5, 5, 9)
	if len(a.Tiles) != len(b.Tiles) || len(a.Verts) != len(b.Verts) {
		t.Fatal("not deterministic")
	}
	for i := range a.Verts {
		if keyOf(a.Verts[i].K) != keyOf(b.Verts[i].K) {
			t.Fatal("vertex keys differ for same seed")
		}
	}
	same := len(a.Tiles) == len(c.Tiles) && len(a.Verts) == len(c.Verts)
	if same {
		same = keyOf(a.Verts[0].K) == keyOf(c.Verts[0].K) && keyOf(a.Verts[len(a.Verts)-1].K) == keyOf(c.Verts[len(c.Verts)-1].K)
	}
	if same {
		t.Fatal("different seeds gave an identical tiling")
	}
}

func TestDualRejectsBadInput(t *testing.T) {
	g := DefaultGamma(5, 1)
	cases := []struct {
		name string
		n    int
		g    []float64
		r    float64
	}{
		{"n=2", 2, []float64{0, 0}, 5}, {"n=13", 13, make([]float64, 13), 5},
		{"short gamma", 5, g[:3], 5}, {"zero radius", 5, g, 0}, {"negative radius", 5, g, -1},
		{"NaN radius", 5, g, math.NaN()}, {"huge radius", 5, g, 1e6},
		{"all-zero gamma (concurrent lines)", 5, make([]float64, 5), 5},
		{"NaN gamma", 5, []float64{0, 0, math.NaN(), 0, 0}, 5}, {"Inf gamma", 5, []float64{0, 0, math.Inf(1), 0, 0}, 5},
	}
	for _, c := range cases {
		if _, err := Dual(c.n, c.g, c.r); err == nil {
			t.Errorf("%s: accepted", c.name)
		}
	}
}

func TestDualHugeOffsetsStillValid(t *testing.T) {
	g := DefaultGamma(5, 3)
	for i := range g {
		g[i] += 1e6
	}
	d, err := Dual(5, g, 8)
	if err != nil {
		t.Fatal(err)
	}
	if r := Validate(d, 1); !r.OK() {
		t.Fatal(r.Problems)
	}
}

func TestGeneralizedOffsetsAreFlagged(t *testing.T) {
	d, err := Dual(5, []float64{0.1, 0.2, 0.31, 0.17, 0.05}, 10)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(d.Name, "generalized") {
		t.Fatalf("name %q not flagged", d.Name)
	}
	if r := Validate(d, 1); !r.OK() {
		t.Fatalf("generalized tiling should still tile the plane: %v", r.Problems)
	}
}

// ---- feature 3: validator, census, ratios ----

func TestValidatorDetectsMutations(t *testing.T) {
	base := mustSubst(t, 4)
	if !Validate(base, 1).OK() {
		t.Fatal("base invalid")
	}
	clone := func() *Tiling {
		m := *base
		m.Tiles = append([]Tile(nil), base.Tiles...)
		m.Verts = append([]Vertex(nil), base.Verts...)
		return &m
	}
	// 1 deleted interior tile (hole)
	m := clone()
	inter := m.interiorFlags()
	del := -1
	for i, tl := range m.Tiles {
		if inter[tl.V[0]] && inter[tl.V[1]] && inter[tl.V[2]] && inter[tl.V[3]] {
			del = i
			break
		}
	}
	m.Tiles = append(m.Tiles[:del], m.Tiles[del+1:]...)
	if Validate(m, 1).OK() {
		t.Error("hole not detected")
	}
	// 2 duplicate tile
	m = clone()
	m.Tiles = append(m.Tiles, m.Tiles[7])
	if Validate(m, 1).OK() {
		t.Error("duplicate tile not detected")
	}
	// 3 moved vertex
	m = clone()
	m.Verts[m.Tiles[10].V[2]].X += 0.01
	if Validate(m, 1).OK() {
		t.Error("moved vertex not detected")
	}
	// 4 overlapping tile placed over existing ones (same shape shifted, new vertices)
	m = clone()
	tl := m.Tiles[20]
	var nv [4]int
	for i, v := range tl.V {
		nv[i] = len(m.Verts)
		m.Verts = append(m.Verts, Vertex{K: []int{900 + i, 0, 0, 0}, X: m.Verts[v].X + 0.3, Y: m.Verts[v].Y + 0.1})
	}
	m.Tiles = append(m.Tiles, Tile{V: nv, Kind: tl.Kind})
	if Validate(m, 1).OK() {
		t.Error("overlapping tile not detected")
	}
	// 5 disconnected extra tile
	m = clone()
	for i, v := range tl.V {
		nv[i] = len(m.Verts)
		m.Verts = append(m.Verts, Vertex{K: []int{800 + i, 0, 0, 0}, X: m.Verts[v].X + 100, Y: m.Verts[v].Y})
	}
	m.Tiles = append(m.Tiles, Tile{V: nv, Kind: tl.Kind})
	if r := Validate(m, 1); r.OK() || r.Components != 2 {
		t.Errorf("disconnected tile not detected (components=%d)", r.Components)
	}
	// 6 empty
	if Validate(NewTiling("x", "Z5", 5), 1).OK() {
		t.Error("empty tiling accepted")
	}
}

func TestCensusCountsMatchTheory(t *testing.T) {
	for name, tl := range map[string]*Tiling{"subst": mustSubst(t, 6), "dual": mustDual(t, 5, 2, 20)} {
		if c := Census(tl); len(c) != 7 {
			t.Errorf("%s Penrose census has %d vertex types, want 7: %v", name, len(c), c)
		}
	}
	if c := Census(mustDual(t, 4, 2, 20)); len(c) != 6 {
		t.Errorf("Ammann–Beenker census has %d types, want 6", len(c))
	}
}

func TestTileRatios(t *testing.T) {
	r := Validate(mustDual(t, 5, 1, 60), 1)
	if got := float64(r.KindCounts[720]) / float64(r.KindCounts[360]); math.Abs(got-(1+math.Sqrt(5))/2) > 0.06 {
		t.Errorf("Penrose thick:thin %.3f", got)
	}
	r = Validate(mustDual(t, 4, 1, 60), 1)
	if got := float64(r.KindCounts[900]) / float64(r.KindCounts[450]); math.Abs(got-1/math.Sqrt2) > 0.04 {
		t.Errorf("AB square:rhomb %.3f, want 1/√2", got)
	}
}

// ---- feature 4: local isomorphism ----

func TestLocalIsomorphismSubstitutionInDual(t *testing.T) {
	sn, err := Neighborhoods(mustSubst(t, 6), 2)
	if err != nil {
		t.Fatal(err)
	}
	var ms []map[string]int
	for s := int64(1); s <= 10; s++ {
		m, err := Neighborhoods(mustDual(t, 5, s, 14), 2)
		if err != nil {
			t.Fatal(err)
		}
		ms = append(ms, m)
	}
	res := CompareNeighborhoods(sn, UnionNeighborhoods(ms...))
	if res.OnlyA != 0 {
		t.Fatalf("%d substitution neighbourhoods missing from dual tilings: %+v", res.OnlyA, res)
	}
	if res.A < 20 || res.Common != res.B {
		t.Fatalf("expected the same neighbourhood classes on both sides: %+v", res)
	}
}

func TestLocalIsomorphismControlRejectsNonPenrose(t *testing.T) {
	// A generalized (Σγ ∉ Z) dual is a valid tiling but NOT in the Penrose class.
	gen, err := Dual(5, []float64{0.1, 0.2, 0.31, 0.17, 0.05}, 25)
	if err != nil {
		t.Fatal(err)
	}
	gn, _ := Neighborhoods(gen, 2)
	pn, _ := Neighborhoods(mustSubst(t, 7), 2)
	if res := CompareNeighborhoods(gn, pn); res.OnlyA == 0 {
		t.Fatalf("control failed: generalized tiling looks locally isomorphic to Penrose: %+v", res)
	}
}

func TestNeighborhoodsRejectsBadInput(t *testing.T) {
	if _, err := Neighborhoods(mustDual(t, 4, 1, 8), 2); err == nil {
		t.Error("lattice-keyed tiling accepted")
	}
	if _, err := Neighborhoods(mustSubst(t, 3), 0); err == nil {
		t.Error("depth 0 accepted")
	}
}

func TestNeighborhoodsRotationInvariant(t *testing.T) {
	// rotating the whole substitution tiling by ζ10 must not change its neighbourhood multiset
	s := mustSubst(t, 5)
	want, _ := Neighborhoods(s, 2)
	rot := *s
	rot.Verts = make([]Vertex, len(s.Verts))
	for i, v := range s.Verts {
		z := z5FromSlice(v.K).Mul(z5Zeta10.Pow(3))
		x, y := z.Float()
		rot.Verts[i] = Vertex{K: z.Slice(), X: x, Y: y}
	}
	got, _ := Neighborhoods(&rot, 2)
	if len(got) != len(want) {
		t.Fatalf("class count changed under rotation: %d vs %d", len(got), len(want))
	}
	for k, n := range want {
		if got[k] != n {
			t.Fatal("neighbourhood multiset changed under rotation")
		}
	}
}

// ---- stretch: ribbons, periodicity, diffraction ----

func TestRibbons(t *testing.T) {
	for name, tc := range map[string]struct {
		t    *Tiling
		dirs int
	}{"subst": {mustSubst(t, 6), 5}, "penrose": {mustDual(t, 5, 3, 15), 5}, "ab": {mustDual(t, 4, 3, 15), 4}} {
		ri := Ribbons(tc.t)
		if ri.MaxCrossings > 1 || ri.SelfCrossings != 0 {
			t.Errorf("%s: ribbons cross more than once (%d/%d)", name, ri.MaxCrossings, ri.SelfCrossings)
		}
		if ri.Directions != tc.dirs {
			t.Errorf("%s: %d ribbon directions, want %d", name, ri.Directions, tc.dirs)
		}
	}
}

func TestPeriodicityProbe(t *testing.T) {
	per, _, _, err := PeriodicityProbe(mustDual(t, 3, 1, 20), 8, 7)
	if err != nil || per < 0.999 {
		t.Fatalf("periodic n=3 patch should map onto itself, got %.3f (%v)", per, err)
	}
	ap, _, _, err := PeriodicityProbe(mustDual(t, 5, 1, 20), 8, 7)
	if err != nil || ap > 0.9 {
		t.Fatalf("Penrose patch looks periodic: %.3f (%v)", ap, err)
	}
	if _, _, _, err := PeriodicityProbe(mustDual(t, 5, 1, 1.5), 1, 1); err == nil {
		t.Fatal("tiny patch should be an error, not a verdict")
	}
}

func TestBraggSymmetry(t *testing.T) {
	for _, c := range []struct {
		name string
		t    *Tiling
		min  float64
	}{{"penrose-subst", mustSubst(t, 6), 0.999}, {"penrose-dual", mustDual(t, 5, 2, 20), 0.95}, {"ab", mustDual(t, 4, 2, 20), 0.9}} {
		rep, err := BraggSymmetry(c.t, 7)
		if err != nil {
			t.Fatal(err)
		}
		if rep.Min < c.min || len(rep.Ratios) != 2*c.t.N-1 {
			t.Errorf("%s: symmetry min %.4f (want ≥ %.2f), %d ratios", c.name, rep.Min, c.min, len(rep.Ratios))
		}
	}
}

func TestDiffractionSensitiveToDisorder(t *testing.T) {
	s := mustSubst(t, 6)
	clean, err := BraggSymmetry(s, 7)
	if err != nil {
		t.Fatal(err)
	}
	rng := rand.New(rand.NewSource(9))
	j := *s
	j.Verts = append([]Vertex(nil), s.Verts...)
	for i := range j.Verts {
		j.Verts[i].X += (rng.Float64() - 0.5) * 0.6
		j.Verts[i].Y += (rng.Float64() - 0.5) * 0.6
	}
	dirty, err := BraggSymmetry(&j, 7)
	if err != nil {
		t.Fatal(err)
	}
	if dirty.Intensity > 0.6*clean.Intensity {
		t.Fatalf("jittered peak %.4f not clearly below ordered peak %.4f", dirty.Intensity, clean.Intensity)
	}
}

func TestDiffractionImage(t *testing.T) {
	img, err := DiffractionImage(mustDual(t, 5, 1, 12), 7, 64)
	if err != nil {
		t.Fatal(err)
	}
	c := img.RGBAAt(32, 32)
	corner := img.RGBAAt(2, 2)
	if int(c.R)+int(c.G)+int(c.B) <= int(corner.R)+int(corner.G)+int(corner.B) {
		t.Fatal("origin peak not brighter than the corner")
	}
	if _, err := DiffractionImage(mustDual(t, 5, 1, 12), 0, 64); err == nil {
		t.Fatal("kmax=0 accepted")
	}
	if _, err := DiffractionImage(mustDual(t, 5, 1, 12), 5, 4); err == nil {
		t.Fatal("size=4 accepted")
	}
}

// ---- rendering ----

func TestSVGWellFormedAllModes(t *testing.T) {
	tl := mustDual(t, 5, 1, 7)
	for _, m := range []string{ColorKind, ColorOrient, ColorRibbon, ColorVertex} {
		s, err := SVG(tl, m, "t & <test>")
		if err != nil {
			t.Fatal(err)
		}
		dec := xml.NewDecoder(strings.NewReader(s))
		polys := 0
		for {
			tok, err := dec.Token()
			if err != nil {
				if err.Error() != "EOF" {
					t.Fatalf("mode %s: malformed XML: %v", m, err)
				}
				break
			}
			if se, ok := tok.(xml.StartElement); ok && se.Name.Local == "polygon" {
				polys++
			}
		}
		if polys != len(tl.Tiles) {
			t.Errorf("mode %s: %d polygons for %d tiles", m, polys, len(tl.Tiles))
		}
	}
	if _, err := SVG(tl, "bogus", ""); err == nil {
		t.Error("bogus mode accepted")
	}
	if _, err := SVG(NewTiling("e", "Z5", 5), ColorKind, ""); err == nil {
		t.Error("empty tiling rendered")
	}
}

func TestViewerDataJSON(t *testing.T) {
	tl := mustSubst(t, 4)
	vd := BuildViewData(tl, Validate(tl, 1))
	b, err := json.Marshal(vd)
	if err != nil {
		t.Fatal(err)
	}
	var back viewData
	if err := json.Unmarshal(b, &back); err != nil {
		t.Fatal(err)
	}
	if len(back.Tiles) != len(tl.Tiles) || len(back.Stars) != 7 || len(back.Kinds) != 2 {
		t.Fatalf("viewer data wrong: %d tiles %d stars %d kinds", len(back.Tiles), len(back.Stars), len(back.Kinds))
	}
	if !bytes.Contains([]byte(viewerHTML), []byte("/*DATA*/null")) {
		t.Fatal("viewer template lost its data marker")
	}
	hl := 0
	for _, x := range back.Tiles {
		if x.R >= 0 {
			hl++
		}
	}
	if hl == 0 {
		t.Fatal("no ribbon highlighted")
	}
}

func TestParseGamma(t *testing.T) {
	if g, err := parseGamma("0.1,0.2,0.3,0.4,-1", 5, 1); err != nil || len(g) != 5 {
		t.Fatal(err)
	}
	for _, bad := range []string{"1,2", "a,b,c,d,e", "1,2,3,4,5,6"} {
		if _, err := parseGamma(bad, 5, 1); err == nil {
			t.Errorf("%q accepted", bad)
		}
	}
	if _, err := parseGamma("", 99, 1); err == nil {
		t.Error("n=99 accepted")
	}
}
