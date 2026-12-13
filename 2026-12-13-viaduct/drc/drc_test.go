package drc

import (
	"strings"
	"testing"

	"viaduct/board"
)

const base = `board 30 20
layers 2
rules track 0.25 clearance 0.2 via 0.6 drill 0.3 edge 0.5 ring 0.1
part R1 R0805 at 5 10
part R2 R0805 at 25 10
part J1 HDR1x2 at 15 15 rot 90
net A R1.2 R2.1
net B R1.1 J1.1
`

func parse(t *testing.T, extra string) *board.Board {
	t.Helper()
	b, err := board.Parse(strings.NewReader(base + extra))
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func kinds(r *Report) map[string]int {
	m := map[string]int{}
	for _, v := range r.Violations {
		m[v.Kind]++
	}
	return m
}

// A hand-routed legal board: A on top straight across, B dog-legs through a via.
const legal = `track 0 5.95 10 24.05 10 0.25 A
track 0 4.05 10 4.05 13 0.25 B
via 4.05 13 0.6 0.3 B
track 1 4.05 13 16.27 13 0.25 B
track 1 16.27 13 16.27 15 0.25 B
`

func TestLegalBoardIsClean(t *testing.T) {
	r := Check(parse(t, legal))
	if r.Errors != 0 || r.Warnings != 0 || r.Connected != 2 {
		t.Fatalf("expected clean, got %+v", r.Violations)
	}
}

func TestEachRuleFires(t *testing.T) {
	cases := []struct {
		name, extra, kind string
		warn              bool
	}{
		{"open (no copper)", "", Open, false},
		{"short", legal + "track 1 10 9 10 14 0.25 A\n", Short, false},
		{"clearance", legal + "track 0 8 10.4 12 10.4 0.25 B\n", Clearance, false},
		{"edge", legal + "track 1 1 0.3 3 0.3 0.25 A\n", EdgeClr, false},
		{"width", legal + "track 1 20 18 22 18 0.1 A\n", Width, false},
		{"ring", legal + "via 20 5 0.4 0.3 A\n", Ring, false},
		{"hole spacing", legal + "via 20 5 0.6 0.3 A\nvia 20.45 5 0.6 0.3 A\n", HoleClr, false},
		{"dangling", legal + "track 1 20 5 22 5 0.25 A\n", Dangling, true},
		{"off board", legal + "track 1 29 5 31 5 0.25 A\n", OffBoard, false},
	}
	for _, c := range cases {
		r := Check(parse(t, c.extra))
		k := kinds(r)
		if k[c.kind] == 0 {
			t.Errorf("%s: no %s violation; got %v", c.name, c.kind, r.Violations)
			continue
		}
		for _, v := range r.Violations {
			if v.Kind == c.kind && v.Warning != c.warn {
				t.Errorf("%s: warning=%v, want %v", c.name, v.Warning, c.warn)
			}
		}
	}
}

func TestClearanceIsExactAtTheLimit(t *testing.T) {
	// Parallel tracks exactly one clearance apart: legal. 1 µm closer: violation.
	b := parse(t, legal+"track 1 8 3 12 3 0.25 A\ntrack 1 8 3.45 12 3.45 0.25 B\n")
	if k := kinds(Check(b)); k[Clearance] != 0 {
		t.Fatalf("exactly-at-clearance flagged: %v", k)
	}
	b = parse(t, legal+"track 1 8 3 12 3 0.25 A\ntrack 1 8 3.449 12 3.449 0.25 B\n")
	if k := kinds(Check(b)); k[Clearance] != 1 {
		t.Fatalf("1 µm violation missed: %v", k)
	}
}

func TestLayersAreIndependent(t *testing.T) {
	// Crossing tracks of different nets on different layers are fine.
	b := parse(t, legal+"track 1 10 8 10 12 0.25 A\n")
	if k := kinds(Check(b)); k[Short] != 0 {
		t.Fatalf("top/bottom crossing reported as short: %v", k)
	}
}

func TestViaConnectsLayers(t *testing.T) {
	b := parse(t, legal)
	b.Vias = nil // without the via, net B's two layers are separate
	r := Check(b)
	if kinds(r)[Open] != 1 {
		t.Fatalf("expected net B open without its via, got %v", r.Violations)
	}
}
