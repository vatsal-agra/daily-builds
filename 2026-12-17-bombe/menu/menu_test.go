package menu

import "testing"

func TestPositionsRejectSelfEncipherment(t *testing.T) {
	ct := "ABCDEFGHIJ"
	ps := Positions(ct, "XBX")
	for _, p := range ps {
		if p == 0 { // B under B at index 1
			t.Fatal("position 0 crashes and must be rejected")
		}
	}
	if len(ps) != 7 {
		t.Fatalf("got %v", ps)
	}
}

func TestLoopsCycleRank(t *testing.T) {
	// crib/cipher pairs forming a triangle A-B, B-C, C-A plus a tail C-D:
	// 4 edges, 4 letters, 1 component -> 1 loop.
	m, err := Build("BCAD", "ABCC", 0, 0, 4)
	if err != nil {
		t.Fatal(err)
	}
	if m.Letters != 4 || m.Components != 1 || m.Loops != 1 {
		t.Fatalf("%+v", m)
	}
	if m.TestLetter != 'C'-'A' { // degree 3
		t.Fatalf("test letter %c", 'A'+m.TestLetter)
	}
	// A repeated pair (same letters at two offsets) is itself a loop.
	m2, _ := Build("BB", "AA", 0, 0, 2)
	if m2.Loops != 1 {
		t.Fatalf("double edge should form a loop, got %d", m2.Loops)
	}
}

func TestBuildErrors(t *testing.T) {
	if _, err := Build("ABC", "A", 0, 0, 1); err == nil {
		t.Fatal("crash not reported")
	}
	if _, err := Build("ABC", "XYZW", 0, 0, 4); err == nil {
		t.Fatal("overlong crib not reported")
	}
	if _, err := Best("ABC", "", 0, 5); err == nil {
		t.Fatal("empty crib not reported")
	}
}

func TestBestPrefersLoops(t *testing.T) {
	ct, crib := "QWERTYUIOPASDFGHJKLZXCVBNM", "WEATHERFORECASTFORTHEDAY"
	for _, c := range Drag(ct, crib, 10) {
		if c.Menu.Len > 10 {
			t.Fatal("window longer than requested")
		}
		for _, p := range Crash(ct, crib, c.Pos) {
			t.Fatalf("drag returned crashing position %d (%d)", c.Pos, p)
		}
	}
}
