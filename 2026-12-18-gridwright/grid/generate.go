package grid

import (
	"errors"
	"fmt"
	"math/rand"
)

// GenOptions configures Generate.
type GenOptions struct {
	Blocks int // target block count (0 = about 1/6 of the grid)
	MaxRun int // longest allowed entry (0 = default for the size)
	MinLen int // shortest allowed entry (default 3)
	Tries  int // restarts before giving up (default 200)
}

// Generate builds a random block pattern with 180-degree rotational symmetry
// in which every white cell is checked, every entry has at least MinLen
// letters and at most MaxRun, and all white cells are connected.
//
// It grows the pattern one symmetric block pair at a time, keeping the
// invariant "every maximal run is 0 or >= MinLen long" after every step, and
// always breaking an over-long run first. Dead ends trigger a restart.
func Generate(w, h int, opt GenOptions, rng *rand.Rand) (*Grid, error) {
	if w < 3 || h < 3 || w > MaxSize || h > MaxSize {
		return nil, fmt.Errorf("size %dx%d out of range (3..%d)", w, h, MaxSize)
	}
	if opt.MinLen == 0 {
		opt.MinLen = 3
	}
	if opt.MaxRun == 0 {
		// Long entries are scarce in a single-word list: cap at 10 for
		// grids up to 15 wide, 9 beyond (big grids have many more of them).
		opt.MaxRun = min(max(w, h), 10)
		if max(w, h) > 15 {
			opt.MaxRun = 9
		}
	}
	if opt.MaxRun < opt.MinLen {
		return nil, fmt.Errorf("max entry length %d is below the minimum %d", opt.MaxRun, opt.MinLen)
	}
	if opt.Blocks == 0 {
		opt.Blocks = w * h / 6
		if w*h <= 49 {
			opt.Blocks = w * h / 10
		}
	}
	if opt.Blocks < 0 || opt.Blocks > w*h/3 {
		return nil, fmt.Errorf("block target %d out of range (0..%d)", opt.Blocks, w*h/3)
	}
	if opt.Tries == 0 {
		opt.Tries = 200
	}
	for try := 0; try < opt.Tries; try++ {
		g, _ := New(w, h)
		if generateOnce(g, opt, rng) {
			return g, nil
		}
	}
	return nil, errors.New("could not generate a pattern with these constraints; try more blocks or a longer maximum entry")
}

func generateOnce(g *Grid, opt GenOptions, rng *rand.Rand) bool {
	blocks := 0
	for steps := 0; steps < g.W*g.H; steps++ {
		long := g.longRunCells(opt.MaxRun)
		if len(long) == 0 && blocks >= opt.Blocks {
			return true
		}
		pool := long
		if len(pool) == 0 {
			pool = make([]int, 0, len(g.Cells))
			for i := range g.Cells {
				if !g.IsBlock(i) {
					pool = append(pool, i)
				}
			}
		}
		rng.Shuffle(len(pool), func(a, b int) { pool[a], pool[b] = pool[b], pool[a] })
		placed := false
		for _, i := range pool {
			j := g.Mirror(i)
			g.Cells[i], g.Cells[j] = Block, Block
			if g.runsOK(i, opt.MinLen) && g.runsOK(j, opt.MinLen) && len(g.components()) == 1 {
				placed = true
				if i == j {
					blocks++
				} else {
					blocks += 2
				}
				break
			}
			g.Cells[i], g.Cells[j] = Empty, Empty
		}
		if !placed {
			return false
		}
	}
	return false
}

// runsOK reports whether every run in cell i's row and column is 0 or >= minLen.
func (g *Grid) runsOK(i, minLen int) bool {
	r, c := i/g.W, i%g.W
	check := func(n int, at func(int) bool) bool {
		run := 0
		for k := 0; k <= n; k++ {
			if k < n && at(k) {
				run++
				continue
			}
			if run > 0 && run < minLen {
				return false
			}
			run = 0
		}
		return true
	}
	return check(g.W, func(k int) bool { return !g.IsBlock(r*g.W + k) }) &&
		check(g.H, func(k int) bool { return !g.IsBlock(k*g.W + c) })
}

// longRunCells returns the white cells lying in runs longer than maxRun.
func (g *Grid) longRunCells(maxRun int) []int {
	var out []int
	for _, s := range g.Layout().Slots {
		if s.Len > maxRun {
			out = append(out, s.Cells...)
		}
	}
	return out
}
