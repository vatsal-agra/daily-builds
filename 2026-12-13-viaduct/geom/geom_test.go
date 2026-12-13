package geom

import (
	"math"
	"math/rand"
	"testing"
)

func near(a, b float64) bool { return math.Abs(a-b) < 1e-9 }

func TestKnownDistances(t *testing.T) {
	cases := []struct {
		name string
		a, b Shape
		want float64
	}{
		{"parallel tracks", Seg(Pt{0, 0}, Pt{10, 0}, 0.2), Seg(Pt{0, 1}, Pt{10, 1}, 0.2), 0.8},
		{"crossing tracks", Seg(Pt{0, 0}, Pt{2, 2}, 0.2), Seg(Pt{0, 2}, Pt{2, 0}, 0.2), -0.2},
		{"disc to disc", Disc(Pt{0, 0}, 1), Disc(Pt{3, 4}, 1), 3},
		{"rect to rect", Box(Pt{0, 0}, 2, 2), Box(Pt{5, 0}, 2, 2), 3},
		{"rect to rect diagonal", Box(Pt{0, 0}, 2, 2), Box(Pt{4, 5}, 2, 2), math.Sqrt(13)},
		{"track end beside rect corner", Seg(Pt{-3, 2}, Pt{-2, 2}, 0), Box(Pt{0, 0}, 2, 2), math.Hypot(1, 1)},
		{"track passing over rect", Seg(Pt{-5, 2}, Pt{5, 2}, 0.5), Box(Pt{0, 0}, 2, 2), 0.75},
		{"track through rect", Seg(Pt{-5, 0}, Pt{5, 0}, 0.5), Box(Pt{0, 0}, 2, 2), -0.25},
		{"oval", Oval(Pt{0, 0}, 4, 2), Disc(Pt{0, 3}, 0.5), 1.5},
		{"tall oval", Oval(Pt{0, 0}, 2, 4), Disc(Pt{3, 0}, 0.5), 1.5},
	}
	for _, c := range cases {
		if got := Dist(c.a, c.b); !near(got, c.want) {
			t.Errorf("%s: Dist = %v, want %v", c.name, got, c.want)
		}
		if got := Dist(c.b, c.a); !near(got, c.want) {
			t.Errorf("%s (swapped): Dist = %v, want %v", c.name, got, c.want)
		}
	}
}

// sampleDist approximates the distance between two zero-width segments or a
// segment and a rectangle by dense sampling (an independent oracle).
func sampleSegRect(a, b, mn, mx Pt) float64 {
	best := math.Inf(1)
	for i := 0; i <= 4000; i++ {
		t := float64(i) / 4000
		p := Pt{a.X + (b.X-a.X)*t, a.Y + (b.Y-a.Y)*t}
		best = math.Min(best, PointRect(p, mn, mx))
	}
	return best
}

func sampleSegSeg(a, b, c, d Pt) float64 {
	best := math.Inf(1)
	for i := 0; i <= 4000; i++ {
		t := float64(i) / 4000
		p := Pt{a.X + (b.X-a.X)*t, a.Y + (b.Y-a.Y)*t}
		best = math.Min(best, PointSeg(p, c, d))
	}
	return best
}

func TestDistancesAgainstSampling(t *testing.T) {
	rng := rand.New(rand.NewSource(3))
	r := func() Pt { return Pt{rng.Float64()*10 - 5, rng.Float64()*10 - 5} }
	for i := 0; i < 400; i++ {
		a, b, c, d := r(), r(), r(), r()
		mn := Pt{math.Min(c.X, d.X), math.Min(c.Y, d.Y)}
		mx := Pt{math.Max(c.X, d.X), math.Max(c.Y, d.Y)}
		if got, want := SegRect(a, b, mn, mx), sampleSegRect(a, b, mn, mx); got > want+1e-9 || want-got > 0.01 {
			t.Fatalf("SegRect %v %v %v %v = %v, sampled %v", a, b, mn, mx, got, want)
		}
		if got, want := SegSeg(a, b, c, d), sampleSegSeg(a, b, c, d); got > want+1e-9 || want-got > 0.01 {
			t.Fatalf("SegSeg %v %v %v %v = %v, sampled %v", a, b, c, d, got, want)
		}
	}
}

func TestBBoxAndArea(t *testing.T) {
	s := Seg(Pt{1, 1}, Pt{4, 1}, 2)
	mn, mx := s.BBox()
	if mn != (Pt{0, 0}) || mx != (Pt{5, 2}) {
		t.Fatalf("bbox %v %v", mn, mx)
	}
	if !near(s.Area(), math.Pi+6) {
		t.Fatalf("area %v", s.Area())
	}
	if !near(Box(Pt{}, 2, 3).Area(), 6) {
		t.Fatal("box area")
	}
}
