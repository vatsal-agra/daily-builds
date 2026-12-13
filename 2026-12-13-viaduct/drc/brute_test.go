package drc

import (
	"math/rand"
	"strings"
	"testing"

	"viaduct/board"
	"viaduct/geom"
)

// bruteCounts recomputes shorts/clearance violations with an O(n^2) loop and
// no spatial hash, as an oracle for Check.
func bruteCounts(b *board.Board) (shorts, clr int) {
	items := Items(b)
	for i := range items {
		for j := i + 1; j < len(items); j++ {
			a, c := items[i], items[j]
			if a.Layers&c.Layers == 0 || (a.Net >= 0 && a.Net == c.Net) {
				continue
			}
			d := geom.Dist(a.Shape, c.Shape)
			if d <= tolerance {
				shorts++
			} else if d < b.Rules.Clearance-tolerance {
				clr++
			}
		}
	}
	return
}

func TestCheckMatchesBruteForce(t *testing.T) {
	base := "board 30 20\nlayers 2\nrules track 0.2 clearance 0.3 via 0.6 drill 0.3\npart U1 SOIC8 at 8 10\npart R1 R0805 at 20 6\npart J1 HDR1x3 at 24 14\nnet A U1.1 R1.1\nnet B U1.2 R1.2 J1.1\nnet C U1.3 J1.2\n"
	for seed := int64(1); seed <= 200; seed++ {
		b, err := board.Parse(strings.NewReader(base))
		if err != nil {
			t.Fatal(err)
		}
		rng := rand.New(rand.NewSource(seed))
		for k := 0; k < 25; k++ {
			p := geom.Pt{X: 1 + rng.Float64()*28, Y: 1 + rng.Float64()*18}
			q := p
			if rng.Intn(4) > 0 {
				q = geom.Pt{X: p.X + (rng.Float64()-0.5)*8, Y: p.Y + (rng.Float64()-0.5)*8}
			}
			b.Tracks = append(b.Tracks, board.Track{Layer: rng.Intn(2), A: p, B: q, Width: 0.2 + rng.Float64()*0.3, Net: rng.Intn(3)})
		}
		for k := 0; k < 6; k++ {
			b.Vias = append(b.Vias, board.Via{Pos: geom.Pt{X: 1 + rng.Float64()*28, Y: 1 + rng.Float64()*18}, Dia: 0.6, Drill: 0.3, Net: rng.Intn(3)})
		}
		rep := Check(b)
		s, c := 0, 0
		for _, v := range rep.Violations {
			switch v.Kind {
			case Short:
				s++
			case Clearance:
				c++
			}
		}
		bs, bc := bruteCounts(b)
		if s != bs || c != bc {
			t.Fatalf("seed %d: Check found %d shorts/%d clearance, brute force %d/%d", seed, s, c, bs, bc)
		}
	}
}
