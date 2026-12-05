package main

import (
	"fmt"
	"math"
	"sort"
	"strings"
)

// Colour modes for the renderers.
const (
	ColorKind   = "kind"   // by rhomb kind (thick/thin…)
	ColorOrient = "orient" // by the orientation of the tile
	ColorRibbon = "ribbon" // five highlighted de Bruijn ribbons, rest muted
	ColorVertex = "vertex" // tiles muted, vertices coloured by star type
)

var kindPalette = []string{"var(--k0)", "var(--k1)", "var(--k2)", "var(--k3)", "var(--k4)", "var(--k5)"}

// kindIndex orders kinds by decreasing acute angle so thick=0, thin=1 …
func kindIndex(t *Tiling) map[int]int {
	set := map[int]bool{}
	for _, tl := range t.Tiles {
		set[tl.Kind] = true
	}
	var ks []int
	for k := range set {
		ks = append(ks, k)
	}
	sort.Sort(sort.Reverse(sort.IntSlice(ks)))
	m := map[int]int{}
	for i, k := range ks {
		m[k] = i
	}
	return m
}

// orientIndex classes a tile by the direction of its first edge (mod 180°) and the angle kind.
func orientClass(t *Tiling, tl Tile, buckets int) int {
	a, b := t.Verts[tl.V[0]], t.Verts[tl.V[1]]
	ang := math.Mod(math.Atan2(b.Y-a.Y, b.X-a.X)+2*math.Pi, math.Pi)
	return int(math.Round(ang/math.Pi*float64(buckets))) % buckets
}

// ribbonHighlights picks, for each ribbon direction, the ribbon passing closest to the origin.
func ribbonHighlights(t *Tiling, ri RibbonInfo) map[int]int {
	best := map[int]float64{}
	pick := map[int]int{}
	dirIdx := map[int]int{}
	var dirs []int
	for _, d := range ri.RibbonDir {
		if _, ok := dirIdx[d]; !ok {
			dirIdx[d] = 0
			dirs = append(dirs, d)
		}
	}
	sort.Ints(dirs)
	for i, d := range dirs {
		dirIdx[d] = i
	}
	for ti, tl := range t.Tiles {
		cx, cy := t.Centroid(tl)
		dist := math.Hypot(cx, cy)
		for _, r := range ri.TileRibbons[ti] {
			d := ri.RibbonDir[r]
			if cur, ok := best[d]; !ok || dist < cur {
				best[d], pick[d] = dist, r
			}
		}
	}
	out := map[int]int{} // ribbon id → highlight class
	for d, r := range pick {
		out[r] = dirIdx[d]
	}
	return out
}

const svgStyle = `
:root{--bg:#fbf9f4;--ink:#2a2622;--edge:#2a2622;--k0:#e8b25a;--k1:#3f8f8b;--k2:#c0584a;--k3:#6a6fb0;--k4:#8caf5a;--k5:#b07ab8;--mute:#e4ded2;
--o0:#e8b25a;--o1:#d9784a;--o2:#c0584a;--o3:#8e5a9b;--o4:#4f7fb0;--o5:#3f8f8b;--o6:#5b9b6a;--o7:#9bb25a;--o8:#cdb04e;--o9:#d8956a}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]){--bg:#17181c;--ink:#e8e4da;--edge:#0d0e10;--k0:#d9a24c;--k1:#3a8580;--k2:#b5524a;--k3:#6f75b8;--k4:#7ea052;--k5:#a070a8;--mute:#2a2c33;
--o0:#d9a24c;--o1:#cf7044;--o2:#b5524a;--o3:#8a5a97;--o4:#4a78a8;--o5:#3a8580;--o6:#55946a;--o7:#8fa552;--o8:#bfa246;--o9:#cc8a62}}
`

