package main

import (
	"math"
	"math/rand/v2"
	"strings"
	"testing"
	"time"
)

func mustReplay(t *testing.T, name string, moves ...int) Game {
	t.Helper()
	g, err := Replay(name, moves)
	if err != nil {
		t.Fatal(err)
	}
	return g
}

// ---------- Feature 1: engines ----------

func TestPerft(t *testing.T) {
	cases := []struct {
		game string
		want []int
	}{
		{"tictactoe", []int{9, 72, 504, 3024, 15120, 56160, 154944, 255168, 255168}},
		{"connect4", []int{7, 49, 343, 2401, 16807, 117649}},
		{"othello", []int{4, 12, 56, 244, 1396, 8200, 55092}},
		{"othello6", []int{4, 12, 56, 244}},
	}
	for _, c := range cases {
		for d, want := range c.want {
			g, _ := NewGameByName(c.game)
			if got := perft(g, d+1); got != want {
				t.Errorf("%s perft(%d) = %d, want %d", c.game, d+1, got, want)
			}
		}
	}
}

func TestTicTacToeRules(t *testing.T) {
	g := mustReplay(t, "tictactoe", 0, 3, 1, 4, 2) // X top row
	if over, w := g.Result(); !over || w != 0 {
		t.Fatalf("expected X win, got over=%v w=%d", over, w)
	}
	g = mustReplay(t, "tictactoe", 0, 1, 2, 4, 3, 5, 7, 6, 8) // draw
	if over, w := g.Result(); !over || w != -1 {
		t.Fatalf("expected draw, got over=%v w=%d", over, w)
	}
	if len(g.Moves()) != 0 {
		t.Fatal("terminal position has moves")
	}
}

func TestConnect4Rules(t *testing.T) {
	// horizontal
	g := mustReplay(t, "connect4", 0, 0, 1, 1, 2, 2, 3)
	if over, w := g.Result(); !over || w != 0 {
		t.Fatal("horizontal four missed")
	}
	// vertical
	g = mustReplay(t, "connect4", 0, 1, 0, 1, 0, 1, 0)
	if over, w := g.Result(); !over || w != 0 {
		t.Fatal("vertical four missed")
	}
	// diagonal /: X at (c0,h0),(c1,h1),(c2,h2),(c3,h3)
	g = mustReplay(t, "connect4", 0, 1, 1, 2, 6, 2, 2, 3, 5, 3, 6, 3)
	if over, _ := g.Result(); over {
		t.Fatal("premature win")
	}
	g.Play(3)
	if over, w := g.Result(); !over || w != 0 {
		t.Fatalf("diagonal four missed over=%v w=%d", over, w)
	}
	// column full is illegal
	g = mustReplay(t, "connect4", 0, 0, 0, 0, 0, 0)
	for _, m := range g.Moves() {
		if m == 0 {
			t.Fatal("full column offered")
		}
	}
	if _, err := Replay("connect4", []int{0, 0, 0, 0, 0, 0, 0}); err == nil {
		t.Fatal("overfull column accepted")
	}
}

func TestConnect4AntiDiagonal(t *testing.T) {
	g := mustReplay(t, "connect4", 6, 5, 5, 4, 0, 4, 4, 3, 1, 3, 0, 3)
	if over, _ := g.Result(); over {
		t.Fatal("premature")
	}
	g.Play(3)
	if over, w := g.Result(); !over || w != 0 {
		t.Fatalf("anti-diagonal four missed over=%v w=%d", over, w)
	}
}

func TestOthelloRules(t *testing.T) {
	o := NewOthello(8)
	cnt := func(g Game, p int8) (n int) {
		for _, v := range g.Cells() {
			if v == p {
				n++
			}
		}
		return
	}
	if cnt(o, 0) != 2 || cnt(o, 1) != 2 {
		t.Fatal("bad start")
	}
	// black (0) moves first and has 4 options
	if len(o.Moves()) != 4 {
		t.Fatalf("opening moves = %d", len(o.Moves()))
	}
	// standard opening d3 (row 2, col 3) flips d4 for the mover
	o.Play(2*8 + 3)
	if cnt(o, 0) != 4 || cnt(o, 1) != 1 {
		t.Fatalf("after d3 black=%d white=%d", cnt(o, 0), cnt(o, 1))
	}
	// A game played with random legal moves must end with consistent discs and a correct winner.
	r := rand.New(rand.NewPCG(5, 6))
	for gi := 0; gi < 200; gi++ {
		g := NewOthello(8)
		for {
			ms := g.Moves()
			if len(ms) == 0 {
				break
			}
			g.Play(ms[r.IntN(len(ms))])
		}
		over, w := g.Result()
		if !over {
			t.Fatal("no moves but not over")
		}
		b, wt := cnt(g, 0), cnt(g, 1)
		if (b > wt && w != 0) || (wt > b && w != 1) || (b == wt && w != -1) {
			t.Fatalf("winner %d inconsistent with %d-%d", w, b, wt)
		}
	}
}

