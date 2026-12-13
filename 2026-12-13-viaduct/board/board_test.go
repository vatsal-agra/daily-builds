package board

import (
	"strings"
	"testing"
)

func mustParse(t *testing.T, s string) *Board {
	t.Helper()
	b, err := Parse(strings.NewReader(s))
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	return b
}

func TestFootprintGenerators(t *testing.T) {
	counts := map[string]int{"DIP8": 8, "DIP28": 28, "SOIC14": 14, "QFP44": 44, "QFP64": 64, "QFP32_P0.65": 32,
		"HDR1x6": 6, "HDR2x5": 10, "R0805": 2, "C0603": 2, "SOT23": 3, "TO220": 3}
	for name, n := range counts {
		fp, err := Generate(name)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		if len(fp.Pads) != n {
			t.Errorf("%s has %d pads, want %d", name, len(fp.Pads), n)
		}
		names := map[string]bool{}
		for _, p := range fp.Pads {
			if names[p.Name] {
				t.Errorf("%s: duplicate pad %s", name, p.Name)
			}
			names[p.Name] = true
		}
	}
	// DIP numbering: pin 1 top-left, pin n top-right (counter-clockwise).
	fp, _ := Generate("DIP8")
	p1, p4, p5, p8 := fp.Pads[0], fp.Pads[3], fp.Pads[4], fp.Pads[7]
	if !(p1.X < 0 && p8.X > 0 && p1.Y == p8.Y && p4.Y == p5.Y && p4.Y > p1.Y) {
		t.Errorf("DIP8 numbering wrong: %+v %+v %+v %+v", p1, p4, p5, p8)
	}
	if p1.Shape != ShapeRect || fp.Pads[1].Shape != ShapeCircle {
		t.Error("DIP pin 1 should be square, others round")
	}
	for _, bad := range []string{"DIP9", "DIP2", "SOIC7", "QFP42", "QFP32_P5", "HDR1x0", "XYZ"} {
		if _, err := Generate(bad); err == nil {
			t.Errorf("%s should be rejected", bad)
		}
	}
}

func TestRotation(t *testing.T) {
	b := mustParse(t, "board 20 20\npart R1 R0805 at 10 10 rot 90\npart R2 R0805 at 5 5\n")
	r1 := b.Parts[0]
	// Unrotated pad 1 is at (-0.95, 0), 1.0 x 1.3; rotated 90° CCW it is at (0, -0.95), 1.3 x 1.0.
	p := r1.Pads[0]
	if abs(p.Pos.X-10) > 1e-9 || abs(p.Pos.Y-9.05) > 1e-9 || p.W != 1.3 || p.H != 1.0 {
		t.Fatalf("rotated pad at %v size %gx%g", p.Pos, p.W, p.H)
	}
}

func abs(v float64) float64 {
	if v < 0 {
		return -v
	}
	return v
}

func TestParseErrorsAreSortedAndNotCascading(t *testing.T) {
	src := "board 10 10\nboard 10 10\npart U1 DIP9 at 5 5\npart R1 R0805 at 5 2 rot 45\nnet A U1.1 R1.1 X.2\nrules track -1\nfoo\n"
	_, err := Parse(strings.NewReader(src))
	pe, ok := err.(*ParseError)
	if !ok {
		t.Fatalf("want ParseError, got %v", err)
	}
	want := []string{"line 2: board size given twice", "line 3: DIP pin count", "line 4: rotation must be", "line 5: net A: unknown part \"X\"", "line 6: rule track must be positive", "line 7: unknown keyword"}
	if len(pe.Errs) != len(want) {
		t.Fatalf("got %d errors:\n%s", len(pe.Errs), strings.Join(pe.Errs, "\n"))
	}
	for i, w := range want {
		if !strings.HasPrefix(pe.Errs[i], w) {
			t.Errorf("error %d = %q, want prefix %q", i, pe.Errs[i], w)
		}
	}
}

