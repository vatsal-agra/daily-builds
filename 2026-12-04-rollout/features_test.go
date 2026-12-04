package main

import (
	"math/rand/v2"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// ---------- Stretch: RAVE / parallel / alpha-beta / smart playouts / UI ----------

func headToHead(t *testing.T, game, a, b string, games int) float64 {
	t.Helper()
	res, err := RunArena(ArenaConfig{Game: game, Specs: []string{a, b}, Games: games, OpenPlies: 2, Seed: 11})
	if err != nil {
		t.Fatal(err)
	}
	for _, s := range res.Standings {
		if s.Spec == a {
			return s.Score
		}
	}
	t.Fatal("agent missing")
	return 0
}

func TestRaveBeatsUCTOnHex(t *testing.T) {
	// iteration-budgeted => fully deterministic for the fixed seed; measured 77.5% over 40 games.
	if s := headToHead(t, "hex7", "rave:1500", "uct:1500", 40); s < 0.6 {
		t.Fatalf("RAVE scored only %.1f%% vs plain UCT on hex7", s*100)
	}
}

func TestSmartPlayoutsHelpConnect4(t *testing.T) {
	if s := headToHead(t, "connect4", "uct:1000+smart", "uct:1000", 40); s < 0.55 {
		t.Fatalf("smart playouts scored %.1f%%", s*100)
	}
}

func TestSmartPlayoutsHelpOthello(t *testing.T) {
	if s := headToHead(t, "othello6", "uct:600+smart", "uct:600", 40); s < 0.55 {
		t.Fatalf("othello smart playouts scored %.1f%%", s*100)
	}
}

func TestMoreIterationsMeansStronger(t *testing.T) {
	if s := headToHead(t, "connect4", "uct:1500+smart", "uct:100+smart", 30); s < 0.7 {
		t.Fatalf("15x more search scored only %.1f%%", s*100)
	}
}

func TestAlphaBetaSolvesTicTacToe(t *testing.T) {
	ab := &AlphaBeta{Depth: 9}
	g, _ := NewGameByName("tictactoe")
	if v := ab.Value(g); v < -1e-9 || v > 1e-9 {
		// draw values carry no depth bonus, so exactly zero
		t.Fatalf("tictactoe value %v, want 0 (draw)", v)
	}
	if ab.Nodes < 1000 {
		t.Fatal("suspiciously few nodes")
	}
	// alpha-beta must agree with a plain unpruned minimax
	var plain func(g Game) int
	plain = func(g Game) int {
		if over, w := g.Result(); over {
			if w < 0 {
				return 0
			}
			if w == g.ToMove() {
				return 1
			}
			return -1
		}
		best := -2
		for _, m := range g.Moves() {
			c := g.Clone()
			c.Play(m)
			if v := -plain(c); v > best {
				best = v
			}
		}
		return best
	}
	r := rand.New(rand.NewPCG(3, 3))
	for i := 0; i < 60; i++ {
		h, _ := NewGameByName("tictactoe")
		for k := r.IntN(5); k > 0; k-- {
			h.Play(h.Moves()[r.IntN(len(h.Moves()))])
		}
		if over, _ := h.Result(); over {
			continue
		}
		want := float64(plain(h))
		got := (&AlphaBeta{Depth: 9}).Value(h)
		if (want > 0) != (got > 0.5) || (want < 0) != (got < -0.5) {
			t.Fatalf("alpha-beta %v vs minimax %v\n%s", got, want, render(h))
		}
	}
}

func TestAlphaBetaBeatsRandomAndFindsTactics(t *testing.T) {
	if s := headToHead(t, "connect4", "ab:5", "random", 10); s < 0.95 {
		t.Fatalf("ab:5 scored %.1f%% vs random", s*100)
	}
	g := mustReplay(t, "connect4", 3, 0, 3, 0, 3) // O must block
	m, _, _ := (&AlphaBeta{Depth: 4}).IterativeBest(g)
	if m != 3 {
		t.Fatalf("alpha-beta failed to block: %d", m)
	}
}

func TestHeuristicsBoundedAndSymmetric(t *testing.T) {
	r := rand.New(rand.NewPCG(8, 8))
	for _, name := range []string{"connect4", "othello", "othello6"} {
		for i := 0; i < 50; i++ {
			g, _ := NewGameByName(name)
			for k := r.IntN(25); k > 0; k-- {
				ms := g.Moves()
				if len(ms) == 0 {
					break
				}
				g.Play(ms[r.IntN(len(ms))])
			}
			if over, _ := g.Result(); over {
				continue
			}
			if v := g.(Heuristic).Heuristic(); v <= -1 || v >= 1 {
				t.Fatalf("%s heuristic %v out of (-1,1)", name, v)
			}
		}
	}
	// initial positions are symmetric => ~0
	for _, name := range []string{"connect4", "othello"} {
		g, _ := NewGameByName(name)
		if v := g.(Heuristic).Heuristic(); v > 0.05 || v < -0.05 {
			t.Fatalf("%s start heuristic %v", name, v)
		}
	}
}

func TestSmartMovesAreLegal(t *testing.T) {
	r := rand.New(rand.NewPCG(4, 4))
	for _, name := range []string{"connect4", "othello", "othello6"} {
		for i := 0; i < 100; i++ {
			g, _ := NewGameByName(name)
			for {
				ms := g.Moves()
				if len(ms) == 0 {
					break
				}
				m := g.(Playout).SmartMove(r)
				legal := false
				for _, lm := range ms {
					legal = legal || lm == m
				}
				if !legal {
					t.Fatalf("%s smart move %d illegal among %v", name, m, ms)
				}
				g.Play(m)
			}
		}
	}
}

func TestConnect4SmartWinsAndBlocks(t *testing.T) {
	r := rand.New(rand.NewPCG(1, 1))
	g := mustReplay(t, "connect4", 3, 0, 3, 0, 3, 1) // X to move, wins in col 3
	for i := 0; i < 20; i++ {
		if m := g.(Playout).SmartMove(r); m != 3 {
			t.Fatalf("did not take the win: %d", m)
		}
	}
	g = mustReplay(t, "connect4", 3, 0, 3, 0, 3) // O to move: must block col 3
	for i := 0; i < 20; i++ {
		if m := g.(Playout).SmartMove(r); m != 3 {
			t.Fatalf("did not block: %d", m)
		}
	}
}

func TestRootParallel(t *testing.T) {
	g := mustReplay(t, "connect4", 3, 0, 3, 0, 3)
	an, err := Search(g, MCTSConfig{Iters: 8000, Workers: 4, Seed: 9, Solver: true, Smart: true})
	if err != nil || an.Move != 3 {
		t.Fatalf("move=%d err=%v", an.Move, err)
	}
	if an.Iterations < 7900 || an.Iterations > 8100 {
		t.Fatalf("iterations %d far from budget 8000", an.Iterations)
	}
	sum := 0
	for _, s := range an.Stats {
		sum += s.Visits
	}
	if sum < an.Iterations-4 {
		t.Fatalf("merged visits %d vs iterations %d", sum, an.Iterations)
	}
	b, _ := Search(g, MCTSConfig{Iters: 8000, Workers: 4, Seed: 9, Solver: true, Smart: true})
	if b.Move != an.Move || b.Iterations != an.Iterations {
		t.Fatal("parallel search not deterministic")
	}
}

func TestRaveSolverStillSound(t *testing.T) {
	// RAVE + solver proofs must also agree with exhaustive minimax.
	r := rand.New(rand.NewPCG(31, 41))
	proven := 0
	for trial := 0; trial < 40; trial++ {
		g, _ := NewGameByName("hex7")
		for remaining(g) > 9 {
			ms := g.Moves()
			g.Play(ms[r.IntN(len(ms))])
			if over, _ := g.Result(); over {
				break
			}
		}
		if over, _ := g.Result(); over {
			continue
		}
		an, _ := Search(g, MCTSConfig{Iters: 200000, Seed: uint64(trial) + 1, Solver: true, Rave: true})
		if v, ok := proofToVal(an.Proven); ok {
			proven++
			if v != exactValue(g) {
				t.Fatalf("RAVE solver proved %v, minimax %v\n%s", v, exactValue(g), render(g))
			}
		}
	}
	if proven < 10 {
		t.Fatalf("only %d proofs", proven)
	}
}

func TestSolverOffMakesNoProofs(t *testing.T) {
	g := mustReplay(t, "connect4", 3, 0, 3, 0, 3, 1)
	an, _ := Search(g, MCTSConfig{Iters: 3000, Seed: 1, Solver: false})
	if an.Proven != "" {
		t.Fatalf("proof reported with solver off: %q", an.Proven)
	}
	for _, s := range an.Stats {
		if s.Proven != "" {
			t.Fatal("per-move proof with solver off")
		}
	}
}

func TestWebUIServedAndGames(t *testing.T) {
	h := NewMux()
	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest("GET", "/", nil))
	body := rr.Body.String()
	if rr.Code != 200 || !strings.Contains(body, "<canvas id=\"board\"") || !strings.Contains(body, "/api/ai") {
		t.Fatalf("UI not served correctly (%d)", rr.Code)
	}
	if !strings.HasPrefix(rr.Header().Get("Content-Type"), "text/html") {
		t.Fatal("wrong content type")
	}
	rr = httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest("GET", "/api/games", nil))
	if rr.Code != http.StatusOK || !strings.Contains(rr.Body.String(), "hex9") {
		t.Fatal("games list wrong")
	}
}