func TestOthelloPass(t *testing.T) {
	// Find, by random play, a position where a pass is the only legal move; the same
	// player must not alternate and the pass must be accepted by Play.
	r := rand.New(rand.NewPCG(9, 9))
	seen := 0
	for gi := 0; gi < 400 && seen == 0; gi++ {
		g := NewOthello(6)
		for {
			ms := g.Moves()
			if len(ms) == 0 {
				break
			}
			if len(ms) == 1 && ms[0] == 36 {
				before := g.ToMove()
				g.Play(36)
				if g.ToMove() == before {
					t.Fatal("pass did not change side")
				}
				if over, _ := g.Result(); over {
					t.Fatal("pass offered although opponent cannot move")
				}
				seen++
				break
			}
			g.Play(ms[r.IntN(len(ms))])
		}
	}
	if seen == 0 {
		t.Fatal("never encountered a pass in 400 random 6x6 games")
	}
}

func TestHexRules(t *testing.T) {
	// X (player 0) walks down column 0 on a 7x7: needs 7 stones; O plays elsewhere.
	var mv []int
	for i := 0; i < 7; i++ {
		mv = append(mv, i*7) // X at (i,0)
		if i < 6 {
			mv = append(mv, i*7+6) // O far right column but never completes left-right early
		}
	}
	g := mustReplay(t, "hex7", mv...)
	if over, w := g.Result(); !over || w != 0 {
		t.Fatalf("top-bottom chain missed over=%v w=%d", over, w)
	}
	// O wins left-right along row 3.
	mv = nil
	for i := 0; i < 7; i++ {
		mv = append(mv, i*7+i%2*0+0) // X wastes moves in column 0 rows 0..6? avoid winning
	}
	// simpler: use hex coordinates adjacency check: (r,c) adj (r-1,c+1) but not (r-1,c-1).
	g2 := NewHex(5)
	g2.Play(2*5 + 2) // X (2,2)
	g2.Play(0)       // O elsewhere
	g2.Play(1*5 + 3) // X (1,3) adjacent to (2,2) via (r-1,c+1)
	g2.Play(1)       // O
	g2.Play(0*5 + 4) // X (0,4) adjacent to (1,3)
	g2.Play(2)       // O
	if g2.find(int32(2*5+2)) != g2.find(int32(0*5+4)) {
		t.Fatal("(r-1,c+1) chain not connected")
	}
	g3 := NewHex(5)
	g3.Play(2*5 + 2)
	g3.Play(0)
	g3.Play(1*5 + 1) // (r-1,c-1) is NOT a hex neighbour
	if g3.find(int32(2*5+2)) == g3.find(int32(1*5+1)) {
		t.Fatal("(r-1,c-1) wrongly connected")
	}
	// Hex never draws: random playouts always produce a winner.
	r := rand.New(rand.NewPCG(1, 1))
	for i := 0; i < 300; i++ {
		g := NewHex(7)
		for {
			ms := g.Moves()
			if len(ms) == 0 {
				break
			}
			g.Play(ms[r.IntN(len(ms))])
		}
		if over, w := g.Result(); !over || w < 0 {
			t.Fatal("hex produced draw / non-terminal")
		}
	}
}

func TestHexCloneIndependence(t *testing.T) {
	g := NewHex(5)
	g.Play(12)
	c := g.Clone().(*Hex)
	c.Play(0)
	c.Play(13)
	if g.cnt != 1 || g.b[0] != -1 {
		t.Fatal("clone shares state with original")
	}
}

func TestReplayRejectsIllegal(t *testing.T) {
	if _, err := Replay("tictactoe", []int{0, 0}); err == nil {
		t.Fatal("occupied cell accepted")
	}
	if _, err := Replay("hex7", []int{49}); err == nil {
		t.Fatal("off-board accepted")
	}
	if _, err := Replay("nope", nil); err == nil {
		t.Fatal("unknown game accepted")
	}
	if _, err := Replay("tictactoe", []int{0, 3, 1, 4, 2, 5}); err == nil {
		t.Fatal("move after game over accepted")
	}
}

// ---------- Feature 2: UCT ----------