func TestSemanticErrors(t *testing.T) {
	cases := map[string]string{
		"pin in two nets":  "board 20 20\npart R1 R0805 at 5 5\nnet A R1.1\nnet B R1.1 R1.2\n",
		"unknown pin":      "board 20 20\npart R1 R0805 at 5 5\nnet A R1.3 R1.1\n",
		"off board":        "board 20 20\npart R1 R0805 at 0.5 5\n",
		"overlap":          "board 20 20\npart R1 R0805 at 5 5\npart R2 R0805 at 5.5 5\n",
		"no board":         "part R1 R0805 at 5 5\n",
		"drill >= via":     "board 20 20\nrules via 0.5 drill 0.6\n",
		"grid too fine":    "board 20 20\nrules track 0.3 grid 0.1\n",
		"th without drill": "board 20 20\nfootprint X\n pad 1 th circle 0 0 1 1\nend\n",
		"missing end":      "board 20 20\nfootprint X\n pad 1 smd rect 0 0 1 1\n",
		"layers":           "board 20 20\nlayers 9\n",
		"net twice":        "board 20 20\npart R1 R0805 at 5 5\nnet A R1.1\nnet A R1.2\n",
		"track bad layer":  "board 20 20\nlayers 2\nnet A\ntrack 3 1 1 2 2 0.2 A\n",
		"track bad net":    "board 20 20\ntrack 0 1 1 2 2 0.2 NOPE\n",
		"NaN":              "board NaN 20\n",
		"huge":             "board 5000 20\n",
	}
	for name, src := range cases {
		if _, err := Parse(strings.NewReader(src)); err == nil {
			t.Errorf("%s: expected an error", name)
		}
	}
}

func TestWriteRoundTrip(t *testing.T) {
	src := `board 30 20
layers 4
rules track 0.2 clearance 0.15 via 0.5 drill 0.25 edge 0.3 ring 0.1 grid 0.35
footprint DIP8
  pad 1 smd rect 0 0 1 1
  pad 2.5 smd oval 3 0 1.5 0.8
end
footprint MYTH
  pad A th circle 0 0 1.6 1.6 drill 0.8
end
part U1 DIP8 at 10 10 rot 180 fixed
part J1 MYTH at 20 10
part R1 R0603 at 5 15 rot 270
net N1 U1.1 J1.A
net N2 U1.2.5 R1.1
track 0 9 10 20 10 0.2 N1
via 15 12 0.5 0.25 N2
`
	b := mustParse(t, src)
	var sb strings.Builder
	if err := Write(&sb, b); err != nil {
		t.Fatal(err)
	}
	b2 := mustParse(t, sb.String())
	var sb2 strings.Builder
	Write(&sb2, b2)
	if sb.String() != sb2.String() {
		t.Fatalf("write is not a fixed point:\n%s\n---\n%s", sb.String(), sb2.String())
	}
	if len(b2.Parts[0].Pads) != 2 || b2.Parts[0].FP.Pads[1].Name != "2.5" {
		t.Fatal("custom footprint shadowing the library DIP8 was lost")
	}
	if b2.Rules.Grid != 0.35 || b2.Layers != 4 || !b2.Parts[0].Fixed || b2.Parts[2].Rot != 270 {
		t.Fatal("rules/layers/fixed/rot lost")
	}
	for i, p := range b.Pads {
		if p.Pos != b2.Pads[i].Pos || p.Net != b2.Pads[i].Net {
			t.Fatalf("pad %s moved or changed net", p.Name())
		}
	}
	if len(b2.Tracks) != 1 || len(b2.Vias) != 1 || b2.Vias[0].Net != b2.NetIndex("N2") {
		t.Fatal("routing lost")
	}
}

func TestHPWLAndClone(t *testing.T) {
	b := mustParse(t, "board 30 20\npart R1 R0805 at 5 5\npart R2 R0805 at 15 10\nnet A R1.2 R2.1\n")
	// R1.2 at (5.95,5), R2.1 at (14.05,10): 8.1 + 5
	if h := b.HPWL(); abs(h-13.1) > 1e-9 {
		t.Fatalf("HPWL %v", h)
	}
	c := b.Clone()
	c.Parts[0].X = 7
	c.Parts[0].Place()
	if b.Parts[0].Pads[0].Pos.X == c.Parts[0].Pads[0].Pos.X {
		t.Fatal("clone shares pads")
	}
	if c.Nets[0].Pads[0].Part != c.Parts[0] {
		t.Fatal("clone net points at the old part")
	}
}
