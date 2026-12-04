package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// Regression tests, one per REVIEW.md finding.

func TestReview1_AlphaBetaBudgeted(t *testing.T) { // finding 1
	g, _ := NewGameByName("hex9")
	ag, _ := ParseAgent("ab:12")
	t0 := time.Now()
	m, an, err := ag.Choose(g, 1)
	if err != nil || time.Since(t0) > 15*time.Second {
		t.Fatalf("ab:12 on hex9 took %v err=%v", time.Since(t0), err)
	}
	if an.Depth < 1 || an.Depth >= 12 {
		t.Fatalf("depth %d", an.Depth)
	}
	ok := false
	for _, lm := range g.Moves() {
		ok = ok || lm == m
	}
	if !ok {
		t.Fatal("illegal move")
	}
}

func TestReview1_IterativeDeepeningSolves(t *testing.T) {
	g := mustReplay(t, "tictactoe", 4, 0) // 7 plies remain; value is a draw-or-better for X
	ab := &AlphaBeta{Depth: 9, Budget: 3_000_000}
	m, v, d := ab.IterativeBest(g)
	if d < 1 || d > 7 {
		t.Fatalf("completed depth %d", d)
	}
	if v < -1e-9 {
		t.Fatalf("X should not be losing here, got %v", v)
	}
	if exactValue(g) < 0 {
		t.Fatal("oracle disagrees")
	}
	c := g.Clone()
	c.Play(m)
	if exactValue(c)*-1 < 0 {
		t.Fatal("chosen move throws the game away")
	}
}

func TestReview2_IterationCap(t *testing.T) { // finding 2
	g, _ := NewGameByName("tictactoe")
	an, _ := Search(g, MCTSConfig{Iters: 100, Time: time.Second, Seed: 1, Solver: false})
	if an.Iterations > hardIterCap {
		t.Fatal("cap exceeded")
	}
	if hardIterCap > 5_000_000 {
		t.Fatal("hard cap too large for memory safety")
	}
}

func post(h http.Handler, path string, body any) *httptest.ResponseRecorder {
	b, _ := json.Marshal(body)
	req := httptest.NewRequest(http.MethodPost, path, bytes.NewReader(b))
	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, req)
	return rr
}

func TestReview3_ServerBusy(t *testing.T) { // finding 3
	h := NewMux()
	for i := 0; i < cap(aiSlots); i++ {
		aiSlots <- struct{}{}
	}
	defer func() {
		for i := 0; i < cap(aiSlots); i++ {
			<-aiSlots
		}
	}()
	rr := post(h, "/api/ai", map[string]any{"game": "connect4", "moves": []int{}, "agent": "uct:10"})
	if rr.Code != 503 || rr.Header().Get("Retry-After") == "" {
		t.Fatalf("code=%d", rr.Code)
	}
}

func TestReview4_OddGamesRejected(t *testing.T) { // finding 4
	if _, err := RunArena(ArenaConfig{Game: "tictactoe", Specs: []string{"random", "random"}, Games: 5}); err == nil {
		t.Fatal("odd game count accepted")
	}
}

func TestReview7_TableAlignment(t *testing.T) { // finding 7
	res, err := RunArena(ArenaConfig{Game: "tictactoe", Specs: []string{"random", "uct:20+smart+w2+c0.7"}, Games: 2, Seed: 1})
	if err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(strings.TrimSpace(res.Table()), "\n")
	col := strings.Index(lines[0], "games")
	for _, l := range lines[1:] {
		if len(l) < col || l[col-1] != ' ' {
			t.Fatalf("misaligned table:\n%s", res.Table())
		}
	}
}

func TestReview9_WorkersClamped(t *testing.T) { // finding 9
	g, _ := NewGameByName("connect4")
	an, _ := Search(g, MCTSConfig{Iters: 3, Workers: 16, Seed: 1})
	if an.Iterations > 3 {
		t.Fatalf("iterations %d exceed budget 3", an.Iterations)
	}
}

func TestReview10_ServerValidation(t *testing.T) { // finding 10 + API behaviour
	h := NewMux()
	cases := []struct {
		path string
		body any
		code int
	}{
		{"/api/state", map[string]any{"moves": []int{}}, 400},
		{"/api/state", map[string]any{"game": "connect4", "moves": []int{9}}, 400},
		{"/api/state", map[string]any{"game": "connect4", "extra": 1}, 400},
		{"/api/state", map[string]any{"game": "nope"}, 400},
		{"/api/ai", map[string]any{"game": "connect4", "agent": "bogus"}, 400},
		{"/api/ai", map[string]any{"game": "tictactoe", "moves": []int{0, 3, 1, 4, 2}, "agent": "random"}, 409},
		{"/api/state", map[string]any{"game": "connect4", "moves": []int{3, 3}}, 200},
	}
	for _, c := range cases {
		if rr := post(h, c.path, c.body); rr.Code != c.code {
			t.Errorf("%s %v -> %d, want %d (%s)", c.path, c.body, rr.Code, c.code, rr.Body.String())
		}
	}
	// GET on POST endpoint, bad JSON, huge body
	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest("GET", "/api/ai", nil))
	if rr.Code != 405 {
		t.Errorf("GET /api/ai -> %d", rr.Code)
	}
	rr = httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest("POST", "/api/state", strings.NewReader("{not json")))
	if rr.Code != 400 {
		t.Errorf("bad json -> %d", rr.Code)
	}
	rr = httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest("POST", "/api/state", strings.NewReader(strings.Repeat("x", 1<<17))))
	if rr.Code != 413 && rr.Code != 400 {
		t.Errorf("huge body -> %d", rr.Code)
	}
	rr = httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest("GET", "/nothing", nil))
	if rr.Code != 404 {
		t.Errorf("404 expected, got %d", rr.Code)
	}
}

func TestServerAIRoundTrip(t *testing.T) {
	h := NewMux()
	rr := post(h, "/api/ai", map[string]any{"game": "connect4", "moves": []int{3, 3, 3, 4}, "agent": "uct:3000+smart", "seed": 5})
	if rr.Code != 200 {
		t.Fatal(rr.Body.String())
	}
	var r aiResp
	if err := json.Unmarshal(rr.Body.Bytes(), &r); err != nil {
		t.Fatal(err)
	}
	if len(r.State.Moves) != 5 || r.State.Moves[4] != r.Move || r.Analysis == nil || len(r.Analysis.Stats) == 0 {
		t.Fatalf("bad response %+v", r)
	}
	if r.State.ToMove != 1 || r.State.W != 7 || r.State.H != 6 || len(r.State.Cells) != 42 {
		t.Fatalf("bad state %+v", r.State)
	}
}
