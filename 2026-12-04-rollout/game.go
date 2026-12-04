package main

import (
	"fmt"
	"math/rand/v2"
	"sort"
)

// Game is a two-player, perfect-information, zero-sum, turn-based game.
// Players are 0 and 1. A player may move twice in a row (Othello pass rules),
// so searchers must always consult ToMove() rather than assume alternation.
type Game interface {
	Name() string
	Clone() Game
	ToMove() int
	Moves() []int                    // legal moves; empty iff the game is over
	Play(m int)                      // m must be legal
	Result() (over bool, winner int) // winner: 0, 1, or -1 for a draw

	// Presentation (used by the web UI / terminal).
	Dims() (w, h int)
	Cells() []int8 // len w*h, row-major, -1 empty / 0 / 1
	Kind() string  // "place" | "drop" | "hex"
	MoveLabel(m int) string
	LastMove() int // -1 if none
}

// Heuristic is optionally implemented for depth-limited minimax. Value is from
// the perspective of ToMove, in (-1, 1).
type Heuristic interface{ Heuristic() float64 }

// Playout is optionally implemented to give a smarter-than-random playout move.
type Playout interface{ SmartMove(r *rand.Rand) int }

type gameInfo struct {
	Name, Title, Desc string
	New               func() Game
}

var registry = []gameInfo{
	{"tictactoe", "Tic-Tac-Toe", "3x3, three in a row. Solved: perfect play draws.", func() Game { return NewTicTacToe() }},
	{"connect4", "Connect 4", "7x6 gravity board, four in a row. First player wins with perfect play.", func() Game { return NewConnect4() }},
	{"othello6", "Othello 6x6", "Flip lines of discs, passes allowed. 6x6 is a known second-player win.", func() Game { return NewOthello(6) }},
	{"othello", "Othello 8x8", "The classic. Corners and mobility matter.", func() Game { return NewOthello(8) }},
	{"hex7", "Hex 7x7", "Connect your two sides (first player: top-bottom, second: left-right). No draws.", func() Game { return NewHex(7) }},
	{"hex9", "Hex 9x9", "Bigger Hex; the first move is a big advantage (no swap rule).", func() Game { return NewHex(9) }},
}

func NewGameByName(name string) (Game, error) {
	for _, g := range registry {
		if g.Name == name {
			return g.New(), nil
		}
	}
	names := []string{}
	for _, g := range registry {
		names = append(names, g.Name)
	}
	sort.Strings(names)
	return nil, fmt.Errorf("unknown game %q (have %v)", name, names)
}

// Replay builds a position from a move list, rejecting illegal moves.
func Replay(name string, moves []int) (Game, error) {
	g, err := NewGameByName(name)
	if err != nil {
		return nil, err
	}
	for i, m := range moves {
		legal := false
		for _, lm := range g.Moves() {
			if lm == m {
				legal = true
				break
			}
		}
		if !legal {
			return nil, fmt.Errorf("move %d (%d) is illegal", i+1, m)
		}
		g.Play(m)
	}
	return g, nil
}

func newRand(seed uint64) *rand.Rand { return rand.New(rand.NewPCG(seed, seed^0x9e3779b97f4a7c15)) }
