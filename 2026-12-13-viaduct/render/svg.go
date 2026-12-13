// Package render draws boards as SVG.
package render

import (
	"fmt"
	"html"
	"io"
	"math"

	"viaduct/board"
	"viaduct/drc"
	"viaduct/geom"
)

// LayerColors are used for copper layers 0..7.
var LayerColors = []string{"#d6453d", "#3b7dd8", "#2fa36b", "#c9a227", "#9b59b6", "#e67e22", "#16a085", "#7f8c8d"}

// Options control what is drawn.
type Options struct {
	Layers     []bool // nil = all
	Violations []drc.Violation
	Scale      float64 // px per mm (default 20)
	Title      string
	Highlight  int // net index to emphasise, -1 for none
}

func color(l, layers int) string {
	if l == layers-1 && layers > 1 {
		return LayerColors[1]
	}
	if l == 0 {
		return LayerColors[0]
	}
	return LayerColors[(l+1)%len(LayerColors)]
}

func show(o Options, l int) bool { return o.Layers == nil || (l < len(o.Layers) && o.Layers[l]) }

func shapeSVG(w io.Writer, s geom.Shape, fill string, opacity float64) {
	if s.Kind == geom.Rect {
		fmt.Fprintf(w, `<rect x="%.4f" y="%.4f" width="%.4f" height="%.4f" fill="%s" fill-opacity="%.2f"/>`+"\n",
			s.Min.X, s.Min.Y, s.Max.X-s.Min.X, s.Max.Y-s.Min.Y, fill, opacity)
		return
	}
	if s.A == s.B {
		fmt.Fprintf(w, `<circle cx="%.4f" cy="%.4f" r="%.4f" fill="%s" fill-opacity="%.2f"/>`+"\n", s.A.X, s.A.Y, s.R, fill, opacity)
		return
	}
	fmt.Fprintf(w, `<line x1="%.4f" y1="%.4f" x2="%.4f" y2="%.4f" stroke="%s" stroke-opacity="%.2f" stroke-width="%.4f" stroke-linecap="round"/>`+"\n",
		s.A.X, s.A.Y, s.B.X, s.B.Y, fill, opacity, 2*s.R)
}

// SVG writes a self-contained SVG drawing of the board.
func SVG(w io.Writer, b *board.Board, o Options) error {
	if o.Scale <= 0 {
		o.Scale = 20
	}
	m := 2.0
	pw, ph := (b.W+2*m)*o.Scale, (b.H+2*m)*o.Scale
	fmt.Fprintf(w, `<svg xmlns="http://www.w3.org/2000/svg" width="%.0f" height="%.0f" viewBox="%.3f %.3f %.3f %.3f" font-family="sans-serif">`+"\n",
		pw, ph, -m, -m, b.W+2*m, b.H+2*m)
	if o.Title != "" {
		fmt.Fprintf(w, "<title>%s</title>\n", html.EscapeString(o.Title))
	}
	fmt.Fprintf(w, `<rect x="%.3f" y="%.3f" width="%.3f" height="%.3f" fill="#0f2418"/>`+"\n", -m, -m, b.W+2*m, b.H+2*m)
	fmt.Fprintf(w, `<rect x="0" y="0" width="%.3f" height="%.3f" fill="#1d4a2f" stroke="#e8e2c8" stroke-width="0.08"/>`+"\n", b.W, b.H)
	// Draw from the bottom layer up so the top layer is on top.
	for l := b.Layers - 1; l >= 0; l-- {
		if !show(o, l) {
			continue
		}
		col := color(l, b.Layers)
		fmt.Fprintf(w, `<g id="layer-%d">`+"\n", l)
		for _, t := range b.Tracks {
			if t.Layer != l {
				continue
			}
			op := 0.85
			if o.Highlight >= 0 && t.Net != o.Highlight {
				op = 0.25
			}
			shapeSVG(w, geom.Seg(t.A, t.B, t.Width), col, op)
		}
		fmt.Fprintln(w, "</g>")
	}
	for _, p := range b.Pads {
		col := "#c8a24a"
		if !p.TH() && !show(o, 0) {
			continue
		}
		shapeSVG(w, p.Copper(), col, 0.95)
		if p.TH() {
			fmt.Fprintf(w, `<circle cx="%.4f" cy="%.4f" r="%.4f" fill="#0b0b0b"/>`+"\n", p.Pos.X, p.Pos.Y, p.Def.Drill/2)
		}
	}
	for _, v := range b.Vias {
		fmt.Fprintf(w, `<circle cx="%.4f" cy="%.4f" r="%.4f" fill="#d9d9d9"/><circle cx="%.4f" cy="%.4f" r="%.4f" fill="#0b0b0b"/>`+"\n",
			v.Pos.X, v.Pos.Y, v.Dia/2, v.Pos.X, v.Pos.Y, v.Drill/2)
	}
	for _, pt := range b.Parts {
		mn, mx := pt.Courtyard(0.3)
		fmt.Fprintf(w, `<rect x="%.3f" y="%.3f" width="%.3f" height="%.3f" fill="none" stroke="#f4f1e1" stroke-width="0.06" stroke-dasharray="0.3 0.2" opacity="0.6"/>`+"\n",
			mn.X, mn.Y, mx.X-mn.X, mx.Y-mn.Y)
		fs := math.Min(1.2, math.Max(0.5, (mx.X-mn.X)/5))
		fmt.Fprintf(w, `<text x="%.3f" y="%.3f" font-size="%.2f" fill="#f4f1e1" opacity="0.8">%s</text>`+"\n", mn.X, mn.Y-0.15, fs, html.EscapeString(pt.Ref))
	}
	for _, v := range o.Violations {
		col := "#ff2bd6"
		if v.Warning {
			col = "#ffd400"
		}
		fmt.Fprintf(w, `<g><title>%s</title><circle cx="%.3f" cy="%.3f" r="0.7" fill="none" stroke="%s" stroke-width="0.15"/><line x1="%.3f" y1="%.3f" x2="%.3f" y2="%.3f" stroke="%s" stroke-width="0.1"/><line x1="%.3f" y1="%.3f" x2="%.3f" y2="%.3f" stroke="%s" stroke-width="0.1"/></g>`+"\n",
			html.EscapeString(v.Kind+": "+v.Msg), v.X, v.Y, col, v.X-1, v.Y, v.X+1, v.Y, col, v.X, v.Y-1, v.X, v.Y+1, col)
	}
	fmt.Fprintln(w, "</svg>")
	return nil
}
