package life

import (
	"math/rand"
	"sort"
	"testing"
)

func mustU(t *testing.T, r Rule) *Universe {
	t.Helper()
	u, err := New(r)
	if err != nil {
		t.Fatal(err)
	}
	return u
}

func loadLib(t *testing.T, u *Universe, name string) []Point {
	t.Helper()
	p, err := ParseRLE(Library[name])
	if err != nil {
		t.Fatal(err)
	}
	if err := u.Load(p, 0, 0); err != nil {
		t.Fatal(err)
	}
	c, _ := u.Cells(0)
	return c
}

func sameCells(a, b []Point) bool {
	if len(a) != len(b) {
		return false
	}
	sort.Slice(a, func(i, j int) bool { return a[i].Y < a[j].Y || a[i].Y == a[j].Y && a[i].X < a[j].X })
	sort.Slice(b, func(i, j int) bool { return b[i].Y < b[j].Y || b[i].Y == b[j].Y && b[i].X < b[j].X })
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func naiveCells(n *Naive) []Point {
	out := make([]Point, 0, len(n.Cells))
	for c := range n.Cells {
		out = append(out, c)
	}
	return out
}

// R1 + R3: every library pattern, many jump sizes, versus the oracle.
func TestHashlifeMatchesNaive(t *testing.T) {
	for _, name := range LibraryNames() {
		for _, n := range []uint64{1, 2, 3, 7, 8, 30, 63, 64, 100, 257} {
			u := mustU(t, Conway)
			start := loadLib(t, u, name)
			ref := NewNaive(Conway, start)
			for i := uint64(0); i < n; i++ {
				ref.Step()
			}
			if err := u.Advance(n); err != nil {
				t.Fatal(err)
			}
			got, _ := u.Cells(0)
			if !sameCells(got, naiveCells(ref)) {
				t.Fatalf("%s after %d gens: hashlife pop %d vs naive %d", name, n, len(got), len(ref.Cells))
			}
			if u.Gen != n {
				t.Fatalf("gen counter %d != %d", u.Gen, n)
			}
		}
	}
}

func TestRandomSoupsAndRules(t *testing.T) {
	rng := rand.New(rand.NewSource(7))
	rules := []string{"B3/S23", "B36/S23", "B2/S", "B3678/S34678", "B1357/S1357", "B35678/S5678"}
	for _, rs := range rules {
		r, err := ParseRule(rs)
		if err != nil {
			t.Fatal(err)
		}
		for trial := 0; trial < 6; trial++ {
			var cells []Point
			for y := int64(-12); y < 12; y++ {
				for x := int64(-12); x < 12; x++ {
					if rng.Intn(3) == 0 {
						cells = append(cells, Point{x, y})
					}
				}
			}
			n := uint64(rng.Intn(70) + 1)
			u := mustU(t, r)
			u.Place(cells, 0, 0)
			ref := NewNaive(r, cells)
			for i := uint64(0); i < n; i++ {
				ref.Step()
			}
			if err := u.Advance(n); err != nil {
				t.Fatal(err)
			}
			got, _ := u.Cells(0)
			if !sameCells(got, naiveCells(ref)) {
				t.Fatalf("rule %s trial %d n=%d mismatch: %d vs %d", rs, trial, n, len(got), len(ref.Cells))
			}
		}
	}
}

// Advancing in pieces must equal advancing at once (generation additivity).
func TestAdditivity(t *testing.T) {
	a, b := mustU(t, Conway), mustU(t, Conway)
	loadLib(t, a, "rpentomino")
	loadLib(t, b, "rpentomino")
	a.Advance(1000)
	for i := 0; i < 10; i++ {
		b.Advance(100)
	}
	ca, _ := a.Cells(0)
	cb, _ := b.Cells(0)
	if !sameCells(ca, cb) || a.Gen != b.Gen {
		t.Fatal("chunked advance differs")
	}
	start, _ := mustLoadCells(t, "rpentomino")
	ref := NewNaive(Conway, start)
	for i := 0; i < 1000; i++ {
		ref.Step()
	}
	if !sameCells(ca, naiveCells(ref)) {
		t.Fatalf("R-pentomino gen 1000: hashlife %d vs naive %d", len(ca), len(ref.Cells))
	}
	// Known fact: the R-pentomino stabilises at generation 1103 with 116 cells.
	a.Advance(103)
	if a.Population() != 116 {
		t.Fatalf("gen 1103 population %d, want 116", a.Population())
	}
}

func TestGliderGunHyperJump(t *testing.T) {
	u := mustU(t, Conway)
	loadLib(t, u, "gun")
	// population of a gun at generation 30*k is 36 + 5*k.
	k := uint64(1) << 20
	if err := u.Advance(30 * k); err != nil {
		t.Fatal(err)
	}
	if want := 36 + 5*k; u.Population() != want {
		t.Fatalf("pop %d want %d", u.Population(), want)
	}
	if u.Gen != 30*k {
		t.Fatal("gen")
	}
}

func TestBadStepsAndLimits(t *testing.T) {
	u := mustU(t, Conway)
	loadLib(t, u, "glider")
	if err := u.Advance(1 << 62); err == nil {
		t.Fatal("expected ErrTooLarge")
	}
	if err := u.Set(1<<62, 0, true); err == nil {
		t.Fatal("expected out of range error")
	}
	if err := u.Advance(0); err != nil || u.Gen != 0 {
		t.Fatal("advance 0 must be a no-op")
	}
	if _, err := New(Rule{Birth: [9]bool{0: true}}); err == nil {
		t.Fatal("B0 must be rejected")
	}
}

func TestEmptyUniverse(t *testing.T) {
	u := mustU(t, Conway)
	if err := u.Advance(12345); err != nil {
		t.Fatal(err)
	}
	if u.Population() != 0 {
		t.Fatal("empty stays empty")
	}
	if _, _, _, _, ok := u.BBox(); ok {
		t.Fatal("bbox of empty")
	}
}

func TestSetGetBBox(t *testing.T) {
	u := mustU(t, Conway)
	pts := []Point{{-5, 3}, {100, -40}, {0, 0}, {-1000000, 7}}
	for _, p := range pts {
		u.Set(p.X, p.Y, true)
	}
	for _, p := range pts {
		if !u.Get(p.X, p.Y) {
			t.Fatalf("lost %v", p)
		}
	}
	if u.Get(1, 1) || u.Get(1<<40, 0) {
		t.Fatal("phantom cell")
	}
	x0, y0, x1, y1, _ := u.BBox()
	if x0 != -1000000 || y0 != -40 || x1 != 100 || y1 != 7 {
		t.Fatalf("bbox %d %d %d %d", x0, y0, x1, y1)
	}
	u.Set(0, 0, false)
	if u.Population() != 3 {
		t.Fatal("clear")
	}
}

func mustLoadCells(t *testing.T, name string) ([]Point, *Universe) {
	u := mustU(t, Conway)
	return loadLib(t, u, name), u
}
