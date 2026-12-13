package board

import (
	"bufio"
	"fmt"
	"io"
	"math"
	"sort"
	"strconv"
	"strings"

	"viaduct/geom"
)

// ParseError lists every problem found, each with its line number.
type ParseError struct{ Errs []string }

type lineErr struct {
	line int
	msg  string
}

func (e *ParseError) Error() string {
	if len(e.Errs) == 1 {
		return e.Errs[0]
	}
	return fmt.Sprintf("%d errors:\n  %s", len(e.Errs), strings.Join(e.Errs, "\n  "))
}

type parser struct {
	b        *Board
	errs     []lineErr
	badRefs  map[string]bool // parts that failed to parse (suppress cascades)
	line     int
	seenBrd  bool
	partRefs map[string]bool
	netPads  map[*Pad]string
	pending  []pendingNet
	late     []lateRef
}

type pendingNet struct {
	name string
	pins []string
	line int
}

func (p *parser) errf(format string, a ...any) {
	if len(p.errs) < 50 {
		p.errs = append(p.errs, lineErr{p.line, fmt.Sprintf("line %d: %s", p.line, fmt.Sprintf(format, a...))})
	}
}

func (p *parser) num(s, what string) (float64, bool) {
	v, err := strconv.ParseFloat(s, 64)
	if err != nil || math.IsNaN(v) || math.IsInf(v, 0) {
		p.errf("%s: %q is not a number", what, s)
		return 0, false
	}
	return v, true
}

func (p *parser) pos(s, what string) (float64, bool) {
	v, ok := p.num(s, what)
	if ok && v <= 0 {
		p.errf("%s must be positive, got %g", what, v)
		return 0, false
	}
	return v, ok
}

// Parse reads a board from the .vd language.
func Parse(r io.Reader) (*Board, error) {
	b := &Board{Layers: 2, Rules: DefaultRules(), Footprints: map[string]*Footprint{}}
	p := &parser{b: b, partRefs: map[string]bool{}, netPads: map[*Pad]string{}, badRefs: map[string]bool{}}
	sc := bufio.NewScanner(r)
	sc.Buffer(make([]byte, 1<<20), 1<<24)
	var curFP *Footprint
	fpLine := 0
	for sc.Scan() {
		p.line++
		text := sc.Text()
		if i := strings.IndexByte(text, '#'); i >= 0 {
			text = text[:i]
		}
		f := strings.Fields(text)
		if len(f) == 0 {
			continue
		}
		kw := strings.ToLower(f[0])
		if curFP != nil {
			switch kw {
			case "pad":
				p.padDef(curFP, f)
			case "end":
				if len(curFP.Pads) == 0 {
					p.errf("footprint %s has no pads", curFP.Name)
				}
				b.Footprints[curFP.Name] = curFP
				curFP = nil
			default:
				p.errf("inside footprint %s: expected 'pad' or 'end', got %q", curFP.Name, f[0])
			}
			continue
		}
		switch kw {
		case "board":
			if len(f) != 3 {
				p.errf("usage: board <width> <height>")
				continue
			}
			w, ok1 := p.pos(f[1], "board width")
			h, ok2 := p.pos(f[2], "board height")
			if p.seenBrd {
				p.errf("board size given twice")
			}
			if ok1 && ok2 {
				if w > 1000 || h > 1000 {
					p.errf("board %gx%g mm is larger than the 1000 mm limit", w, h)
				}
				b.W, b.H = w, h
				p.seenBrd = true
			}
		case "layers":
			if len(f) != 2 {
				p.errf("usage: layers <1..8>")
				continue
			}
			n, err := strconv.Atoi(f[1])
			if err != nil || n < 1 || n > 8 {
				p.errf("layers must be an integer 1..8, got %q", f[1])
				continue
			}
			b.Layers = n
		case "rules":
			p.rules(f[1:])
		case "footprint":
			if len(f) != 2 {
				p.errf("usage: footprint <NAME>  (then pad lines, then end)")
				continue
			}
			name := strings.ToUpper(f[1])
			if _, dup := b.Footprints[name]; dup {
				p.errf("footprint %s defined twice", name)
			}
			curFP = &Footprint{Name: name, Custom: true}
			fpLine = p.line
		case "part":
			p.part(f)
		case "net":
			if len(f) < 2 {
				p.errf("usage: net <NAME> <REF.PIN> ...")
				continue
			}
			p.pending = append(p.pending, pendingNet{name: f[1], pins: f[2:], line: p.line})
		case "track":
			p.track(f)
		case "via":
			p.via(f)
		default:
			p.errf("unknown keyword %q (expected board, layers, rules, footprint, part, net, track, via)", f[0])
		}
	}
	if err := sc.Err(); err != nil {
		return nil, err
	}
	if curFP != nil {
		p.line = fpLine
		p.errf("footprint %s is missing its 'end'", curFP.Name)
	}
	if !p.seenBrd {
		p.errs = append(p.errs, lineErr{0, "missing 'board <width> <height>' line"})
	}
	p.nets()
	p.semantic()
	if len(p.errs) > 0 {
		sort.SliceStable(p.errs, func(i, j int) bool { return p.errs[i].line < p.errs[j].line })
		pe := &ParseError{}
		for _, e := range p.errs {
			pe.Errs = append(pe.Errs, e.msg)
		}
		return nil, pe
	}
	return b, nil
}

