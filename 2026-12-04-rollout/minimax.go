package main

import "math"

// AlphaBeta is a depth-limited negamax-style search with alpha-beta pruning.
// Terminal positions score +-1 (scaled by remaining depth so faster wins are
// preferred); non-terminal leaves use the game's Heuristic if present, else 0.
// With depth >= game length it is an exact solver and serves as the test oracle.
type AlphaBeta struct {
	Depth int
	Nodes int
}

// Value returns the minimax value of g for the player to move, in [-1, 1].
func (ab *AlphaBeta) Value(g Game) float64 {
	return ab.search(g, ab.Depth, -2, 2)
}

func (ab *AlphaBeta) search(g Game, depth int, alpha, beta float64) float64 {
	ab.Nodes++
	if over, w := g.Result(); over {
		switch {
		case w < 0:
			return 0
		case w == g.ToMove():
			return 1 + float64(depth)*1e-3
		default:
			return -1 - float64(depth)*1e-3
		}
	}
	if depth == 0 {
		if h, ok := g.(Heuristic); ok {
			return h.Heuristic()
		}
		return 0
	}
	me := g.ToMove()
	best := math.Inf(-1)
	for _, m := range g.Moves() {
		c := g.Clone()
		c.Play(m)
		var v float64
		if c.ToMove() == me { // same player moves again (pass)
			v = ab.search(c, depth-1, alpha, beta)
		} else {
			v = -ab.search(c, depth-1, -beta, -alpha)
		}
		if v > best {
			best = v
		}
		if v > alpha {
			alpha = v
		}
		if alpha >= beta {
			break
		}
	}
	return best
}

// BestMove returns the best move and its value.
func (ab *AlphaBeta) BestMove(g Game) (int, float64) {
	me := g.ToMove()
	moves := g.Moves()
	bestM, bestV := moves[0], math.Inf(-1)
	alpha := -2.0
	for _, m := range moves {
		c := g.Clone()
		c.Play(m)
		var v float64
		if c.ToMove() == me {
			v = ab.search(c, ab.Depth-1, alpha, 2)
		} else {
			v = -ab.search(c, ab.Depth-1, -2, -alpha)
		}
		if v > bestV {
			bestV, bestM = v, m
		}
		if v > alpha {
			alpha = v
		}
	}
	return bestM, bestV
}
