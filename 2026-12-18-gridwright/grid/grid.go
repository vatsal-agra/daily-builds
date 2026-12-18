// Package grid models a crossword grid: parsing, numbering, slot extraction
// and the American-style construction rules.
package grid

import (
	"fmt"
	"strings"
)

// Cell values.
const (
	Block = '#'
	Empty = '.'
)

// MaxSize bounds grid dimensions.
const MaxSize = 25

// Grid is a W x H crossword grid. Cells holds Block, Empty, or 'A'..'Z'.
type Grid struct {
	W, H  int
	Cells []byte
}

// New returns an empty (all white) grid.
func New(w, h int) (*Grid, error) {
	if w < 2 || h < 2 || w > MaxSize || h > MaxSize {
		return nil, fmt.Errorf("grid size %dx%d out of range (2..%d)", w, h, MaxSize)
	}
	g := &Grid{W: w, H: h, Cells: make([]byte, w*h)}
	for i := range g.Cells {
		g.Cells[i] = Empty
	}
	return g, nil
}

// Parse reads a text grid: one row per line; '#' or '*' is a block, '.', '_',
// '?' or '-' is an empty white cell, letters are filled cells (any case).
// Blank lines and lines starting with ';' are ignored. Trailing whitespace is ignored.
func Parse(text string) (*Grid, error) {
	var rows []string
	for i, line := range strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n") {
		line = strings.TrimRight(line, " \t")
		if strings.TrimSpace(line) == "" || strings.HasPrefix(strings.TrimSpace(line), ";") {
			continue
		}
		line = strings.TrimLeft(line, " \t")
		if len(rows) > 0 && len(line) != len(rows[0]) {
			return nil, fmt.Errorf("line %d: row has %d cells, expected %d", i+1, len(line), len(rows[0]))
		}
		for j := 0; j < len(line); j++ {
			if _, ok := cellByte(line[j]); !ok {
				return nil, fmt.Errorf("line %d col %d: unexpected character %q (use # for blocks, . for blanks, letters)", i+1, j+1, line[j])
			}
		}
		rows = append(rows, line)
	}
	if len(rows) == 0 {
		return nil, fmt.Errorf("grid is empty")
	}
	g, err := New(len(rows[0]), len(rows))
	if err != nil {
		return nil, err
	}
	for r, row := range rows {
		for c := 0; c < len(row); c++ {
			b, _ := cellByte(row[c])
			g.Cells[r*g.W+c] = b
		}
	}
	return g, nil
}

func cellByte(c byte) (byte, bool) {
	switch {
	case c == '#' || c == '*':
		return Block, true
	case c == '.' || c == '_' || c == '?' || c == '-':
		return Empty, true
	case c >= 'A' && c <= 'Z':
		return c, true
	case c >= 'a' && c <= 'z':
		return c - 32, true
	}
	return 0, false
}

// String renders the grid in Parse format.
func (g *Grid) String() string {
	var b strings.Builder
	for r := 0; r < g.H; r++ {
		b.Write(g.Cells[r*g.W : (r+1)*g.W])
		b.WriteByte('\n')
	}
	return b.String()
}

// Clone deep-copies the grid.
func (g *Grid) Clone() *Grid {
	c := &Grid{W: g.W, H: g.H, Cells: make([]byte, len(g.Cells))}
	copy(c.Cells, g.Cells)
	return c
}

func (g *Grid) IsBlock(i int) bool  { return g.Cells[i] == Block }
func (g *Grid) IsLetter(i int) bool { return g.Cells[i] >= 'A' && g.Cells[i] <= 'Z' }

// Mirror returns the index of the cell 180-degrees opposite i.
func (g *Grid) Mirror(i int) int { return len(g.Cells) - 1 - i }

// Dir is a slot direction.
type Dir int

const (
	Across Dir = iota
	Down
)

func (d Dir) String() string {
	if d == Across {
		return "Across"
	}
	return "Down"
}

// Slot is an entry: a maximal run of >= 2 white cells.
type Slot struct {
	ID    int   `json:"id"`
	Num   int   `json:"num"`
	Dir   Dir   `json:"dir"`
	Row   int   `json:"row"`
	Col   int   `json:"col"`
	Len   int   `json:"len"`
	Cells []int `json:"cells"`
}

// Name returns e.g. "17-Across".
func (s Slot) Name() string { return fmt.Sprintf("%d-%s", s.Num, s.Dir) }

// Pattern returns the slot's current content with '?' for empty cells.
func (g *Grid) Pattern(s Slot) string {
	b := make([]byte, s.Len)
	for k, i := range s.Cells {
		if g.IsLetter(i) {
			b[k] = g.Cells[i]
		} else {
			b[k] = '?'
		}
	}
	return string(b)
}

// Complete reports whether every cell of s holds a letter.
func (g *Grid) Complete(s Slot) bool {
	for _, i := range s.Cells {
		if !g.IsLetter(i) {
			return false
		}
	}
	return true
}

// Layout holds the numbering and slot structure of a grid.
type Layout struct {
	Numbers []int  // per cell, 0 if unnumbered
	Slots   []Slot // across slots in reading order, then down slots
	// CellSlots[i] = {across slot id, down slot id}, -1 if none.
	CellSlots [][2]int
}

// Layout computes numbering and slots. Runs of a single white cell are not
// slots (they show up as unchecked cells in Check).
func (g *Grid) Layout() *Layout {
	L := &Layout{Numbers: make([]int, len(g.Cells)), CellSlots: make([][2]int, len(g.Cells))}
	for i := range L.CellSlots {
		L.CellSlots[i] = [2]int{-1, -1}
	}
	white := func(r, c int) bool {
		return r >= 0 && c >= 0 && r < g.H && c < g.W && !g.IsBlock(r*g.W+c)
	}
	num := 0
	var across, down []Slot
	for r := 0; r < g.H; r++ {
		for c := 0; c < g.W; c++ {
			if !white(r, c) {
				continue
			}
			startA := !white(r, c-1) && white(r, c+1)
			startD := !white(r-1, c) && white(r+1, c)
			if !startA && !startD {
				continue
			}
			num++
			L.Numbers[r*g.W+c] = num
			if startA {
				s := Slot{Num: num, Dir: Across, Row: r, Col: c}
				for cc := c; white(r, cc); cc++ {
					s.Cells = append(s.Cells, r*g.W+cc)
				}
				s.Len = len(s.Cells)
				across = append(across, s)
			}
			if startD {
				s := Slot{Num: num, Dir: Down, Row: r, Col: c}
				for rr := r; white(rr, c); rr++ {
					s.Cells = append(s.Cells, rr*g.W+c)
				}
				s.Len = len(s.Cells)
				down = append(down, s)
			}
		}
	}
	L.Slots = append(across, down...)
	for id := range L.Slots {
		L.Slots[id].ID = id
		for _, i := range L.Slots[id].Cells {
			L.CellSlots[i][L.Slots[id].Dir] = id
		}
	}
	return L
}