func (p *parser) rules(f []string) {
	if len(f)%2 != 0 || len(f) == 0 {
		p.errf("usage: rules track <w> clearance <c> via <d> drill <d> edge <e> ring <r> grid <g>")
		return
	}
	r := &p.b.Rules
	for i := 0; i < len(f); i += 2 {
		key := strings.ToLower(f[i])
		var dst *float64
		switch key {
		case "track":
			dst = &r.Track
		case "clearance":
			dst = &r.Clearance
		case "via":
			dst = &r.Via
		case "drill":
			dst = &r.Drill
		case "edge":
			dst = &r.Edge
		case "ring":
			dst = &r.Ring
		case "grid":
			dst = &r.Grid
		default:
			p.errf("unknown rule %q", f[i])
			continue
		}
		v, ok := p.num(f[i+1], "rule "+key)
		if !ok {
			continue
		}
		if v < 0 || (v == 0 && key != "edge" && key != "grid" && key != "ring") {
			p.errf("rule %s must be positive, got %g", key, v)
			continue
		}
		if v > 20 {
			p.errf("rule %s = %g mm is implausibly large", key, v)
			continue
		}
		*dst = v
	}
}

func (p *parser) padDef(fp *Footprint, f []string) {
	// pad NAME smd|th rect|circle|oval X Y W H [drill D]
	if len(f) != 8 && len(f) != 10 {
		p.errf("usage: pad <name> smd|th rect|circle|oval <x> <y> <w> <h> [drill <d>]")
		return
	}
	d := PadDef{Name: f[1]}
	for _, q := range fp.Pads {
		if q.Name == d.Name {
			p.errf("footprint %s: pad %s defined twice", fp.Name, d.Name)
		}
	}
	kind := strings.ToLower(f[2])
	if kind != "smd" && kind != "th" {
		p.errf("pad type must be smd or th, got %q", f[2])
		return
	}
	switch strings.ToLower(f[3]) {
	case "rect":
		d.Shape = ShapeRect
	case "circle":
		d.Shape = ShapeCircle
	case "oval":
		d.Shape = ShapeOval
	default:
		p.errf("pad shape must be rect, circle or oval, got %q", f[3])
		return
	}
	var ok [4]bool
	d.X, ok[0] = p.num(f[4], "pad x")
	d.Y, ok[1] = p.num(f[5], "pad y")
	d.W, ok[2] = p.pos(f[6], "pad width")
	d.H, ok[3] = p.pos(f[7], "pad height")
	if !(ok[0] && ok[1] && ok[2] && ok[3]) {
		return
	}
	if d.Shape == ShapeCircle && d.W != d.H {
		p.errf("circle pad must have equal width and height (got %g x %g); use oval", d.W, d.H)
		return
	}
	if len(f) == 10 {
		if strings.ToLower(f[8]) != "drill" {
			p.errf("expected 'drill <d>', got %q", f[8])
			return
		}
		v, good := p.pos(f[9], "pad drill")
		if !good {
			return
		}
		d.Drill = v
	}
	if kind == "th" && d.Drill == 0 {
		p.errf("through-hole pad %s needs 'drill <d>'", d.Name)
		return
	}
	if kind == "smd" && d.Drill != 0 {
		p.errf("smd pad %s cannot have a drill", d.Name)
		return
	}
	if d.Drill >= math.Min(d.W, d.H) {
		p.errf("pad %s drill %g leaves no copper ring on a %gx%g pad", d.Name, d.Drill, d.W, d.H)
		return
	}
	fp.Pads = append(fp.Pads, d)
}

