package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"sort"
	"strings"
)

type viewTile struct {
	P [8]float64 `json:"p"`
	K int        `json:"k"` // kind index
	O int        `json:"o"` // orientation 0..9
	R int        `json:"r"` // highlighted ribbon class or -1
}
type viewVert struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
	C int     `json:"c"`
}
type viewData struct {
	Name   string     `json:"name"`
	Tiles  []viewTile `json:"tiles"`
	Verts  []viewVert `json:"verts"`
	Kinds  []string   `json:"kinds"`
	Stars  []string   `json:"stars"`
	Stats  []string   `json:"stats"`
	Bounds [4]float64 `json:"bounds"`
}

// BuildViewData precomputes everything the browser viewer needs (kinds, orientation, ribbons, star classes).
func BuildViewData(t *Tiling, rep *Report) viewData {
	vd := viewData{Name: t.Name}
	ki := kindIndex(t)
	vd.Kinds = make([]string, len(ki))
	for k, i := range ki {
		vd.Kinds[i] = KindName(k)
	}
	ri := Ribbons(t)
	hl := ribbonHighlights(t, ri)
	for ti, tl := range t.Tiles {
		var vt viewTile
		for i, v := range tl.V {
			vt.P[2*i], vt.P[2*i+1] = t.Verts[v].X, t.Verts[v].Y
		}
		vt.K, vt.O, vt.R = ki[tl.Kind], orientClass(t, tl, 10), -1
		for _, r := range ri.TileRibbons[ti] {
			if c, ok := hl[r]; ok {
				vt.R = c
			}
		}
		vd.Tiles = append(vd.Tiles, vt)
	}
	inc := t.incidence()
	inter := t.interiorFlags()
	cs := Census(t)
	for s := range cs {
		vd.Stars = append(vd.Stars, s)
	}
	sort.Slice(vd.Stars, func(i, j int) bool { return cs[vd.Stars[i]] > cs[vd.Stars[j]] })
	idx := map[string]int{}
	for i, s := range vd.Stars {
		idx[s] = i
	}
	for v := range t.Verts {
		if inter[v] {
			vd.Verts = append(vd.Verts, viewVert{t.Verts[v].X, t.Verts[v].Y, idx[t.StarSignature(v, inc[v])]})
		}
	}
	x0, y0, x1, y1 := t.Bounds()
	vd.Bounds = [4]float64{x0, y0, x1, y1}
	vd.Stats = []string{
		fmt.Sprintf("%d tiles · %d vertices", rep.Tiles, rep.Vertices),
		fmt.Sprintf("%d ribbons in %d directions", ri.Count, ri.Directions),
		fmt.Sprintf("%d vertex-star types", len(vd.Stars)),
	}
	return vd
}

func cmdHTML(args []string) error {
	fs := flag.NewFlagSet("html", flag.ContinueOnError)
	var c common
	addCommon(fs, &c)
	out := fs.String("o", "aperiodic.html", "output HTML path")
	if err := fs.Parse(args); err != nil {
		return err
	}
	t, err := c.build()
	if err != nil {
		return err
	}
	rep := Validate(t, c.seed)
	if !rep.OK() {
		return fmt.Errorf("refusing to publish an invalid tiling: %s", rep.Problems[0])
	}
	b, err := json.Marshal(BuildViewData(t, rep))
	if err != nil {
		return err
	}
	page := strings.Replace(viewerHTML, "/*DATA*/null", string(b), 1)
	if err := os.WriteFile(*out, []byte(page), 0o644); err != nil {
		return err
	}
	fmt.Printf("wrote %s (%d KiB, %d tiles)\n", *out, len(page)/1024, len(t.Tiles))
	return nil
}
