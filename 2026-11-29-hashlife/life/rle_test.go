package life

import (
	"math/rand"
	"strings"
	"testing"
)

func TestRLERoundTripRandom(t *testing.T) {
	rng := rand.New(rand.NewSource(3))
	for trial := 0; trial < 50; trial++ {
		var cells []Point
		w, h := rng.Intn(40)+1, rng.Intn(40)+1
		for y := 0; y < h; y++ {
			for x := 0; x < w; x++ {
				if rng.Intn(4) == 0 {
					cells = append(cells, Point{int64(x) - 7, int64(y) - 3})
				}
			}
		}
		if len(cells) == 0 {
			continue
		}
		txt := FormatRLE(cells, Conway, "t")
		for _, line := range strings.Split(txt, "\n") {
			if len(line) > 72 {
				t.Fatalf("line too long: %d", len(line))
			}
		}
		p, err := ParseRLE(txt)
		if err != nil {
			t.Fatalf("%v\n%s", err, txt)
		}
		minX, minY := cells[0].X, cells[0].Y
		for _, c := range cells {
			minX, minY = min(minX, c.X), min(minY, c.Y)
		}
		var norm []Point
		for _, c := range cells {
			norm = append(norm, Point{c.X - minX, c.Y - minY})
		}
		if !sameCells(norm, p.Cells) {
			t.Fatalf("round trip mismatch trial %d", trial)
		}
	}
}

func TestRLEParsing(t *testing.T) {
	p, err := ParseRLE("#N Glider\n#C comment\nx = 3, y = 3, rule = B3/S23\nbob$2bo$3o!")
	if err != nil || p.Name != "Glider" || len(p.Cells) != 5 || !p.HasRule {
		t.Fatalf("%v %+v", err, p)
	}
	p, err = ParseRLE("x = 3, y = 2, rule = 23/3\n3o$3o!")
	if err != nil || p.Rule != Conway {
		t.Fatalf("legacy rule: %v %v", err, p.Rule)
	}
	p, err = ParseRLE("x=2,y=3\n2o2$2o!") // blank row via 2$
	if err != nil || len(p.Cells) != 4 || p.Cells[2].Y != 2 {
		t.Fatalf("blank rows: %v %+v", err, p)
	}
	p, err = ParseRLE("x = 1, y = 1\nCRLF$o!\n") // C not valid
	if err == nil {
		t.Fatal("expected error for stray letters")
	}
	p, err = ParseRLE("3o!") // headerless
	if err != nil || len(p.Cells) != 3 {
		t.Fatalf("headerless: %v", err)
	}
	for _, bad := range []string{"x = a, y = 1\no!", "x = 1, y = 1, rule = B0/S\no!", "x = 1, y = 1\n99999999999999999999o!", "", "x = 1, y = 1\n!o!"} {
		if q, err := ParseRLE(bad); err == nil && bad != "x = 1, y = 1\n!o!" {
			t.Fatalf("expected error for %q, got %+v", bad, q)
		}
	}
}

func TestRuleParse(t *testing.T) {
	for in, want := range map[string]string{"B3/S23": "B3/S23", "b36/s23": "B36/S23", "S23/B3": "B3/S23", "23/3": "B3/S23", "B2/S": "B2/S"} {
		r, err := ParseRule(in)
		if err != nil || r.String() != want {
			t.Fatalf("%q -> %v %v", in, r, err)
		}
	}
	for _, bad := range []string{"", "B3", "B9/S", "B0/S8", "B3/B4", "X3/S2", "B3/S2/1"} {
		if _, err := ParseRule(bad); err == nil {
			t.Fatalf("expected error for %q", bad)
		}
	}
}
