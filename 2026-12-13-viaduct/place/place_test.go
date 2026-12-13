package place

import (
	"os"
	"strings"
	"testing"

	"viaduct/board"
	"viaduct/geom"
)

func load(t *testing.T, name string) *board.Board {
	t.Helper()
	data, err := os.ReadFile("../examples/" + name + ".vd")
	if err != nil {
		t.Fatal(err)
	}
	b, err := board.Parse(strings.NewReader(string(data)))
	if err != nil {
		t.Fatal(err)
	}
	return b
}

// legalPlacement re-checks the result independently of the placer's own
// bookkeeping: pads on the board, courtyards (pads + margin) disjoint, and the
// board still parses after a write.
func legalPlacement(t *testing.T, b *board.Board, margin float64) {
	t.Helper()
	for i, a := range b.Parts {
		amn, amx := a.Courtyard(margin)
		pmn, pmx := a.Courtyard(0)
		if pmn.X < 0 || pmn.Y < 0 || pmx.X > b.W || pmx.Y > b.H {
			t.Fatalf("%s pads off the board", a.Ref)
		}
		for _, c := range b.Parts[i+1:] {
			cmn, cmx := c.Courtyard(margin)
			w := min(amx.X, cmx.X) - max(amn.X, cmn.X)
			h := min(amx.Y, cmx.Y) - max(amn.Y, cmn.Y)
			if w > 1e-9 && h > 1e-9 {
				t.Fatalf("%s and %s courtyards overlap", a.Ref, c.Ref)
			}
		}
	}
	var sb strings.Builder
	board.Write(&sb, b)
	if _, err := board.Parse(strings.NewReader(sb.String())); err != nil {
		t.Fatalf("placed board does not re-parse: %v", err)
	}
}

func TestPlacementReducesWirelengthLegally(t *testing.T) {
	for _, name := range []string{"blinky", "sensor4"} {
		b := load(t, name)
		before := b.HPWL()
		opt := DefaultOptions()
		res, err := Place(b, opt)
		if err != nil {
			t.Fatal(err)
		}
		if res.After.HPWL >= before {
			t.Errorf("%s: HPWL %.1f -> %.1f did not improve", name, before, res.After.HPWL)
		}
		if d := b.HPWL() - res.After.HPWL; d > 1e-6 || d < -1e-6 {
			t.Errorf("%s: reported HPWL %.3f but board has %.3f", name, res.After.HPWL, b.HPWL())
		}
		legalPlacement(t, b, opt.Margin)
	}
}

func TestScrambledStartRecovers(t *testing.T) {
	b := load(t, "blinky")
	opt := DefaultOptions()
	opt.Scramble = true
	res, err := Place(b, opt)
	if err != nil {
		t.Fatal(err)
	}
	if res.Before.Overlap == 0 && res.Before.Outside == 0 {
		t.Fatal("scramble should start from an illegal placement")
	}
	if res.After.HPWL > 0.7*res.Before.HPWL {
		t.Errorf("HPWL %.1f -> %.1f: expected a large improvement from a random start", res.Before.HPWL, res.After.HPWL)
	}
	legalPlacement(t, b, opt.Margin)
}

func TestFixedPartsStayPut(t *testing.T) {
	b := load(t, "blinky")
	b.Parts[0].Fixed = true
	at := geom.Pt{X: b.Parts[0].X, Y: b.Parts[0].Y}
	if _, err := Place(b, DefaultOptions()); err != nil {
		t.Fatal(err)
	}
	if b.Parts[0].X != at.X || b.Parts[0].Y != at.Y || b.Parts[0].Rot != 0 {
		t.Fatal("fixed part moved")
	}
}

func TestSeedDeterminism(t *testing.T) {
	var pos [2][]float64
	for i := range pos {
		b := load(t, "sensor4")
		if _, err := Place(b, DefaultOptions()); err != nil {
			t.Fatal(err)
		}
		for _, p := range b.Parts {
			pos[i] = append(pos[i], p.X, p.Y, float64(p.Rot))
		}
	}
	for k := range pos[0] {
		if pos[0][k] != pos[1][k] {
			t.Fatal("same seed gave different placements")
		}
	}
}

func TestImpossibleBoardIsReported(t *testing.T) {
	b, err := board.Parse(strings.NewReader("board 16 7\npart U1 SOIC8 at 4 3.5\npart U2 SOIC8 at 12 3.5\nnet A U1.1 U2.1\n"))
	if err != nil {
		t.Fatal(err)
	}
	opt := DefaultOptions()
	opt.Margin = 3 // courtyards cannot both fit
	if _, err := Place(b, opt); err == nil {
		t.Fatal("expected a 'could not be legalised' error")
	}
}
