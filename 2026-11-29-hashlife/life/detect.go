package life

import "fmt"

// Behaviour classifies how a pattern repeats.
type Behaviour struct {
	Kind   string // "still life", "oscillator", "spaceship" or "none"
	Period uint64
	DX, DY int64 // displacement per period (spaceships)
}

func (b Behaviour) String() string {
	switch b.Kind {
	case "still life":
		return "still life (period 1)"
	case "oscillator":
		return fmt.Sprintf("oscillator, period %d", b.Period)
	case "spaceship":
		return fmt.Sprintf("spaceship, period %d, displacement (%d,%d) => speed %s c", b.Period, b.DX, b.DY, speed(b))
	case "extinct":
		return "extinct (no live cells)"
	}
	return "no repetition found within the search limit (growing, chaotic, or period too long)"
}

func speed(b Behaviour) string {
	d := max(abs64(b.DX), abs64(b.DY))
	g := gcd(uint64(d), b.Period)
	return fmt.Sprintf("%d/%d", uint64(d)/g, b.Period/g)
}

func abs64(a int64) int64 {
	if a < 0 {
		return -a
	}
	return a
}

func gcd(a, b uint64) uint64 {
	for b != 0 {
		a, b = b, a%b
	}
	if a == 0 {
		return 1
	}
	return a
}

// shape returns the cells translated so the top-left of the bounding box is
// the origin, plus that original corner. Cells() is sorted, so equal shapes
// give equal slices.
func shape(u *Universe, limit int) ([]Point, Point, error) {
	cells, err := u.Cells(limit)
	if err != nil || len(cells) == 0 {
		return cells, Point{}, err
	}
	minX, minY := cells[0].X, cells[0].Y // sorted by y so minY is first
	for _, c := range cells {
		minX = min(minX, c.X)
	}
	out := make([]Point, len(cells))
	for i, c := range cells {
		out[i] = Point{c.X - minX, c.Y - minY}
	}
	return out, Point{minX, minY}, nil
}

// Detect steps a copy of the pattern up to maxPeriod generations looking for
// the first generation at which it reappears (possibly translated).
func Detect(rule Rule, cells []Point, maxPeriod uint64) (Behaviour, error) {
	u, err := New(rule)
	if err != nil {
		return Behaviour{}, err
	}
	if err := u.Place(cells, 0, 0); err != nil {
		return Behaviour{}, err
	}
	if u.Population() == 0 {
		return Behaviour{Kind: "extinct"}, nil
	}
	if u.Population() > 100_000 {
		return Behaviour{}, fmt.Errorf("pattern too large to classify (%d cells)", u.Population())
	}
	base, corner, err := shape(u, 200_000)
	if err != nil {
		return Behaviour{}, err
	}
	for p := uint64(1); p <= maxPeriod; p++ {
		if err := u.Advance(1); err != nil {
			return Behaviour{}, err
		}
		if u.Population() == 0 {
			return Behaviour{Kind: "extinct", Period: p}, nil
		}
		if u.Population() != uint64(len(base)) {
			continue
		}
		cur, c2, err := shape(u, 200_000)
		if err != nil {
			return Behaviour{}, err
		}
		if equalPts(base, cur) {
			b := Behaviour{Period: p, DX: c2.X - corner.X, DY: c2.Y - corner.Y}
			switch {
			case b.DX == 0 && b.DY == 0 && p == 1:
				b.Kind = "still life"
			case b.DX == 0 && b.DY == 0:
				b.Kind = "oscillator"
			default:
				b.Kind = "spaceship"
			}
			return b, nil
		}
	}
	return Behaviour{Kind: "none"}, nil
}

func equalPts(a, b []Point) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}
