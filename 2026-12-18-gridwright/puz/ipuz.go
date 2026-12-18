package puz

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"gridwright/grid"
)

type ipuzDoc struct {
	Version    string              `json:"version"`
	Kind       []string            `json:"kind"`
	Title      string              `json:"title,omitempty"`
	Author     string              `json:"author,omitempty"`
	Copyright  string              `json:"copyright,omitempty"`
	Notes      string              `json:"notes,omitempty"`
	Dimensions map[string]int      `json:"dimensions"`
	Puzzle     [][]any             `json:"puzzle"`
	Solution   [][]any             `json:"solution"`
	Clues      map[string][][2]any `json:"clues"`
}

// MarshalIpuz encodes the puzzle as ipuz v2 JSON.
func (p *Puzzle) MarshalIpuz() ([]byte, error) {
	if err := p.Validate(); err != nil {
		return nil, err
	}
	g := p.Grid
	L := g.Layout()
	d := ipuzDoc{
		Version: "http://ipuz.org/v2", Kind: []string{"http://ipuz.org/crossword#1"},
		Title: p.Title, Author: p.Author, Copyright: p.Copyright, Notes: p.Notes,
		Dimensions: map[string]int{"width": g.W, "height": g.H},
		Clues:      map[string][][2]any{"Across": {}, "Down": {}},
	}
	for r := 0; r < g.H; r++ {
		var prow, srow []any
		for c := 0; c < g.W; c++ {
			i := r*g.W + c
			if g.IsBlock(i) {
				prow = append(prow, "#")
				srow = append(srow, "#")
				continue
			}
			prow = append(prow, L.Numbers[i])
			srow = append(srow, string(g.Cells[i]))
		}
		d.Puzzle = append(d.Puzzle, prow)
		d.Solution = append(d.Solution, srow)
	}
	for _, s := range L.Slots {
		d.Clues[s.Dir.String()] = append(d.Clues[s.Dir.String()], [2]any{s.Num, p.clue(s.ID)})
	}
	return json.MarshalIndent(d, "", " ")
}

// UnmarshalIpuz decodes an ipuz crossword (solution grid + clues).
func UnmarshalIpuz(data []byte) (*Puzzle, error) {
	var raw struct {
		Kind       []string                     `json:"kind"`
		Title      string                       `json:"title"`
		Author     string                       `json:"author"`
		Copyright  string                       `json:"copyright"`
		Notes      string                       `json:"notes"`
		Dimensions struct{ Width, Height int }  `json:"dimensions"`
		Puzzle     [][]json.RawMessage          `json:"puzzle"`
		Solution   [][]json.RawMessage          `json:"solution"`
		Clues      map[string][]json.RawMessage `json:"clues"`
	}
	if err := json.Unmarshal(data, &raw); err != nil {
		return nil, fmt.Errorf("ipuz: %w", err)
	}
	isCrossword := false
	for _, k := range raw.Kind {
		isCrossword = isCrossword || strings.Contains(k, "ipuz.org/crossword")
	}
	if !isCrossword {
		return nil, errors.New("ipuz: not a crossword (kind is missing http://ipuz.org/crossword)")
	}
	w, h := raw.Dimensions.Width, raw.Dimensions.Height
	g, err := grid.New(w, h)
	if err != nil {
		return nil, fmt.Errorf("ipuz: %w", err)
	}
	if len(raw.Solution) != h {
		return nil, fmt.Errorf("ipuz: solution has %d rows, expected %d", len(raw.Solution), h)
	}
	for r, row := range raw.Solution {
		if len(row) != w {
			return nil, fmt.Errorf("ipuz: solution row %d has %d cells, expected %d", r+1, len(row), w)
		}
		for c, cell := range row {
			v := cellValue(cell)
			i := r*w + c
			switch {
			case v == "#" || v == "null":
				g.Cells[i] = grid.Block
			case len(v) == 1 && strings.ToUpper(v)[0] >= 'A' && strings.ToUpper(v)[0] <= 'Z':
				g.Cells[i] = strings.ToUpper(v)[0]
			case v == "" || v == "0":
				g.Cells[i] = grid.Empty
			default:
				return nil, fmt.Errorf("ipuz: unsupported solution cell %q at r%dc%d (rebus squares are not supported)", v, r+1, c+1)
			}
		}
	}
	// Blocks may be marked only in "puzzle".
	for r, row := range raw.Puzzle {
		for c, cell := range row {
			if r < h && c < w && cellValue(cell) == "#" {
				g.Cells[r*w+c] = grid.Block
			}
		}
	}
	p := &Puzzle{Grid: g, Title: raw.Title, Author: raw.Author, Copyright: raw.Copyright, Notes: raw.Notes}
	slots := g.Layout().Slots
	p.Clues = make([]string, len(slots))
	byKey := map[string]int{}
	for _, s := range slots {
		byKey[fmt.Sprintf("%d-%s", s.Num, s.Dir)] = s.ID
	}
	for dirName, list := range raw.Clues {
		dir := strings.SplitN(dirName, ":", 2)[0]
		for _, item := range list {
			num, text, ok := clueItem(item)
			if !ok {
				continue
			}
			if id, ok := byKey[fmt.Sprintf("%d-%s", num, dir)]; ok {
				p.Clues[id] = text
			}
		}
	}
	return p, nil
}

func cellValue(m json.RawMessage) string {
	var s string
	if json.Unmarshal(m, &s) == nil {
		return s
	}
	var n float64
	if json.Unmarshal(m, &n) == nil {
		return fmt.Sprint(n)
	}
	var o map[string]json.RawMessage
	if json.Unmarshal(m, &o) == nil {
		if v, ok := o["value"]; ok {
			return cellValue(v)
		}
		if v, ok := o["cell"]; ok {
			return cellValue(v)
		}
		return ""
	}
	return strings.TrimSpace(string(m))
}

// clueItem accepts [num, "clue"] or {"number": n, "clue": "..."}; the
// number may be an int or a numeric string.
func clueItem(m json.RawMessage) (int, string, bool) {
	var arr []json.RawMessage
	if json.Unmarshal(m, &arr) == nil && len(arr) >= 2 {
		var t string
		json.Unmarshal(arr[1], &t)
		n := intValue(arr[0])
		return n, t, n > 0
	}
	var o struct {
		Number json.RawMessage `json:"number"`
		Clue   string          `json:"clue"`
	}
	if json.Unmarshal(m, &o) == nil && o.Number != nil {
		n := intValue(o.Number)
		return n, o.Clue, n > 0
	}
	return 0, "", false
}

func intValue(m json.RawMessage) int {
	var n int
	if json.Unmarshal(m, &n) == nil {
		return n
	}
	var s string
	if json.Unmarshal(m, &s) == nil {
		if _, err := fmt.Sscan(s, &n); err == nil {
			return n
		}
	}
	return 0
}
