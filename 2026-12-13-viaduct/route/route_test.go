package route

import (
	"os"
	"strconv"
	"strings"
	"testing"

	"viaduct/board"
	"viaduct/drc"
	"viaduct/geom"
)

func parse(t *testing.T, s string) *board.Board {
	t.Helper()
	b, err := board.Parse(strings.NewReader(s))
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func load(t *testing.T, path string) *board.Board {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return parse(t, string(data))
}

// legal asserts the routed board has no DRC errors other than opens for the
// nets the router admitted it failed.
func legal(t *testing.T, res *Result) *drc.Report {
	t.Helper()
	rep := drc.Check(res.Board)
	opens := 0
	for _, v := range rep.Violations {
		if v.Kind == drc.Open {
			opens++
			continue
		}
		t.Errorf("DRC %s: %s", v.Kind, v.Msg)
	}
	if opens != len(res.Failed) {
		t.Errorf("%d opens but %d failed nets", opens, len(res.Failed))
	}
	return rep
}

func TestTwoPinNet(t *testing.T) {
	b := parse(t, "board 20 10\npart R1 R0805 at 4 5\npart R2 R0805 at 16 5\nnet A R1.2 R2.1\n")
	res, err := Route(b, DefaultOptions())
	if err != nil {
		t.Fatal(err)
	}
	if len(res.Routed) != 1 || len(res.Failed) != 0 || !res.Converged {
		t.Fatalf("routed %v failed %v", res.Routed, res.Failed)
	}
	legal(t, res)
	st := res.Board.CopperStats()
	// Pads face each other on the same row: a straight top-layer track, no vias.
	if st.Vias != 0 || st.Wirelength > 12.1-1.0 {
		t.Fatalf("expected a short straight track, got %.2f mm and %d vias", st.Wirelength, st.Vias)
	}
}

// Every cell the grid calls free for a net must be geometrically legal for a
// track centre of that net, checked against exact pad geometry (and edges).
func TestObstacleMapsAgainstGeometry(t *testing.T) {
	b := load(t, "../examples/mcu.vd")
	g, err := BuildGrid(b)
	if err != nil {
		t.Fatal(err)
	}
	r := b.Rules
	kt := r.Track/2 + r.Clearance
	for l := 0; l < g.L; l++ {
		for c := 0; c < g.N; c++ {
			p := g.Center(c)
			for _, pad := range b.Pads {
				if !pad.OnLayer(l) {
					continue
				}
				d := geom.DistPoint(p, pad.Copper())
				own := g.CellOwner[l][c]
				if d < kt-1e-6 && (own == Free || (own >= 0 && int(own) != pad.Net)) {
					t.Fatalf("cell %v layer %d owned by %d but only %.3f from pad %s (net %d)", p, l, own, d, pad.Name(), pad.Net)
				}
				if c%g.W < g.W-1 {
					e := g.HEdge[l][c]
					de := geom.DistSeg(p, g.Center(c+1), pad.Copper())
					if de < kt-1e-6 && (e == Free || (e >= 0 && int(e) != pad.Net)) {
						t.Fatalf("edge from %v right is %d but %.3f from pad %s", p, e, de, pad.Name())
					}
				}
				if l == 0 {
					vo := g.ViaOwner[c]
					if d < r.Via/2+r.Clearance-1e-6 && (vo == Free || (vo >= 0 && int(vo) != pad.Net)) {
						t.Fatalf("via site %v is %d but %.3f from pad %s", p, vo, d, pad.Name())
					}
				}
			}
		}
	}
	for pi, terms := range g.Terms {
		for _, n := range terms {
			p := g.Center(int(n) % g.N)
			if geom.DistPoint(p, b.Pads[pi].Copper()) >= r.Track/2 {
				t.Fatalf("terminal %v does not overlap pad %s", p, b.Pads[pi].Name())
			}
		}
	}
}

func TestExamplesRouteCompletelyAndLegally(t *testing.T) {
	for _, name := range []string{"blinky", "mcu", "sensor4", "dense"} {
		t.Run(name, func(t *testing.T) {
			b := load(t, "../examples/"+name+".vd")
			res, err := Route(b, DefaultOptions())
			if err != nil {
				t.Fatal(err)
			}
			legal(t, res)
			if len(res.Failed) != 0 {
				t.Errorf("%d nets unrouted: %v", len(res.Failed), res.Reasons)
			}
		})
	}
}

func TestPathFinderBeatsSequentialOnMCU(t *testing.T) {
	b := load(t, "../examples/mcu.vd")
	seq := DefaultOptions()
	seq.Negotiate = false
	seq.Refine = false
	rs, err := Route(b, seq)
	if err != nil {
		t.Fatal(err)
	}
	legal(t, rs)
	pf := DefaultOptions()
	pf.Refine = false
	rp, err := Route(b, pf)
	if err != nil {
		t.Fatal(err)
	}
	legal(t, rp)
	if len(rp.Failed) != 0 || len(rs.Failed) == 0 {
		t.Fatalf("expected PathFinder to complete (failed %d) where sequential fails (failed %d)", len(rp.Failed), len(rs.Failed))
	}
	if len(rp.Iters) < 2 {
		t.Fatal("expected negotiation to need several iterations")
	}
	if rp.Iters[0].Overused == 0 || rp.Iters[len(rp.Iters)-1].Overused != 0 {
		t.Fatal("convergence history should start congested and end at zero")
	}
}

func TestDeterministic(t *testing.T) {
	b := load(t, "../examples/mcu.vd")
	var out [2]string
	for i := range out {
		res, err := Route(b, DefaultOptions())
		if err != nil {
			t.Fatal(err)
		}
		var sb strings.Builder
		board.Write(&sb, res.Board)
		out[i] = sb.String()
	}
	if out[0] != out[1] {
		t.Fatal("two runs differ")
	}
}

func TestSingleLayerUsesNoViasAndRefines(t *testing.T) {
	b := load(t, "../examples/blinky.vd")
	b.Layers = 1
	res, err := Route(b, DefaultOptions())
	if err != nil {
		t.Fatal(err)
	}
	legal(t, res)
	if res.Board.CopperStats().Vias != 0 {
		t.Fatal("single-layer board got vias")
	}
	if len(res.Failed) != 0 || res.Refined == "" || res.Grid.Pitch >= b.Rules.Pitch() {
		t.Fatalf("expected refinement to a finer grid to complete the board: failed=%d refined=%q pitch=%g", len(res.Failed), res.Refined, res.Grid.Pitch)
	}
}

func TestUnreachablePadIsReportedNotFaked(t *testing.T) {
	// 0.5 mm-pitch QFP with a coarse explicit grid: some pins cannot be reached.
	b := parse(t, "board 30 30\nrules track 0.2 clearance 0.2 grid 0.4\npart U1 QFP64 at 15 15\npart J1 HDR2x8 at 4 15\n"+
		"net A U1.1 J1.1\nnet B U1.2 J1.2\nnet C U1.3 J1.3\nnet D U1.4 J1.4\n")
	bad, _, err := Unreachable(b)
	if err != nil {
		t.Fatal(err)
	}
	res, err := Route(b, DefaultOptions())
	if err != nil {
		t.Fatal(err)
	}
	legal(t, res)
	if len(bad) == 0 || len(res.Failed) == 0 {
		t.Fatalf("expected unreachable pads (got %v) and failed nets", bad)
	}
	for _, n := range res.Failed {
		if !strings.Contains(res.Reasons[n], "no legal grid access") {
			t.Errorf("reason for %s: %q", b.Nets[n].Name, res.Reasons[n])
		}
	}
	// Without the explicit grid the router refines and completes.
	b.Rules.Grid = 0
	res, err = Route(b, DefaultOptions())
	if err != nil {
		t.Fatal(err)
	}
	legal(t, res)
	if len(res.Failed) != 0 {
		t.Fatalf("refinement should complete the QFP board, failed %v", res.Reasons)
	}
}

func TestWalledOffPad(t *testing.T) {
	// R2.1 sits in a ring of GND header pins with no room between them, on one layer.
	src := "board 30 30\nlayers 1\nrules track 0.3 clearance 0.3\n" +
		"footprint RING\n" +
		"  pad C smd rect 0 0 1 1\n"
	k := 0
	for dx := -1; dx <= 1; dx++ {
		for dy := -1; dy <= 1; dy++ {
			if dx == 0 && dy == 0 {
				continue
			}
			k++
			src += "  pad G" + string(rune('0'+k)) + " smd rect " + ftoa(float64(dx)*1.5) + " " + ftoa(float64(dy)*1.5) + " 1.2 1.2\n"
		}
	}
	src += "end\npart U1 RING at 10 10\npart R1 R0805 at 20 20\nnet S U1.C R1.1\nnet G U1.G1 U1.G2 U1.G3 U1.G4 U1.G5 U1.G6 U1.G7 U1.G8\n"
	b := parse(t, src)
	res, err := Route(b, DefaultOptions())
	if err != nil {
		t.Fatal(err)
	}
	legal(t, res)
	si := b.NetIndex("S")
	if _, failed := res.Reasons[si]; !failed {
		t.Fatal("net S cannot escape the ring on one layer, yet it was reported routed")
	}
}

func ftoa(v float64) string { return strconv.FormatFloat(v, 'f', -1, 64) }
