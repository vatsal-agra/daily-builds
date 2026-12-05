package main

import (
	"fmt"
	"math"
	"strconv"
	"strings"
)

// Vertex has an exact integer key K (meaning depends on Tiling.Ring) and float coordinates for geometry.
type Vertex struct {
	K    []int
	X, Y float64
}

// Tile is a rhomb with vertices in counter-clockwise order. Kind is the acute angle in tenths of a
// degree (720 = thick Penrose rhomb, 360 = thin, 450 = Ammann–Beenker rhomb, 900 = square).
type Tile struct {
	V    [4]int
	Kind int
}

// Tiling is a set of rhombs with exactly-deduplicated vertices.
type Tiling struct {
	Name  string
	Ring  string // "Z5" (4 coords in Z[ζ5]) or "lattice" (raw n-vector)
	N     int    // grid symmetry (5 for Penrose); informational
	Verts []Vertex
	Tiles []Tile
	index map[string]int
}

func NewTiling(name, ring string, n int) *Tiling {
	return &Tiling{Name: name, Ring: ring, N: n, index: map[string]int{}}
}

func keyOf(k []int) string {
	var sb strings.Builder
	for i, v := range k {
		if i > 0 {
			sb.WriteByte(',')
		}
		sb.WriteString(strconv.Itoa(v))
	}
	return sb.String()
}

// Vertex returns the id of the vertex with exact key k, creating it (at x,y) if needed.
func (t *Tiling) Vertex(k []int, x, y float64) int {
	s := keyOf(k)
	if id, ok := t.index[s]; ok {
		return id
	}
	id := len(t.Verts)
	t.Verts = append(t.Verts, Vertex{K: append([]int(nil), k...), X: x, Y: y})
	t.index[s] = id
	return id
}

func cross(ax, ay, bx, by float64) float64 { return ax*by - ay*bx }

// AddTile appends a rhomb (4 vertex ids in cyclic order, either orientation) normalised to CCW.
func (t *Tiling) AddTile(v [4]int) error {
	p := func(i int) (float64, float64) { return t.Verts[v[i]].X, t.Verts[v[i]].Y }
	x0, y0 := p(0)
	x1, y1 := p(1)
	x3, y3 := p(3)
	c := cross(x1-x0, y1-y0, x3-x0, y3-y0)
	if math.Abs(c) < 1e-9 {
		return fmt.Errorf("degenerate tile")
	}
	if c < 0 { // clockwise: reverse
		v[1], v[3] = v[3], v[1]
	}
	tl := Tile{V: v}
	tl.Kind = int(math.Round(10 * t.acute(tl)))
	t.Tiles = append(t.Tiles, tl)
	return nil
}

// angleAt returns the interior angle (degrees) of tile tl at corner position i.
func (t *Tiling) angleAt(tl Tile, i int) float64 {
	a, b, c := t.Verts[tl.V[i]], t.Verts[tl.V[(i+1)%4]], t.Verts[tl.V[(i+3)%4]]
	ux, uy := b.X-a.X, b.Y-a.Y
	wx, wy := c.X-a.X, c.Y-a.Y
	return math.Atan2(math.Abs(cross(ux, uy, wx, wy)), ux*wx+uy*wy) * 180 / math.Pi
}

func (t *Tiling) acute(tl Tile) float64 {
	a := t.angleAt(tl, 0)
	if a > 90 {
		return 180 - a
	}
	return a
}

// Centroid of a tile.
func (t *Tiling) Centroid(tl Tile) (float64, float64) {
	var x, y float64
	for _, v := range tl.V {
		x += t.Verts[v].X
		y += t.Verts[v].Y
	}
	return x / 4, y / 4
}

// KindName is a human label for a rhomb kind.
func KindName(kind int) string {
	switch kind {
	case 720:
		return "thick 72°"
	case 360:
		return "thin 36°"
	case 900:
		return "square"
	case 450:
		return "rhomb 45°"
	}
	return fmt.Sprintf("rhomb %.1f°", float64(kind)/10)
}

// Bounds returns the bounding box of all vertices used by tiles.
func (t *Tiling) Bounds() (x0, y0, x1, y1 float64) {
	x0, y0, x1, y1 = math.Inf(1), math.Inf(1), math.Inf(-1), math.Inf(-1)
	for _, tl := range t.Tiles {
		for _, v := range tl.V {
			p := t.Verts[v]
			x0, y0 = math.Min(x0, p.X), math.Min(y0, p.Y)
			x1, y1 = math.Max(x1, p.X), math.Max(y1, p.Y)
		}
	}
	return
}
