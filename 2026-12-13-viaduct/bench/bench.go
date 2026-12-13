package bench

import (
	"fmt"
	"io"
	"strings"
	"time"

	"viaduct/board"
	"viaduct/drc"
	"viaduct/route"
)

// Row is one router's result on one board.
type Row struct {
	Seed      int64
	Router    string
	Nets      int
	Routed    int
	Wire      float64
	Vias      int
	Millis    float64
	Iters     int
	DRCErrors int // excluding opens of nets the router reported as failed
}

// Summary aggregates rows per router.
type Summary struct {
	Router        string
	Boards        int
	Complete      int // boards with every net routed
	NetsRouted    int
	NetsTotal     int
	Wire          float64 // over boards both routers completed
	Vias          int
	Millis        float64
	IllegalBoards int
}

// Run generates boards for seeds [first, first+n) and routes each with
// PathFinder and with the sequential baseline (same net order, same costs).
func Run(first int64, n int, gen func(int64) GenOptions, progress io.Writer) ([]Row, []Summary, error) {
	var rows []Row
	for s := first; s < first+int64(n); s++ {
		txt, err := Generate(gen(s))
		if err != nil {
			return nil, nil, err
		}
		b, err := board.Parse(strings.NewReader(txt))
		if err != nil {
			return nil, nil, fmt.Errorf("seed %d: %w", s, err)
		}
		for _, mode := range []string{"pathfinder", "sequential"} {
			opt := route.DefaultOptions()
			opt.Negotiate = mode == "pathfinder"
			opt.Refine = false // compare the algorithms on identical grids
			t0 := time.Now()
			res, err := route.Route(b, opt)
			if err != nil {
				return nil, nil, fmt.Errorf("seed %d %s: %w", s, mode, err)
			}
			ms := float64(time.Since(t0).Microseconds()) / 1000
			rep := drc.Check(res.Board)
			bad := rep.Errors
			for _, v := range rep.Violations {
				if v.Kind == drc.Open {
					bad--
				}
			}
			st := res.Board.CopperStats()
			row := Row{Seed: s, Router: mode, Nets: len(res.Routed) + len(res.Failed), Routed: len(res.Routed),
				Wire: st.Wirelength, Vias: st.Vias, Millis: ms, Iters: len(res.Iters), DRCErrors: bad}
			rows = append(rows, row)
			if progress != nil {
				fmt.Fprintf(progress, "seed %3d %-10s %3d/%3d nets  wire %7.1f mm  vias %4d  %7.1f ms  drc-errors %d\n",
					s, mode, row.Routed, row.Nets, row.Wire, row.Vias, row.Millis, row.DRCErrors)
			}
		}
	}
	// Summaries; wire/vias compared only on boards both routers completed.
	both := map[int64]bool{}
	done := map[int64]int{}
	for _, r := range rows {
		if r.Routed == r.Nets {
			done[r.Seed]++
		}
	}
	for s, c := range done {
		if c == 2 {
			both[s] = true
		}
	}
	var sums []Summary
	for _, mode := range []string{"pathfinder", "sequential"} {
		sm := Summary{Router: mode}
		for _, r := range rows {
			if r.Router != mode {
				continue
			}
			sm.Boards++
			if r.Routed == r.Nets {
				sm.Complete++
			}
			sm.NetsRouted += r.Routed
			sm.NetsTotal += r.Nets
			sm.Millis += r.Millis
			if r.DRCErrors > 0 {
				sm.IllegalBoards++
			}
			if both[r.Seed] {
				sm.Wire += r.Wire
				sm.Vias += r.Vias
			}
		}
		sums = append(sums, sm)
	}
	return rows, sums, nil
}

// Markdown renders a summary table.
func Markdown(w io.Writer, sums []Summary) {
	fmt.Fprintln(w, "| router | boards fully routed | nets routed | wire on common boards (mm) | vias on common boards | total time (ms) | illegal boards |")
	fmt.Fprintln(w, "|---|---|---|---|---|---|---|")
	for _, s := range sums {
		fmt.Fprintf(w, "| %s | %d/%d | %d/%d (%.1f%%) | %.0f | %d | %.0f | %d |\n", s.Router, s.Complete, s.Boards,
			s.NetsRouted, s.NetsTotal, 100*float64(s.NetsRouted)/float64(max(1, s.NetsTotal)), s.Wire, s.Vias, s.Millis, s.IllegalBoards)
	}
}
