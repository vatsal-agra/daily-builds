// Package gerber writes and reads Gerber RS-274X copper/outline layers and
// Excellon drill files, and extracts a netlist from them (an LVS check that
// uses nothing but the manufacturing files).
package gerber

import (
	"bufio"
	"fmt"
	"io"
	"math"
	"os"
	"path/filepath"
	"sort"

	"viaduct/board"
	"viaduct/geom"
)

// Files names the outputs for a board.
type Files struct {
	Copper  []string // one per layer, top first
	Outline string
	Drill   string
}

// FileNames returns the conventional names for base in dir.
func FileNames(dir, base string, layers int) Files {
	f := Files{Outline: filepath.Join(dir, base+".gko"), Drill: filepath.Join(dir, base+".drl")}
	for l := 0; l < layers; l++ {
		ext := fmt.Sprintf(".g%d", l+1)
		if l == 0 {
			ext = ".gtl"
		} else if l == layers-1 {
			ext = ".gbl"
		}
		f.Copper = append(f.Copper, filepath.Join(dir, base+ext))
	}
	return f
}

type aperture struct {
	kind byte // 'C', 'R', 'O'
	w, h float64
}

func (a aperture) key() string { return fmt.Sprintf("%c%.6f/%.6f", a.kind, a.w, a.h) }

type op struct {
	ap    aperture
	flash bool
	a, b  geom.Pt
}

// coord formats millimetres in 4.6 fixed format (leading zeros omitted).
func coord(v float64) string { return fmt.Sprintf("%d", int64(math.Round(v*1e6))) }

func writeGerber(w io.Writer, b *board.Board, comment string, ops []op) error {
	bw := bufio.NewWriter(w)
	fmt.Fprintf(bw, "G04 Viaduct %s*\n%%FSLAX46Y46*%%\n%%MOMM*%%\n%%LPD*%%\n", comment)
	// Assign aperture codes in first-use order (deterministic).
	codes := map[string]int{}
	var list []aperture
	for _, o := range ops {
		if _, ok := codes[o.ap.key()]; !ok {
			codes[o.ap.key()] = 10 + len(list)
			list = append(list, o.ap)
		}
	}
	for i, a := range list {
		switch a.kind {
		case 'C':
			fmt.Fprintf(bw, "%%ADD%dC,%.6f*%%\n", 10+i, a.w)
		default:
			fmt.Fprintf(bw, "%%ADD%d%c,%.6fX%.6f*%%\n", 10+i, a.kind, a.w, a.h)
		}
	}
	fmt.Fprintln(bw, "G01*")
	cur := -1
	flip := func(p geom.Pt) geom.Pt { return geom.Pt{X: p.X, Y: b.H - p.Y} } // Gerber is y-up
	for _, o := range ops {
		if c := codes[o.ap.key()]; c != cur {
			fmt.Fprintf(bw, "D%d*\n", c)
			cur = c
		}
		a := flip(o.a)
		if o.flash {
			fmt.Fprintf(bw, "X%sY%sD03*\n", coord(a.X), coord(a.Y))
			continue
		}
		e := flip(o.b)
		fmt.Fprintf(bw, "X%sY%sD02*\nX%sY%sD01*\n", coord(a.X), coord(a.Y), coord(e.X), coord(e.Y))
	}
	fmt.Fprintln(bw, "M02*")
	return bw.Flush()
}

func padOp(p *board.Pad) op {
	switch p.Def.Shape {
	case board.ShapeCircle:
		return op{ap: aperture{'C', p.W, 0}, flash: true, a: p.Pos}
	case board.ShapeOval:
		return op{ap: aperture{'O', p.W, p.H}, flash: true, a: p.Pos}
	}
	return op{ap: aperture{'R', p.W, p.H}, flash: true, a: p.Pos}
}

// Write emits every copper layer, the outline and the drill file.
func Write(b *board.Board, dir, base string) (Files, error) {
	files := FileNames(dir, base, b.Layers)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return files, err
	}
	for l := 0; l < b.Layers; l++ {
		var ops []op
		for _, p := range b.Pads {
			if p.OnLayer(l) {
				ops = append(ops, padOp(p))
			}
		}
		for _, v := range b.Vias {
			ops = append(ops, op{ap: aperture{'C', v.Dia, 0}, flash: true, a: v.Pos})
		}
		for _, t := range b.Tracks {
			if t.Layer != l {
				continue
			}
			if t.A == t.B {
				ops = append(ops, op{ap: aperture{'C', t.Width, 0}, flash: true, a: t.A})
			} else {
				ops = append(ops, op{ap: aperture{'C', t.Width, 0}, a: t.A, b: t.B})
			}
		}
		if err := writeFile(files.Copper[l], func(w io.Writer) error {
			return writeGerber(w, b, fmt.Sprintf("copper layer %d (%s)", l+1, b.LayerName(l)), ops)
		}); err != nil {
			return files, err
		}
	}
	corners := []geom.Pt{{X: 0, Y: 0}, {X: b.W, Y: 0}, {X: b.W, Y: b.H}, {X: 0, Y: b.H}}
	var outline []op
	for i := range corners {
		outline = append(outline, op{ap: aperture{'C', 0.1, 0}, a: corners[i], b: corners[(i+1)%4]})
	}
	if err := writeFile(files.Outline, func(w io.Writer) error { return writeGerber(w, b, "board outline", outline) }); err != nil {
		return files, err
	}
	return files, writeFile(files.Drill, func(w io.Writer) error { return writeDrill(w, b) })
}

type hole struct {
	p   geom.Pt
	dia float64
}

func writeDrill(w io.Writer, b *board.Board) error {
	var holes []hole
	for _, p := range b.Pads {
		if p.TH() {
			holes = append(holes, hole{p.Pos, p.Def.Drill})
		}
	}
	for _, v := range b.Vias {
		holes = append(holes, hole{v.Pos, v.Drill})
	}
	tools := map[string]int{}
	var dias []float64
	for _, h := range holes {
		k := fmt.Sprintf("%.3f", h.dia)
		if _, ok := tools[k]; !ok {
			tools[k] = 0
			dias = append(dias, h.dia)
		}
	}
	sort.Float64s(dias)
	bw := bufio.NewWriter(w)
	fmt.Fprintln(bw, "M48\n; Viaduct drill file, plated holes\nMETRIC,TZ")
	for i, d := range dias {
		tools[fmt.Sprintf("%.3f", d)] = i + 1
		fmt.Fprintf(bw, "T%dC%.3f\n", i+1, d)
	}
	fmt.Fprintln(bw, "%\nG90\nG05")
	for i, d := range dias {
		fmt.Fprintf(bw, "T%d\n", i+1)
		for _, h := range holes {
			if fmt.Sprintf("%.3f", h.dia) == fmt.Sprintf("%.3f", d) {
				fmt.Fprintf(bw, "X%.4fY%.4f\n", h.p.X, b.H-h.p.Y)
			}
		}
	}
	fmt.Fprintln(bw, "M30")
	return bw.Flush()
}

func writeFile(path string, f func(io.Writer) error) error {
	fh, err := os.Create(path)
	if err != nil {
		return err
	}
	if err := f(fh); err != nil {
		fh.Close()
		return err
	}
	return fh.Close()
}