func (p *parser) footprint(name string) *Footprint {
	up := strings.ToUpper(name)
	if fp, ok := p.b.Footprints[up]; ok {
		return fp
	}
	fp, err := Generate(up)
	if err != nil {
		p.errf("%v", err)
		return nil
	}
	p.b.Footprints[up] = fp
	return fp
}

func (p *parser) part(f []string) {
	// part REF FOOTPRINT at X Y [rot R] [fixed]
	if len(f) < 6 || strings.ToLower(f[3]) != "at" {
		p.errf("usage: part <REF> <FOOTPRINT> at <x> <y> [rot 0|90|180|270] [fixed]")
		return
	}
	ref := f[1]
	if strings.Contains(ref, ".") {
		p.errf("part reference %q may not contain '.'", ref)
		return
	}
	if p.partRefs[ref] {
		p.errf("part %s defined twice", ref)
		return
	}
	fp := p.footprint(f[2])
	x, ok1 := p.num(f[4], "part x")
	y, ok2 := p.num(f[5], "part y")
	if fp == nil || !ok1 || !ok2 {
		p.badRefs[ref] = true
		return
	}
	pt := &Part{Ref: ref, FP: fp, X: x, Y: y, Line: p.line}
	for i := 6; i < len(f); i++ {
		switch strings.ToLower(f[i]) {
		case "rot":
			if i+1 >= len(f) {
				p.errf("rot needs an angle")
				p.badRefs[ref] = true
				return
			}
			r, err := strconv.Atoi(f[i+1])
			if err != nil || r%90 != 0 {
				p.errf("rotation must be a multiple of 90, got %q", f[i+1])
				p.badRefs[ref] = true
				return
			}
			pt.Rot = ((r % 360) + 360) % 360
			i++
		case "fixed":
			pt.Fixed = true
		default:
			p.errf("unexpected %q in part line", f[i])
			p.badRefs[ref] = true
			return
		}
	}
	p.partRefs[ref] = true
	for range fp.Pads {
		pad := &Pad{Part: pt, Net: -1, Index: len(p.b.Pads)}
		pt.Pads = append(pt.Pads, pad)
		p.b.Pads = append(p.b.Pads, pad)
	}
	for i := range fp.Pads {
		pt.Pads[i].Def = fp.Pads[i]
	}
	pt.Place()
	p.b.Parts = append(p.b.Parts, pt)
}

func (p *parser) nets() {
	seen := map[string]bool{}
	for _, pn := range p.pending {
		p.line = pn.line
		if seen[pn.name] {
			p.errf("net %s defined twice (list all its pins on one line)", pn.name)
			continue
		}
		seen[pn.name] = true
		n := &Net{Name: pn.name, Line: pn.line}
		idx := len(p.b.Nets)
		for _, s := range pn.pins {
			dot := strings.IndexByte(s, '.') // refs cannot contain '.', pin names may
			if dot <= 0 || dot == len(s)-1 {
				p.errf("net %s: %q is not REF.PIN", pn.name, s)
				continue
			}
			if p.badRefs[s[:dot]] {
				continue // the part line already reported an error
			}
			pad, err := p.b.PadByName(s[:dot], s[dot+1:])
			if err != nil {
				p.errf("net %s: %v", pn.name, err)
				continue
			}
			if other, dup := p.netPads[pad]; dup {
				if other == pn.name {
					p.errf("net %s lists %s twice", pn.name, s)
				} else {
					p.errf("pin %s is in both net %s and net %s", s, other, pn.name)
				}
				continue
			}
			p.netPads[pad] = pn.name
			pad.Net = idx
			n.Pads = append(n.Pads, pad)
		}
		p.b.Nets = append(p.b.Nets, n)
	}
}

