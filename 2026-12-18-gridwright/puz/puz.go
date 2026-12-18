// Package puz reads and writes crossword interchange formats: the binary
// Across Lite .puz format (with all of its checksums) and ipuz JSON.
package puz

import (
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
	"strings"

	"gridwright/grid"
)

// Puzzle is a complete crossword: a fully lettered grid plus clues indexed
// like grid.Layout().Slots (across slots first, then down).
type Puzzle struct {
	Grid      *grid.Grid
	Clues     []string
	Title     string
	Author    string
	Copyright string
	Notes     string
}

const magic = "ACROSS&DOWN\x00"

// cksum is the Across Lite rotating 16-bit checksum.
func cksum(data []byte, c uint16) uint16 {
	for _, b := range data {
		if c&1 != 0 {
			c = c>>1 | 0x8000
		} else {
			c >>= 1
		}
		c += uint16(b)
	}
	return c
}

// latin1 encodes s as ISO-8859-1, replacing characters outside it with '?'.
func latin1(s string) []byte {
	var b []byte
	for _, r := range s {
		switch {
		case r == 0:
			continue // a NUL would terminate the string early
		case r < 256:
			b = append(b, byte(r))
		case r == '‘' || r == '’':
			b = append(b, '\'')
		case r == '“' || r == '”':
			b = append(b, '"')
		case r == '–' || r == '—':
			b = append(b, '-')
		case r == '…':
			b = append(b, '.', '.', '.')
		default:
			b = append(b, '?')
		}
	}
	return b
}

func fromLatin1(b []byte) string {
	r := make([]rune, len(b))
	for i, c := range b {
		r[i] = rune(c)
	}
	return string(r)
}

// clueOrder returns slot ids in .puz clue order: by number, across before down.
func clueOrder(slots []grid.Slot) []int {
	var across, down []int
	for _, s := range slots {
		if s.Dir == grid.Across {
			across = append(across, s.ID)
		} else {
			down = append(down, s.ID)
		}
	}
	var out []int
	i, j := 0, 0
	for i < len(across) || j < len(down) {
		if j >= len(down) || (i < len(across) && slots[across[i]].Num <= slots[down[j]].Num) {
			out = append(out, across[i])
			i++
		} else {
			out = append(out, down[j])
			j++
		}
	}
	return out
}

// Validate checks the puzzle can be exported.
func (p *Puzzle) Validate() error {
	g := p.Grid
	if g == nil {
		return errors.New("no grid")
	}
	if g.W > 255 || g.H > 255 {
		return errors.New("grid too large for .puz")
	}
	for i, c := range g.Cells {
		if c == grid.Empty {
			return fmt.Errorf("cell r%dc%d is empty; export needs a complete grid", i/g.W+1, i%g.W+1)
		}
	}
	n := len(g.Layout().Slots)
	if n == 0 {
		return errors.New("grid has no entries")
	}
	if len(p.Clues) != 0 && len(p.Clues) != n {
		return fmt.Errorf("got %d clues for %d entries", len(p.Clues), n)
	}
	return nil
}

func (p *Puzzle) clue(id int) string {
	if id < len(p.Clues) {
		return strings.TrimSpace(p.Clues[id])
	}
	return ""
}

// MarshalPuz encodes the puzzle in Across Lite .puz (version 1.3) format.
func (p *Puzzle) MarshalPuz() ([]byte, error) {
	if err := p.Validate(); err != nil {
		return nil, err
	}
	g := p.Grid
	slots := g.Layout().Slots
	order := clueOrder(slots)

	sol := make([]byte, len(g.Cells))
	state := make([]byte, len(g.Cells))
	for i, c := range g.Cells {
		if c == grid.Block {
			sol[i], state[i] = '.', '.'
		} else {
			sol[i], state[i] = c, '-'
		}
	}
	title, author, cpr, notes := latin1(p.Title), latin1(p.Author), latin1(p.Copyright), latin1(p.Notes)
	clues := make([][]byte, len(order))
	for k, id := range order {
		clues[k] = latin1(p.clue(id))
	}

	hdr := make([]byte, 0x34)
	copy(hdr[0x02:], []byte(magic))
	copy(hdr[0x18:], []byte("1.3\x00"))
	hdr[0x2C] = byte(g.W)
	hdr[0x2D] = byte(g.H)
	binary.LittleEndian.PutUint16(hdr[0x2E:], uint16(len(order)))
	binary.LittleEndian.PutUint16(hdr[0x30:], 1) // normal puzzle
	binary.LittleEndian.PutUint16(hdr[0x32:], 0) // not scrambled

	cib := cksum(hdr[0x2C:0x34], 0)
	text := func(c uint16) uint16 {
		if len(title) > 0 {
			c = cksum(append(title[:len(title):len(title)], 0), c)
		}
		if len(author) > 0 {
			c = cksum(append(author[:len(author):len(author)], 0), c)
		}
		if len(cpr) > 0 {
			c = cksum(append(cpr[:len(cpr):len(cpr)], 0), c)
		}
		for _, cl := range clues {
			c = cksum(cl, c)
		}
		if len(notes) > 0 {
			c = cksum(append(notes[:len(notes):len(notes)], 0), c)
		}
		return c
	}
	overall := text(cksum(state, cksum(sol, cib)))
	cSol, cGrid, cPart := cksum(sol, 0), cksum(state, 0), text(0)

	binary.LittleEndian.PutUint16(hdr[0x00:], overall)
	binary.LittleEndian.PutUint16(hdr[0x0E:], cib)
	mask := []byte("ICHEATED")
	sums := []uint16{cib, cSol, cGrid, cPart}
	for k, s := range sums {
		hdr[0x10+k] = mask[k] ^ byte(s)
		hdr[0x14+k] = mask[k+4] ^ byte(s>>8)
	}

	var buf bytes.Buffer
	buf.Write(hdr)
	buf.Write(sol)
	buf.Write(state)
	for _, s := range [][]byte{title, author, cpr} {
		buf.Write(s)
		buf.WriteByte(0)
	}
	for _, cl := range clues {
		buf.Write(cl)
		buf.WriteByte(0)
	}
	buf.Write(notes)
	buf.WriteByte(0)
	return buf.Bytes(), nil
}