// SVG renders the tiling. mode is one of the Color* constants.
func SVG(t *Tiling, mode string, title string) (string, error) {
	if len(t.Tiles) == 0 {
		return "", fmt.Errorf("nothing to render: tiling is empty")
	}
	switch mode {
	case ColorKind, ColorOrient, ColorRibbon, ColorVertex:
	default:
		return "", fmt.Errorf("unknown colour mode %q (kind|orient|ribbon|vertex)", mode)
	}
	x0, y0, x1, y1 := t.Bounds()
	pad := 0.6
	ki := kindIndex(t)
	top := 0.0
	if mode == ColorKind {
		top = 0.6*float64(len(ki)) + 0.1
	}
	w, h := x1-x0+2*pad, y1-y0+2*pad+top
	var sb strings.Builder
	fmt.Fprintf(&sb, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %.3f %.3f" width="900" role="img" aria-label="%s">`, w, h, xmlEsc(title))
	sb.WriteString("<style>" + svgStyle + "</style>")
	fmt.Fprintf(&sb, `<rect width="100%%" height="100%%" fill="var(--bg)"/>`)
	var ri RibbonInfo
	var hl map[int]int
	if mode == ColorRibbon {
		ri = Ribbons(t)
		hl = ribbonHighlights(t, ri)
	}
	// y is flipped so the picture is mathematically oriented
	tx := func(x, y float64) (float64, float64) { return x - x0 + pad, y1 - y + pad + top }
	sw := 0.04
	sb.WriteString(fmt.Sprintf(`<g stroke="var(--edge)" stroke-width="%.3f" stroke-linejoin="round">`, sw))
	for ti, tl := range t.Tiles {
		fill := kindPalette[ki[tl.Kind]%len(kindPalette)]
		switch mode {
		case ColorOrient:
			fill = fmt.Sprintf("var(--o%d)", orientClass(t, tl, 10)%10)
		case ColorRibbon:
			fill = "var(--mute)"
			best := -1
			for _, r := range ri.TileRibbons[ti] {
				if c, ok := hl[r]; ok {
					best = c
				}
			}
			if best >= 0 {
				fill = fmt.Sprintf("var(--o%d)", (best*2)%10)
			}
		case ColorVertex:
			fill = "var(--mute)"
		}
		sb.WriteString(`<polygon fill="` + fill + `" points="`)
		for _, v := range tl.V {
			x, y := tx(t.Verts[v].X, t.Verts[v].Y)
			fmt.Fprintf(&sb, "%.3f,%.3f ", x, y)
		}
		sb.WriteString(`"/>`)
	}
	sb.WriteString("</g>")
	if mode == ColorVertex {
		inc := t.incidence()
		inter := t.interiorFlags()
		cls := map[string]int{}
		var names []string
		for v := range t.Verts {
			if inter[v] {
				s := t.StarSignature(v, inc[v])
				if _, ok := cls[s]; !ok {
					cls[s] = 0
					names = append(names, s)
				}
			}
		}
		sort.Strings(names)
		for i, s := range names {
			cls[s] = i
		}
		for v := range t.Verts {
			if inter[v] {
				x, y := tx(t.Verts[v].X, t.Verts[v].Y)
				fmt.Fprintf(&sb, `<circle cx="%.3f" cy="%.3f" r="0.11" fill="var(--o%d)" stroke="var(--edge)" stroke-width="0.02"/>`, x, y, (cls[t.StarSignature(v, inc[v])]*3)%10)
			}
		}
	}
	// legend
	if mode == ColorKind {
		lx, ly := 0.3, 0.5
		var ks []int
		for k := range ki {
			ks = append(ks, k)
		}
		sort.Slice(ks, func(i, j int) bool { return ki[ks[i]] < ki[ks[j]] })
		for i, k := range ks {
			fmt.Fprintf(&sb, `<rect x="%.2f" y="%.2f" width="0.4" height="0.4" fill="%s" stroke="var(--edge)" stroke-width="0.03"/><text x="%.2f" y="%.2f" font-family="system-ui,sans-serif" font-size="0.42" fill="var(--ink)">%s</text>`,
				lx, ly+float64(i)*0.6-0.4, kindPalette[ki[k]%len(kindPalette)], lx+0.55, ly+float64(i)*0.6, xmlEsc(KindName(k)))
		}
	}
	sb.WriteString("</svg>")
	return sb.String(), nil
}

func xmlEsc(s string) string {
	return strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", `"`, "&quot;").Replace(s)
}