func (p *parser) track(f []string) {
	// track LAYER x1 y1 x2 y2 WIDTH NET
	if len(f) != 8 {
		p.errf("usage: track <layer> <x1> <y1> <x2> <y2> <width> <net>")
		return
	}
	l, err := strconv.Atoi(f[1])
	if err != nil || l < 0 {
		p.errf("track layer must be a non-negative integer, got %q", f[1])
		return
	}
	var v [5]float64
	for i := 0; i < 5; i++ {
		var ok bool
		if v[i], ok = p.num(f[2+i], "track coordinate"); !ok {
			return
		}
	}
	if v[4] <= 0 {
		p.errf("track width must be positive")
		return
	}
	p.b.Tracks = append(p.b.Tracks, Track{Layer: l, A: geom.Pt{X: v[0], Y: v[1]}, B: geom.Pt{X: v[2], Y: v[3]}, Width: v[4], Net: p.lateNet(f[7])})
}

func (p *parser) via(f []string) {
	// via x y DIA DRILL NET
	if len(f) != 6 {
		p.errf("usage: via <x> <y> <diameter> <drill> <net>")
		return
	}
	var v [4]float64
	for i := 0; i < 4; i++ {
		var ok bool
		if v[i], ok = p.num(f[1+i], "via value"); !ok {
			return
		}
	}
	if v[2] <= 0 || v[3] <= 0 || v[3] >= v[2] {
		p.errf("via needs 0 < drill < diameter")
		return
	}
	p.b.Vias = append(p.b.Vias, Via{Pos: geom.Pt{X: v[0], Y: v[1]}, Dia: v[2], Drill: v[3], Net: p.lateNet(f[5])})
}

// Track/via net names are resolved after all nets are known; until then we
// store a negative placeholder index into the parser's name table.
type lateRef struct {
	name string
	line int
}

func (p *parser) lateNet(name string) int {
	p.late = append(p.late, lateRef{name, p.line})
	return -1000 - (len(p.late) - 1)
}

func (p *parser) semantic() {
	b := p.b
	refs := p.late
	resolve := func(n *int) {
		if *n <= -1000 {
			r := refs[-1000-*n]
			idx := b.NetIndex(r.name)
			if idx < 0 {
				p.line = r.line
				p.errf("routed copper refers to unknown net %q", r.name)
			}
			*n = idx
		}
	}
	for i := range b.Tracks {
		resolve(&b.Tracks[i].Net)
		if b.Tracks[i].Layer >= b.Layers {
			p.errs = append(p.errs, lineErr{0, fmt.Sprintf("track at (%g,%g) is on layer %d but the board has %d layers", b.Tracks[i].A.X, b.Tracks[i].A.Y, b.Tracks[i].Layer, b.Layers)})
		}
	}
	for i := range b.Vias {
		resolve(&b.Vias[i].Net)
	}
	r := b.Rules
	if r.Drill >= r.Via {
		p.errs = append(p.errs, lineErr{0, fmt.Sprintf("rules: via drill %g must be smaller than via diameter %g", r.Drill, r.Via)})
	}
	if r.Grid > 0 && r.Grid < r.Track/2 {
		p.errs = append(p.errs, lineErr{0, fmt.Sprintf("rules: grid %g is finer than half the track width; use at least %g", r.Grid, r.Track/2)})
	}
	if !p.seenBrd {
		return
	}
	for _, pt := range b.Parts {
		mn, mx := pt.Courtyard(0)
		if mn.X < 0 || mn.Y < 0 || mx.X > b.W || mx.Y > b.H {
			p.line = pt.Line
			p.errf("part %s pads extend outside the %gx%g board (pads span %.2f,%.2f .. %.2f,%.2f)", pt.Ref, b.W, b.H, mn.X, mn.Y, mx.X, mx.Y)
		}
	}
	// Overlapping copper between different parts is a placement error.
	type hit struct{ a, b string }
	reported := map[hit]bool{}
	for i, pa := range b.Pads {
		for _, pb := range b.Pads[i+1:] {
			if pa.Part == pb.Part { // every pad has copper on the top layer
				continue
			}
			if geom.Dist(pa.Copper(), pb.Copper()) <= 1e-9 && (pa.Net < 0 || pa.Net != pb.Net) {
				h := hit{pa.Part.Ref, pb.Part.Ref}
				if !reported[h] {
					reported[h] = true
					p.line = pb.Part.Line
					p.errf("part %s overlaps part %s (pads %s and %s touch)", pb.Part.Ref, pa.Part.Ref, pa.Name(), pb.Name())
				}
			}
		}
	}
}

