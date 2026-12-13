package fuzz

import (
	"fmt"
	"os"
	"strings"
	"testing"

	"viaduct/bench"
	"viaduct/board"
	"viaduct/drc"
	"viaduct/route"
)

func TestRouterLegality(t *testing.T) {
	seeds := 12
	if s := os.Getenv("FUZZ_SEEDS"); s != "" {
		fmt.Sscan(s, &seeds)
	}
	for seed := 1; seed <= seeds; seed++ {
		for _, layers := range []int{1, 2, 4} {
			for _, grid := range []float64{0, 0.3} {
				o := bench.DefaultGen(int64(seed))
				o.Layers = layers
				o.Rules.Grid = grid
				if layers == 1 {
					o.Parts = 8
				}
				txt, err := bench.Generate(o)
				if err != nil {
					t.Fatal(err)
				}
				b, err := board.Parse(strings.NewReader(txt))
				if err != nil {
					t.Fatalf("seed %d: %v", seed, err)
				}
				opt := route.DefaultOptions()
				opt.MaxIters = 30
				res, err := route.Route(b, opt)
				if err != nil {
					t.Fatalf("seed %d L%d: %v", seed, layers, err)
				}
				rep := drc.Check(res.Board)
				opens := 0
				for _, v := range rep.Violations {
					if v.Kind == drc.Open {
						opens++
					} else if !v.Warning {
						t.Errorf("seed %d L%d grid %g: %s %s", seed, layers, grid, v.Kind, v.Msg)
					} else {
						t.Errorf("seed %d L%d grid %g: warning %s %s", seed, layers, grid, v.Kind, v.Msg)
					}
				}
				if opens != len(res.Failed) {
					t.Errorf("seed %d L%d: %d opens but %d failed nets", seed, layers, opens, len(res.Failed))
				}
				t.Logf("seed %2d L%d grid %.2f: %d/%d routed, iters %d, conv %v", seed, layers, grid, len(res.Routed), len(res.Routed)+len(res.Failed), len(res.Iters), res.Converged)
			}
		}
	}
}
