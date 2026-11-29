package life

import (
	"errors"
	"math/rand"
	"strings"
	"testing"
)

// F1: wrapping must never separate a run count from its tag.
func TestRLEWrapNeverSplitsNumbers(t *testing.T) {
	var cells []Point
	// long rows with big runs and gaps so numbers land near column 70
	for y := int64(0); y < 40; y++ {
		for x := int64(0); x < 300; x += 7 + y%5 {
			cells = append(cells, Point{x, y})
			cells = append(cells, Point{x + 1, y})
		}
	}
	txt := FormatRLE(cells, Conway, "")
	lines := strings.Split(strings.TrimSpace(txt), "\n")
	for _, l := range lines[1 : len(lines)-1] {
		if last := l[len(l)-1]; last >= '0' && last <= '9' {
			t.Fatalf("line ends in a bare number: %q", l)
		}
	}
	p, err := ParseRLE(txt)
	if err != nil || !sameCells(p.Cells, cells) {
		t.Fatalf("round trip failed: %v", err)
	}
}

// F2: multi-state letters must be rejected, not misread as dead/alive.
func TestRLERejectsMultiState(t *testing.T) {
	for _, s := range []string{"x = 1, y = 1\nA!", "x = 1, y = 1\nB!", "x = 1, y = 1\n.C!"} {
		if _, err := ParseRLE(s); err == nil {
			t.Fatalf("expected error for %q", s)
		}
	}
}

// F2b: absurd cumulative offsets must error rather than overflow.
func TestRLEOffsetOverflow(t *testing.T) {
	s := "x = 1, y = 1\n" + strings.Repeat("1099511627776b", 5000) + "o!"
	if _, err := ParseRLE(s); err == nil {
		t.Fatal("expected overflow guard")
	}
}

// F3: chaotic soups must hit a memory guard, not the OOM killer; the universe
// must remain usable afterwards.
func TestNodeLimit(t *testing.T) {
	u := mustU(t, Conway)
	u.SetNodeLimit(200_000)
	rng := rand.New(rand.NewSource(1))
	for y := int64(-150); y < 150; y++ {
		for x := int64(-150); x < 150; x++ {
			if rng.Intn(2) == 0 {
				u.Set(x, y, true)
			}
		}
	}
	before := u.Population()
	err := u.Advance(1 << 24)
	if !errors.Is(err, ErrMemory) {
		t.Fatalf("expected ErrMemory, got %v", err)
	}
	if u.Population() != before || u.Gen != 0 {
		t.Fatal("failed step must leave the universe untouched")
	}
	// still usable
	if err := u.Advance(10); err != nil {
		t.Fatalf("universe unusable after limit error: %v", err)
	}
}

// F4: absurd generation counts must say so.
func TestAdvanceTooManyGenerations(t *testing.T) {
	u := mustU(t, Conway)
	loadLib(t, u, "glider")
	err := u.Advance(1 << 61)
	if err == nil || !strings.Contains(err.Error(), "generation") {
		t.Fatalf("want generation-count error, got %v", err)
	}
}

// F5: GC must reclaim dead nodes and preserve the live universe exactly.
func TestGC(t *testing.T) {
	u := mustU(t, Conway)
	loadLib(t, u, "rpentomino")
	u.Advance(1103)
	before, _ := u.Cells(0)
	n0 := u.NodeCount()
	freed := u.GC()
	if freed <= 0 || u.NodeCount() >= n0 {
		t.Fatalf("GC freed %d (nodes %d -> %d)", freed, n0, u.NodeCount())
	}
	after, _ := u.Cells(0)
	if !sameCells(before, after) {
		t.Fatal("GC changed the pattern")
	}
	// engine still correct after GC
	ref := NewNaive(Conway, before)
	for i := 0; i < 50; i++ {
		ref.Step()
	}
	u.Advance(50)
	got, _ := u.Cells(0)
	if !sameCells(got, naiveCells(ref)) {
		t.Fatal("post-GC stepping wrong")
	}
}