// Write serialises the board (including routed copper) in the .vd language.
func Write(w io.Writer, b *Board) error {
	bw := bufio.NewWriter(w)
	fmt.Fprintf(bw, "# Viaduct board\nboard %s %s\nlayers %d\n", ff(b.W), ff(b.H), b.Layers)
	r := b.Rules
	fmt.Fprintf(bw, "rules track %s clearance %s via %s drill %s edge %s ring %s", ff(r.Track), ff(r.Clearance), ff(r.Via), ff(r.Drill), ff(r.Edge), ff(r.Ring))
	if r.Grid > 0 {
		fmt.Fprintf(bw, " grid %s", ff(r.Grid))
	}
	fmt.Fprintln(bw)
	used := map[string]bool{}
	for _, pt := range b.Parts {
		used[pt.FP.Name] = true
	}
	names := b.SortedFootprintNames()
	for _, name := range names {
		if !used[name] {
			continue
		}
		fp := b.Footprints[name]
		if !fp.Custom {
			continue // library footprint, regenerated on read
		}
		fmt.Fprintf(bw, "footprint %s\n", fp.Name)
		for _, d := range fp.Pads {
			kind := "smd"
			if d.Drill > 0 {
				kind = "th"
			}
			fmt.Fprintf(bw, "  pad %s %s %s %s %s %s %s", d.Name, kind, d.Shape, ff(d.X), ff(d.Y), ff(d.W), ff(d.H))
			if d.Drill > 0 {
				fmt.Fprintf(bw, " drill %s", ff(d.Drill))
			}
			fmt.Fprintln(bw)
		}
		fmt.Fprintln(bw, "end")
	}
	for _, pt := range b.Parts {
		fmt.Fprintf(bw, "part %s %s at %s %s", pt.Ref, pt.FP.Name, ff(pt.X), ff(pt.Y))
		if pt.Rot != 0 {
			fmt.Fprintf(bw, " rot %d", pt.Rot)
		}
		if pt.Fixed {
			fmt.Fprint(bw, " fixed")
		}
		fmt.Fprintln(bw)
	}
	for _, n := range b.Nets {
		fmt.Fprintf(bw, "net %s", n.Name)
		for _, p := range n.Pads {
			fmt.Fprintf(bw, " %s", p.Name())
		}
		fmt.Fprintln(bw)
	}
	tracks := append([]Track(nil), b.Tracks...)
	sort.SliceStable(tracks, func(i, j int) bool { return tracks[i].Net < tracks[j].Net })
	for _, t := range tracks {
		fmt.Fprintf(bw, "track %d %s %s %s %s %s %s\n", t.Layer, ff(t.A.X), ff(t.A.Y), ff(t.B.X), ff(t.B.Y), ff(t.Width), netName(b, t.Net))
	}
	for _, v := range b.Vias {
		fmt.Fprintf(bw, "via %s %s %s %s %s\n", ff(v.Pos.X), ff(v.Pos.Y), ff(v.Dia), ff(v.Drill), netName(b, v.Net))
	}
	return bw.Flush()
}

func netName(b *Board, i int) string {
	if i >= 0 && i < len(b.Nets) {
		return b.Nets[i].Name
	}
	return "?"
}

func ff(v float64) string {
	s := strconv.FormatFloat(math.Round(v*1e6)/1e6, 'f', -1, 64)
	if s == "-0" {
		return "0"
	}
	return s
}
