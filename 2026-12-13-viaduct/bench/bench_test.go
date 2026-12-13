package bench

import (
	"strings"
	"testing"

	"viaduct/board"
)

func TestGeneratorIsDeterministicAndParses(t *testing.T) {
	for seed := int64(1); seed <= 20; seed++ {
		a, err := Generate(DefaultGen(seed))
		if err != nil {
			t.Fatal(err)
		}
		b, _ := Generate(DefaultGen(seed))
		if a != b {
			t.Fatal("generator not deterministic")
		}
		if _, err := board.Parse(strings.NewReader(a)); err != nil {
			t.Fatalf("seed %d: generated board does not parse: %v", seed, err)
		}
	}
	o := DefaultGen(1)
	o.Rules.Grid = 0.3
	s, _ := Generate(o)
	if !strings.Contains(s, "grid 0.3") {
		t.Fatal("grid rule not emitted (review finding R3)")
	}
	if _, err := Generate(GenOptions{Parts: 1}); err == nil {
		t.Fatal("bad options accepted")
	}
}

func TestBenchRunsBothRoutersLegally(t *testing.T) {
	rows, sums, err := Run(1, 3, DefaultGen, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 6 || len(sums) != 2 {
		t.Fatalf("rows %d sums %d", len(rows), len(sums))
	}
	for _, r := range rows {
		if r.DRCErrors != 0 {
			t.Fatalf("seed %d %s produced %d DRC errors", r.Seed, r.Router, r.DRCErrors)
		}
	}
	if sums[0].NetsRouted < sums[1].NetsRouted {
		t.Fatalf("PathFinder routed fewer nets (%d) than sequential (%d)", sums[0].NetsRouted, sums[1].NetsRouted)
	}
}