func TestEveryGameRoundTripsThroughServer(t *testing.T) {
	h := NewMux()
	for _, gi := range registry {
		rr := post(h, "/api/ai", map[string]any{"game": gi.Name, "moves": []int{}, "agent": "uct:200", "seed": 3})
		if rr.Code != 200 {
			t.Fatalf("%s: %d %s", gi.Name, rr.Code, rr.Body.String())
		}
	}
}

func TestOthelloPassThroughServer(t *testing.T) {
	// find a 6x6 position where the side to move must pass; the API must expose it as the pass move.
	r := rand.New(rand.NewPCG(9, 9))
	h := NewMux()
	for gi := 0; gi < 400; gi++ {
		g := NewOthello(6)
		var mv []int
		for {
			ms := g.Moves()
			if len(ms) == 0 {
				break
			}
			if len(ms) == 1 && ms[0] == 36 {
				rr := post(h, "/api/state", map[string]any{"game": "othello6", "moves": mv})
				if rr.Code != 200 || !strings.Contains(rr.Body.String(), `"pass":36`) || !strings.Contains(rr.Body.String(), `"labels":["pass"]`) {
					t.Fatal(rr.Body.String())
				}
				rr = post(h, "/api/ai", map[string]any{"game": "othello6", "moves": mv, "agent": "uct:50"})
				if rr.Code != 200 || !strings.Contains(rr.Body.String(), `"move":36`) {
					t.Fatal(rr.Body.String())
				}
				return
			}
			m := ms[r.IntN(len(ms))]
			g.Play(m)
			mv = append(mv, m)
		}
	}
	t.Fatal("no pass position found")
}
