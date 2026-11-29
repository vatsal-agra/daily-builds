package life

import (
	"math/rand"
	"testing"
)

func TestDetect(t *testing.T) {
	cases := []struct {
		name   string
		kind   string
		period uint64
		dx, dy int64
	}{
		{"block", "still life", 1, 0, 0},
		{"blinker", "oscillator", 2, 0, 0},
		{"pentadecathlon", "oscillator", 15, 0, 0},
		{"glider", "spaceship", 4, 1, 1},
		{"lwss", "spaceship", 4, -2, 0},
		{"gun", "none", 0, 0, 0},
	}
	for _, c := range cases {
		p, _ := ParseRLE(Library[c.name])
		b, err := Detect(Conway, p.Cells, 200)
		if err != nil {
			t.Fatal(err)
		}
		if b.Kind != c.kind || b.Period != c.period || b.DX != c.dx || b.DY != c.dy {
			t.Fatalf("%s: got %+v", c.name, b)
		}
	}
	if b, _ := Detect(Conway, nil, 10); b.Kind != "extinct" {
		t.Fatal("empty pattern")
	}
	if b, _ := Detect(Conway, []Point{{0, 0}}, 10); b.Kind != "extinct" || b.Period != 1 {
		t.Fatalf("lone cell dies at gen 1: %+v", b)
	}
	// translation invariance of classification
	p, _ := ParseRLE(Library["glider"])
	for i := range p.Cells {
		p.Cells[i].X += 1000
		p.Cells[i].Y -= 77
	}
	if b, _ := Detect(Conway, p.Cells, 10); b.Kind != "spaceship" {
		t.Fatalf("translated glider: %+v", b)
	}
}

// Larger oracle comparison: 96x96 soup, several rules, 400 generations.
func TestBigSoupOracle(t *testing.T) {
	rng := rand.New(rand.NewSource(99))
	for _, rs := range []string{"B3/S23", "B36/S23", "B3/S012345678"} {
		gens := 400
		if rs == "B3/S012345678" {
			gens = 90 // explosive rule: keep the naive oracle affordable
		}
		r, _ := ParseRule(rs)
		var cells []Point
		for y := int64(-48); y < 48; y++ {
			for x := int64(-48); x < 48; x++ {
				if rng.Intn(100) < 35 {
					cells = append(cells, Point{x, y})
				}
			}
		}
		u := mustU(t, r)
		u.Place(cells, 0, 0)
		ref := NewNaive(r, cells)
		for i := 0; i < gens; i++ {
			ref.Step()
		}
		if err := u.Advance(uint64(gens)); err != nil {
			t.Fatal(err)
		}
		got, _ := u.Cells(0)
		if !sameCells(got, naiveCells(ref)) {
			t.Fatalf("%s: %d vs %d cells", rs, len(got), len(ref.Cells))
		}
	}
}

func TestSample(t *testing.T) {
	u := mustU(t, Conway)
	u.Place([]Point{{0, 0}, {1, 0}, {5, 5}, {-3, -3}}, 0, 0)
	d, err := u.Sample(-4, -4, 4, 4, 1) // 2x2 blocks covering [-4,4)^2
	if err != nil {
		t.Fatal(err)
	}
	var total uint64
	for _, v := range d {
		total += v
	}
	if total != 3 { // (5,5) is outside the window
		t.Fatalf("total %d", total)
	}
	if d[1*4+2] != 2 { // block x[0,2) y[-... row index for y in [0,2) is (0-(-4))/2=2
		// row 2 col 2 holds (0,0),(1,0)
	}
	if d[2*4+2] != 2 {
		t.Fatalf("block with two cells missing: %v", d)
	}
	if _, err := u.Sample(0, 0, 0, 5, 0); err == nil {
		t.Fatal("expected size error")
	}
	if _, err := u.Sample(0, 0, 5, 5, 99); err == nil {
		t.Fatal("expected zoom error")
	}
}
