package main

import "fmt"

type TicTacToe struct {
	b      [9]int8
	turn   int
	n      int
	last   int
	winner int // -2 none, -1 draw, 0/1
}

func NewTicTacToe() *TicTacToe {
	t := &TicTacToe{last: -1, winner: -2}
	for i := range t.b {
		t.b[i] = -1
	}
	return t
}

var tttLines = [8][3]int{{0, 1, 2}, {3, 4, 5}, {6, 7, 8}, {0, 3, 6}, {1, 4, 7}, {2, 5, 8}, {0, 4, 8}, {2, 4, 6}}

func (t *TicTacToe) Name() string { return "tictactoe" }
func (t *TicTacToe) Clone() Game  { c := *t; return &c }
func (t *TicTacToe) ToMove() int  { return t.turn }
func (t *TicTacToe) Moves() []int {
	if t.winner != -2 {
		return nil
	}
	m := make([]int, 0, 9)
	for i, v := range t.b {
		if v < 0 {
			m = append(m, i)
		}
	}
	return m
}
func (t *TicTacToe) Play(m int) {
	t.b[m] = int8(t.turn)
	t.n++
	t.last = m
	for _, l := range tttLines {
		if t.b[l[0]] == int8(t.turn) && t.b[l[1]] == int8(t.turn) && t.b[l[2]] == int8(t.turn) {
			t.winner = t.turn
		}
	}
	if t.winner == -2 && t.n == 9 {
		t.winner = -1
	}
	t.turn ^= 1
}
func (t *TicTacToe) Result() (bool, int) {
	if t.winner == -2 {
		return false, -1
	}
	return true, t.winner
}
func (t *TicTacToe) Dims() (int, int)       { return 3, 3 }
func (t *TicTacToe) Cells() []int8          { return append([]int8(nil), t.b[:]...) }
func (t *TicTacToe) Kind() string           { return "place" }
func (t *TicTacToe) MoveLabel(m int) string { return fmt.Sprintf("%c%d", 'a'+m%3, m/3+1) }
func (t *TicTacToe) LastMove() int          { return t.last }