// UnmarshalPuz decodes a .puz file and verifies its checksums.
func UnmarshalPuz(data []byte) (*Puzzle, error) {
	start := bytes.Index(data, []byte(magic))
	if start < 2 {
		return nil, errors.New("not a .puz file (ACROSS&DOWN magic not found)")
	}
	data = data[start-2:]
	if len(data) < 0x34 {
		return nil, errors.New("truncated .puz header")
	}
	hdr := data[:0x34]
	w, h := int(hdr[0x2C]), int(hdr[0x2D])
	nclues := int(binary.LittleEndian.Uint16(hdr[0x2E:]))
	if w < 2 || h < 2 || w > grid.MaxSize || h > grid.MaxSize {
		return nil, fmt.Errorf("unsupported grid size %dx%d", w, h)
	}
	if binary.LittleEndian.Uint16(hdr[0x32:]) != 0 {
		return nil, errors.New("scrambled (locked) .puz files are not supported")
	}
	if got, want := cksum(hdr[0x2C:0x34], 0), binary.LittleEndian.Uint16(hdr[0x0E:]); got != want {
		return nil, fmt.Errorf("header checksum mismatch (file %04x, computed %04x)", want, got)
	}
	n := w * h
	if len(data) < 0x34+2*n {
		return nil, errors.New("truncated .puz grid")
	}
	sol := data[0x34 : 0x34+n]
	state := data[0x34+n : 0x34+2*n]
	rest := data[0x34+2*n:]
	var strs [][]byte
	for len(strs) < 3+nclues {
		k := bytes.IndexByte(rest, 0)
		if k < 0 {
			return nil, fmt.Errorf("truncated .puz strings (read %d of %d)", len(strs), 3+nclues)
		}
		strs = append(strs, rest[:k])
		rest = rest[k+1:]
	}
	var notes []byte
	if k := bytes.IndexByte(rest, 0); k >= 0 {
		notes = rest[:k]
	}

	g, err := grid.New(w, h)
	if err != nil {
		return nil, err
	}
	for i, c := range sol {
		switch {
		case c == '.' || c == ':':
			g.Cells[i] = grid.Block
		case c >= 'A' && c <= 'Z':
			g.Cells[i] = c
		case c >= 'a' && c <= 'z':
			g.Cells[i] = c - 32
		default:
			return nil, fmt.Errorf("unsupported solution byte %q at r%dc%d (rebus squares are not supported)", c, i/w+1, i%w+1)
		}
	}
	p := &Puzzle{Grid: g, Title: fromLatin1(strs[0]), Author: fromLatin1(strs[1]), Copyright: fromLatin1(strs[2]), Notes: fromLatin1(notes)}
	slots := g.Layout().Slots
	order := clueOrder(slots)
	if len(order) != nclues {
		return nil, fmt.Errorf("file lists %d clues but its grid has %d entries", nclues, len(order))
	}
	p.Clues = make([]string, len(slots))
	for k, id := range order {
		p.Clues[id] = fromLatin1(strs[3+k])
	}

	// Verify the overall checksum, as Across Lite does.
	c := cksum(state, cksum(sol, cksum(hdr[0x2C:0x34], 0)))
	for _, s := range strs[:3] {
		if len(s) > 0 {
			c = cksum(append(append([]byte{}, s...), 0), c)
		}
	}
	for _, s := range strs[3:] {
		c = cksum(s, c)
	}
	if len(notes) > 0 && bytes.Compare(hdr[0x18:0x1B], []byte("1.3")) >= 0 {
		c = cksum(append(append([]byte{}, notes...), 0), c)
	}
	if want := binary.LittleEndian.Uint16(hdr[0x00:]); c != want {
		return nil, fmt.Errorf("file checksum mismatch (file %04x, computed %04x): the file is corrupt", want, c)
	}
	return p, nil
}