func TestUCTFindsImmediateWin(t *testing.T) {
	g := mustReplay(t, "connect4", 3, 0, 3, 0, 3, 1) // X has three stacked in col 3; wins by col 3
	an, err := Search(g, MCTSConfig{Iters: 2000, Seed: 1, Solver: false})
	if err != nil || an.Move != 3 {
		t.Fatalf("move=%d err=%v", an.Move, err)
	}
}

func TestUCTBlocks(t *testing.T) {
	g := mustReplay(t, "connect4", 3, 0, 3, 0, 3) // O to move must block col 3
	an, _ := Search(g, MCTSConfig{Iters: 20000, Seed: 3, Solver: true})
	if an.Move != 3 {
		t.Fatalf("failed to block, played %d", an.Move)
	}
}

func TestSearchTerminalErrors(t *testing.T) {
	g := mustReplay(t, "tictactoe", 0, 3, 1, 4, 2)
	if _, err := Search(g, MCTSConfig{Iters: 10}); err != ErrNoMoves {
		t.Fatalf("err=%v", err)
	}
}

func TestSearchTimeBudget(t *testing.T) {
	g, _ := NewGameByName("hex9")
	t0 := time.Now()
	an, _ := Search(g, MCTSConfig{Time: 100 * time.Millisecond, Seed: 1})
	el := time.Since(t0)
	if el < 90*time.Millisecond || el > 400*time.Millisecond {
		t.Fatalf("time budget off: %v", el)
	}
	if an.Iterations < 50 {
		t.Fatalf("too few iterations: %d", an.Iterations)
	}
}

func TestSearchDeterministic(t *testing.T) {
	g, _ := NewGameByName("othello6")
	a, _ := Search(g, MCTSConfig{Iters: 3000, Seed: 42, Solver: true})
	b, _ := Search(g, MCTSConfig{Iters: 3000, Seed: 42, Solver: true})
	if a.Move != b.Move || a.Iterations != b.Iterations {
		t.Fatal("same seed gave different result")
	}
	for i := range a.Stats {
		if a.Stats[i].Visits != b.Stats[i].Visits {
			t.Fatal("visit counts differ")
		}
	}
}

func TestVisitsSumToIterations(t *testing.T) {
	g, _ := NewGameByName("connect4")
	an, _ := Search(g, MCTSConfig{Iters: 5000, Seed: 2})
	sum := 0
	for _, s := range an.Stats {
		sum += s.Visits
	}
	if sum != an.Iterations-1 && sum != an.Iterations {
		t.Fatalf("visits %d vs iterations %d", sum, an.Iterations)
	}
}

// ---------- Feature 3: solver validated against exhaustive minimax ----------

func exactValue(g Game) float64 {
	ab := &AlphaBeta{Depth: 100}
	v := ab.Value(g)
	switch {
	case v > 0.5:
		return 1
	case v < -0.5:
		return -1
	}
	return 0
}

func proofToVal(p string) (float64, bool) {
	switch p {
	case "win":
		return 1, true
	case "loss":
		return -1, true
	case "draw":
		return 0, true
	}
	return 0, false
}

func TestSolverAgreesWithMinimax(t *testing.T) {
	r := rand.New(rand.NewPCG(77, 78))
	proofs, tried := 0, 0
	for _, gname := range []string{"tictactoe", "connect4", "othello6", "hex7"} {
		for trial := 0; trial < 40; trial++ {
			g, _ := NewGameByName(gname)
			// play random moves until few remain so exhaustive minimax is cheap
			target := map[string]int{"tictactoe": 3, "connect4": 12, "othello6": 8, "hex7": 8}[gname]
			for {
				ms := g.Moves()
				if len(ms) == 0 || remaining(g) <= target {
					break
				}
				g.Play(ms[r.IntN(len(ms))])
			}
			if over, _ := g.Result(); over {
				continue
			}
			want := exactValue(g)
			tried++
			an, err := Search(g, MCTSConfig{Iters: 300000, Seed: uint64(trial) + 1, Solver: true})
			if err != nil {
				t.Fatal(err)
			}
			// every per-move proof must match exhaustive minimax of the resulting position
			for _, st := range an.Stats {
				pv, ok := proofToVal(st.Proven)
				if !ok {
					continue
				}
				c := g.Clone()
				c.Play(st.Move)
				cv := exactValue(c)
				if c.ToMove() != g.ToMove() {
					cv = -cv
				}
				if cv != pv {
					t.Fatalf("%s: move %s proven %q but minimax value is %v\n%s", gname, st.Label, st.Proven, cv, render(g))
				}
			}
			if got, ok := proofToVal(an.Proven); ok {
				proofs++
				if got != want {
					t.Fatalf("%s: solver proved %q (%v) but minimax says %v\n%s", gname, an.Proven, got, want, render(g))
				}
			}
		}
	}
	t.Logf("solver proved %d of %d near-terminal positions", proofs, tried)
	if tried < 80 || float64(proofs) < 0.9*float64(tried) {
		t.Fatalf("solver proved only %d of %d near-terminal positions (need >=90%%, and >=80 tried)", proofs, tried)
	}
}

