// Package bench generates seeded random boards and compares routers on them.
package bench

import (
	"fmt"
	"math/rand"
	"strings"

	"viaduct/board"
	"viaduct/geom"
)

// GenOptions shape a random board.
type GenOptions struct {
	Seed   int64
	W, H   float64
	Parts  int
	Layers int
	Fill   float64 // fraction of pins put into nets (0..1)
	MaxFan int     // max pins per net
	Rules  board.Rules
}

// DefaultGen is a medium-difficulty 2-layer board.
func DefaultGen(seed int64) GenOptions {
	return GenOptions{Seed: seed, W: 60, H: 45, Parts: 16, Layers: 2, Fill: 0.8, MaxFan: 4, Rules: board.DefaultRules()}
}

var palette = []string{"SOIC8", "SOIC14", "SOIC16", "R0805", "C0603", "SOT23", "HDR1x6", "DIP8", "R0603", "C0805", "HDR2x4", "QFP32"}

// Generate builds the .vd text of a random board (so it exercises the parser too).
func Generate(o GenOptions) (string, error) {
	if o.Parts < 2 || o.W <= 5 || o.H <= 5 || o.Layers < 1 || o.Fill <= 0 || o.Fill > 1 || o.MaxFan < 2 {
		return "", fmt.Errorf("bad generator options %+v", o)
	}
	rng := rand.New(rand.NewSource(o.Seed))
	var sb strings.Builder
	r := o.Rules
	fmt.Fprintf(&sb, "# random board, seed %d\nboard %g %g\nlayers %d\n", o.Seed, o.W, o.H, o.Layers)
	fmt.Fprintf(&sb, "rules track %g clearance %g via %g drill %g edge %g ring %g", r.Track, r.Clearance, r.Via, r.Drill, r.Edge, r.Ring)
	if r.Grid > 0 {
		fmt.Fprintf(&sb, " grid %g", r.Grid)
	}
	sb.WriteString("\n")
	type placed struct {
		mn, mx geom.Pt
		ref    string
		pins   []string
	}
	var parts []placed
	counts := map[byte]int{}
	for i := 0; i < o.Parts; i++ {
		name := palette[rng.Intn(len(palette))]
		fp, err := board.Generate(name)
		if err != nil {
			return "", err
		}
		pref := byte('U')
		switch name[0] {
		case 'R', 'C':
			pref = name[0]
		case 'H':
			pref = 'J'
		case 'S':
			if name == "SOT23" {
				pref = 'Q'
			}
		}
		counts[pref]++
		ref := fmt.Sprintf("%c%d", pref, counts[pref])
		pt := &board.Part{Ref: ref, FP: fp}
		for range fp.Pads {
			pt.Pads = append(pt.Pads, &board.Pad{Part: pt})
		}
		ok := false
		for try := 0; try < 400 && !ok; try++ {
			pt.Rot = 90 * rng.Intn(4)
			pt.X = 3 + rng.Float64()*(o.W-6)
			pt.Y = 3 + rng.Float64()*(o.H-6)
			pt.X, pt.Y = float64(int(pt.X*4))/4, float64(int(pt.Y*4))/4
			pt.Place()
			mn, mx := pt.Courtyard(1.2)
			if mn.X < 0.5 || mn.Y < 0.5 || mx.X > o.W-0.5 || mx.Y > o.H-0.5 {
				continue
			}
			ok = true
			for _, q := range parts {
				if geom.RectRect(mn, mx, q.mn, q.mx) == 0 {
					ok = false
					break
				}
			}
		}
		if !ok {
			continue
		}
		mn, mx := pt.Courtyard(1.2)
		pl := placed{mn: mn, mx: mx, ref: ref}
		for _, d := range fp.Pads {
			pl.pins = append(pl.pins, ref+"."+d.Name)
		}
		parts = append(parts, pl)
		fmt.Fprintf(&sb, "part %s %s at %g %g", ref, name, pt.X, pt.Y)
		if pt.Rot != 0 {
			fmt.Fprintf(&sb, " rot %d", pt.Rot)
		}
		sb.WriteString("\n")
	}
	if len(parts) < 2 {
		return "", fmt.Errorf("could not place two parts on a %gx%g board", o.W, o.H)
	}
	// Nets: mostly local (nearest parts), like real schematics.
	var pool []string
	for _, p := range parts {
		pool = append(pool, p.pins...)
	}
	rng.Shuffle(len(pool), func(i, j int) { pool[i], pool[j] = pool[j], pool[i] })
	use := int(float64(len(pool)) * o.Fill)
	pool = pool[:use]
	center := map[string]geom.Pt{}
	for _, p := range parts {
		c := geom.Pt{X: (p.mn.X + p.mx.X) / 2, Y: (p.mn.Y + p.mx.Y) / 2}
		for _, pin := range p.pins {
			center[pin] = c
		}
	}
	used := map[string]bool{}
	n := 0
	for _, a := range pool {
		if used[a] {
			continue
		}
		fan := 2 + rng.Intn(o.MaxFan-1)
		net := []string{a}
		used[a] = true
		for len(net) < fan {
			best, bd := "", 1e18
			for _, b := range pool {
				if used[b] || strings.Split(b, ".")[0] == strings.Split(a, ".")[0] {
					continue
				}
				d := center[a].DistTo(center[b]) + rng.Float64()*15
				if d < bd {
					best, bd = b, d
				}
			}
			if best == "" {
				break
			}
			used[best] = true
			net = append(net, best)
		}
		if len(net) < 2 {
			continue
		}
		n++
		fmt.Fprintf(&sb, "net N%d %s\n", n, strings.Join(net, " "))
	}
	return sb.String(), nil
}
