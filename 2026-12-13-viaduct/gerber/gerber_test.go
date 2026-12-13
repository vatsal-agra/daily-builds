package gerber

import (
	"os"
	"strings"
	"testing"

	"viaduct/board"
	"viaduct/route"
)

func routed(t *testing.T, name string) *board.Board {
	t.Helper()
	data, err := os.ReadFile("../examples/" + name + ".vd")
	if err != nil {
		t.Fatal(err)
	}
	b, err := board.Parse(strings.NewReader(string(data)))
	if err != nil {
		t.Fatal(err)
	}
	res, err := route.Route(b, route.DefaultOptions())
	if err != nil {
		t.Fatal(err)
	}
	return res.Board
}

func TestRoundTripLVSMatches(t *testing.T) {
	for _, name := range []string{"blinky", "mcu", "sensor4"} {
		b := routed(t, name)
		dir := t.TempDir()
		files, err := Write(b, dir, name)
		if err != nil {
			t.Fatal(err)
		}
		if len(files.Copper) != b.Layers {
			t.Fatalf("%d copper files for %d layers", len(files.Copper), b.Layers)
		}
		rep, err := Extract(b, files)
		if err != nil {
			t.Fatal(err)
		}
		if !rep.OK() || rep.NetsOK != rep.NetsTotal || rep.Floating != 0 {
			t.Fatalf("%s: LVS mismatch: %+v", name, rep)
		}
		if rep.MinSpacing < b.Rules.Clearance-1e-5 {
			t.Fatalf("%s: min spacing %.4f below clearance", name, rep.MinSpacing)
		}
		// Shape count: every pad on its layers, vias on all layers, one shape per track.
		want := len(b.Tracks) + len(b.Vias)*b.Layers
		for _, p := range b.Pads {
			if p.TH() {
				want += b.Layers
			} else {
				want++
			}
		}
		if rep.Shapes != want {
			t.Fatalf("%s: read %d shapes, wrote %d", name, rep.Shapes, want)
		}
		holes := len(b.Vias)
		for _, p := range b.Pads {
			if p.TH() {
				holes++
			}
		}
		if rep.Holes != holes {
			t.Fatalf("%s: read %d holes, wrote %d", name, rep.Holes, holes)
		}
	}
}

func tamper(t *testing.T, path string, f func([]string) []string) {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	lines := f(strings.Split(string(data), "\n"))
	os.WriteFile(path, []byte(strings.Join(lines, "\n")), 0o644)
}

func TestLVSCatchesTampering(t *testing.T) {
	b := routed(t, "blinky")
	check := func(desc string, mutate func(Files), wantSub string) {
		dir := t.TempDir()
		files, err := Write(b, dir, "x")
		if err != nil {
			t.Fatal(err)
		}
		mutate(files)
		rep, err := Extract(b, files)
		if err != nil {
			t.Fatal(err)
		}
		found := false
		for _, p := range rep.Problems {
			if strings.Contains(p, wantSub) {
				found = true
			}
		}
		if !found {
			t.Errorf("%s: expected a %q problem, got %v", desc, wantSub, rep.Problems)
		}
	}
	// 1. Delete every draw on the top layer: nets fall apart.
	check("deleted top copper", func(f Files) {
		tamper(t, f.Copper[0], func(l []string) []string {
			var out []string
			for _, s := range l {
				if !strings.HasSuffix(s, "D01*") {
					out = append(out, s)
				}
			}
			return out
		})
	}, "open")
	// 2. Draw a fat bar across the middle of the bottom layer: shorts.
	check("added bridge", func(f Files) {
		tamper(t, f.Copper[1], func(l []string) []string {
			n := len(l)
			return append(l[:n-2:n-2], "%ADD99C,0.500000*%", "D99*", "X2000000Y15000000D02*", "X38000000Y15000000D01*", "M02*", "")
		})
	}, "short")
	// 3. Drop the drill file's via holes: layer changes break.
	check("removed drills", func(f Files) {
		tamper(t, f.Drill, func(l []string) []string {
			var out []string
			tool := ""
			for _, s := range l {
				if strings.HasPrefix(s, "T") && !strings.Contains(s, "C") {
					tool = s
				}
				if tool == "T1" && strings.HasPrefix(s, "X") { // T1 is the smallest drill: the vias
					continue
				}
				out = append(out, s)
			}
			return out
		})
	}, "open")
}

func TestReaderRejectsWhatItCannotRead(t *testing.T) {
	cases := map[string]string{
		"arc":         "%FSLAX46Y46*%\n%MOMM*%\n%ADD10C,0.2*%\nD10*\nG02X1Y1I1J0D01*\nM02*\n",
		"region":      "%FSLAX46Y46*%\n%MOMM*%\nG36*\nM02*\n",
		"no eof":      "%FSLAX46Y46*%\n%MOMM*%\n",
		"undefined D": "%FSLAX46Y46*%\n%MOMM*%\nD11*\nM02*\n",
		"rect draw":   "%FSLAX46Y46*%\n%MOMM*%\n%ADD10R,1X1*%\nD10*\nX0Y0D02*\nX1000000Y0D01*\nM02*\n",
		"clear":       "%FSLAX46Y46*%\n%MOMM*%\n%LPC*%\nM02*\n",
	}
	for name, src := range cases {
		if _, err := ReadGerber(strings.NewReader(src)); err == nil {
			t.Errorf("%s: expected an error", name)
		}
	}
	// Inches are converted.
	l, err := ReadGerber(strings.NewReader("%FSLAX24Y24*%\n%MOIN*%\n%ADD10C,0.01*%\nD10*\nX10000Y0D03*\nM02*\n"))
	if err != nil {
		t.Fatal(err)
	}
	if s := l.Shapes[0]; s.A.X != 25.4 || s.R != 0.127 {
		t.Fatalf("inch conversion: %+v", s)
	}
	if _, err := ReadDrill(strings.NewReader("M48\nMETRIC\nT1C0.3\n%\nT2\nX1.0Y1.0\nM30\n")); err == nil {
		t.Error("undefined drill tool accepted")
	}
}