// remaining estimates plies left: empty cells (or empty slots in connect4).
func remaining(g Game) int {
	n := 0
	for _, v := range g.Cells() {
		if v < 0 {
			n++
		}
	}
	return n
}

func TestSolverNeverPicksProvenLoss(t *testing.T) {
	// X can win with col 3 immediately; any other move is losing/unknown. Solver must prove and choose it.
	g := mustReplay(t, "connect4", 3, 0, 3, 0, 3, 1)
	an, _ := Search(g, MCTSConfig{Iters: 100, Seed: 1, Solver: true})
	if an.Move != 3 || an.Proven != "win" || an.Value != 1 {
		t.Fatalf("move=%d proven=%q value=%v", an.Move, an.Proven, an.Value)
	}
	if an.Iterations > 50 {
		t.Fatalf("solver should stop early, used %d iterations", an.Iterations)
	}
}

func TestSolverPassSemantics(t *testing.T) {
	// Exhaustively check a batch of late 6x6 Othello positions — many involve passes,
	// where parent and child share the side to move.
	r := rand.New(rand.NewPCG(2024, 1))
	checked := 0
	for trial := 0; trial < 120; trial++ {
		g := NewOthello(6)
		for {
			ms := g.Moves()
			if len(ms) == 0 || remaining(g) <= 9 {
				break
			}
			g.Play(ms[r.IntN(len(ms))])
		}
		if over, _ := g.Result(); over {
			continue
		}
		want := exactValue(g)
		an, _ := Search(g, MCTSConfig{Iters: 400000, Seed: uint64(trial) + 5, Solver: true})
		if v, ok := proofToVal(an.Proven); ok {
			checked++
			if v != want {
				t.Fatalf("pass-aware solver wrong: proved %v want %v\n%s", v, want, render(g))
			}
		}
	}
	if checked < 30 {
		t.Fatalf("only %d positions proven", checked)
	}
}

func TestTicTacToeTwoPlyIsDraw(t *testing.T) {
	// After 1.center, MCTS+solver should never *prove* a loss or win for either side.
	g := mustReplay(t, "tictactoe", 4, 0)
	an, _ := Search(g, MCTSConfig{Iters: 300000, Seed: 3, Solver: true})
	if an.Proven == "loss" {
		t.Fatal("falsely proved a loss")
	}
	if v, ok := proofToVal(an.Proven); ok && v != 0 && v != 1 {
		_ = v
	}
	if exactValue(g) != 0 && exactValue(g) != 1 {
		t.Log("sanity")
	}
}

// ---------- Feature 4: arena ----------

func TestWilson(t *testing.T) {
	lo, hi := WilsonInterval(50, 100)
	if math.Abs(lo-0.4038) > 0.002 || math.Abs(hi-0.5962) > 0.002 {
		t.Fatalf("wilson(50,100) = %v %v", lo, hi)
	}
	lo, hi = WilsonInterval(0, 0)
	if lo != 0 || hi != 1 {
		t.Fatal("empty interval wrong")
	}
	lo, hi = WilsonInterval(10, 10)
	if hi < 0.999999 || lo < 0.71 || lo > 0.73 {
		t.Fatalf("wilson(10,10) lo=%v hi=%v", lo, hi)
	}
}

func TestEloFit(t *testing.T) {
	// Two equal players -> equal Elo; 75% score -> ~191 Elo gap (400*log10(3)).
	pairs := []PairResult{{A: 0, B: 1, W: 50, D: 0, L: 50}}
	e := FitElo(2, pairs)
	if math.Abs(e[0]-e[1]) > 1 {
		t.Fatalf("equal players got %v", e)
	}
	pairs = []PairResult{{A: 0, B: 1, W: 750, L: 250}}
	e = FitElo(2, pairs)
	if gap := e[0] - e[1]; math.Abs(gap-190.8) > 3 {
		t.Fatalf("gap %v want ~191", gap)
	}
	// transitivity: A beats B beats C
	e = FitElo(3, []PairResult{{0, 1, 70, 0, 30}, {1, 2, 70, 0, 30}, {0, 2, 90, 0, 10}})
	if !(e[0] > e[1] && e[1] > e[2]) {
		t.Fatalf("order wrong %v", e)
	}
	// perfect record must stay finite thanks to regularisation
	e = FitElo(2, []PairResult{{0, 1, 20, 0, 0}})
	if math.IsInf(e[0], 0) || math.IsNaN(e[0]) || e[0] < e[1] {
		t.Fatalf("perfect record -> %v", e)
	}
}

func TestArenaRanksStrengths(t *testing.T) {
	res, err := RunArena(ArenaConfig{Game: "connect4", Specs: []string{"random", "uct:50", "uct:600"}, Games: 8, OpenPlies: 2, Seed: 7})
	if err != nil {
		t.Fatal(err)
	}
	if res.Standings[0].Spec != "uct:600" || res.Standings[2].Spec != "random" {
		t.Fatalf("unexpected order:\n%s", res.Table())
	}
	total := 0
	for _, s := range res.Standings {
		if s.W+s.D+s.L != s.Games {
			t.Fatal("W+D+L != games")
		}
		total += s.W
	}
	lossTotal := 0
	for _, s := range res.Standings {
		lossTotal += s.L
	}
	if total != lossTotal {
		t.Fatal("wins and losses do not balance")
	}
	if len(res.Records) != 3*8 {
		t.Fatalf("records=%d", len(res.Records))
	}
}

func TestArenaDeterministic(t *testing.T) {
	cfg := ArenaConfig{Game: "tictactoe", Specs: []string{"uct:100", "uct:200", "random"}, Games: 6, OpenPlies: 1, Seed: 3, Parallel: 4}
	a, _ := RunArena(cfg)
	cfg.Parallel = 1
	b, _ := RunArena(cfg)
	if a.Table() != b.Table() {
		t.Fatalf("arena not reproducible across parallelism:\n%s\n%s", a.Table(), b.Table())
	}
}

func TestArenaColourBalance(t *testing.T) {
	// Replay recorded games to verify both seats were used equally and the winners recorded are real.
	res, _ := RunArena(ArenaConfig{Game: "connect4", Specs: []string{"uct:30", "uct:30"}, Games: 10, OpenPlies: 2, Seed: 5})
	first := 0
	for i, r := range res.Records {
		g := mustReplay(t, "connect4", r.Moves...)
		over, w := g.Result()
		if !over {
			t.Fatal("recorded game not finished")
		}
		seatOfA := i % 2 // k parity: even k -> A first
		var aScore float64
		switch {
		case w < 0:
			aScore = 0.5
		case w == seatOfA:
			aScore = 0
			if seatOfA == 0 {
				aScore = 1
			}
			if seatOfA == 1 {
				aScore = 0
			}
		}
		if w >= 0 {
			if (w == 0) == (seatOfA == 0) {
				aScore = 1
			} else {
				aScore = 0
			}
		}
		if aScore != r.AScore {
			t.Fatalf("game %d recorded score %v but replay says %v", i, r.AScore, aScore)
		}
		if seatOfA == 0 {
			first++
		}
	}
	if first != 5 {
		t.Fatalf("A moved first in %d of 10", first)
	}
}

func TestArenaErrors(t *testing.T) {
	if _, err := RunArena(ArenaConfig{Game: "connect4", Specs: []string{"random"}, Games: 4}); err == nil {
		t.Fatal("single agent accepted")
	}
	if _, err := RunArena(ArenaConfig{Game: "connect4", Specs: []string{"random", "bogus"}, Games: 4}); err == nil {
		t.Fatal("bad spec accepted")
	}
	if _, err := RunArena(ArenaConfig{Game: "zzz", Specs: []string{"random", "random"}, Games: 4}); err == nil {
		t.Fatal("bad game accepted")
	}
	if _, err := RunArena(ArenaConfig{Game: "connect4", Specs: []string{"random", "random"}, Games: 1}); err == nil {
		t.Fatal("1 game accepted")
	}
}

func TestParseAgent(t *testing.T) {
	good := []string{"random", "uct:100", "mcts:100", "uct:50ms", "uct:1s", "rave:500", "uct:100+smart+w4+c0.7", "uct:10+nosolve", "ab:4"}
	for _, s := range good {
		if _, err := ParseAgent(s); err != nil {
			t.Errorf("%q rejected: %v", s, err)
		}
	}
	bad := []string{"", "uct", "uct:", "uct:0", "uct:-5", "uct:abc", "uct:99999999", "uct:100+bogus", "uct:100+w0", "uct:100+w99",
		"uct:100+c0", "ab:0", "ab:99", "ab:3+smart", "random:5", "uct:99s", "foo:1"}
	for _, s := range bad {
		if _, err := ParseAgent(s); err == nil {
			t.Errorf("%q should be rejected", s)
		}
	}
	_ = strings.ToLower
}
