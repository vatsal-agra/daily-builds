package main

import (
	"bytes"
	"embed"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"time"
)

//go:embed web/index.html
var webFS embed.FS

const maxHistory = 300

// aiSlots bounds concurrent searches so the server cannot be saturated.
var aiSlots = make(chan struct{}, 2)

type stateReq struct {
	Game  string `json:"game"`
	Moves []int  `json:"moves"`
	Agent string `json:"agent"`
	Seed  uint64 `json:"seed"`
}

type stateResp struct {
	Game   string   `json:"game"`
	W      int      `json:"w"`
	H      int      `json:"h"`
	Kind   string   `json:"kind"`
	Cells  []int8   `json:"cells"`
	ToMove int      `json:"toMove"`
	Legal  []int    `json:"legal"`
	Labels []string `json:"labels"`
	Over   bool     `json:"over"`
	Winner int      `json:"winner"`
	Last   int      `json:"last"`
	Moves  []int    `json:"moves"`
	Pass   int      `json:"pass"` // move id that means "pass", or -1
}

type aiResp struct {
	Move     int       `json:"move"`
	Analysis *Analysis `json:"analysis"`
	State    stateResp `json:"state"`
}

func describe(g Game, moves []int) stateResp {
	w, h := g.Dims()
	over, win := g.Result()
	legal := g.Moves()
	if legal == nil {
		legal = []int{}
	}
	labels := make([]string, len(legal))
	for i, m := range legal {
		labels[i] = g.MoveLabel(m)
	}
	pass := -1
	if o, ok := g.(*Othello); ok {
		pass = o.n * o.n
	}
	if moves == nil {
		moves = []int{}
	}
	return stateResp{Game: g.Name(), W: w, H: h, Kind: g.Kind(), Cells: g.Cells(), ToMove: g.ToMove(),
		Legal: legal, Labels: labels, Over: over, Winner: win, Last: g.LastMove(), Moves: moves, Pass: pass}
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(v)
}

func fail(w http.ResponseWriter, code int, err error) {
	writeJSON(w, code, map[string]string{"error": err.Error()})
}

func readReq(w http.ResponseWriter, r *http.Request) (*stateReq, Game, bool) {
	if r.Method != http.MethodPost {
		fail(w, 405, fmt.Errorf("POST required"))
		return nil, nil, false
	}
	var req stateReq
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 1<<16))
	if err != nil {
		fail(w, 413, fmt.Errorf("request too large"))
		return nil, nil, false
	}
	dec := json.NewDecoder(bytes.NewReader(body))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&req); err != nil {
		fail(w, 400, fmt.Errorf("bad JSON: %v", err))
		return nil, nil, false
	}
	if len(req.Moves) > maxHistory {
		fail(w, 400, fmt.Errorf("too many moves"))
		return nil, nil, false
	}
	if req.Game == "" {
		fail(w, 400, fmt.Errorf("missing \"game\""))
		return nil, nil, false
	}
	g, err := Replay(req.Game, req.Moves)
	if err != nil {
		fail(w, 400, err)
		return nil, nil, false
	}
	return &req, g, true
}

func NewMux() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/" {
			http.NotFound(w, r)
			return
		}
		b, _ := webFS.ReadFile("web/index.html")
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Write(b)
	})
	mux.HandleFunc("/api/games", func(w http.ResponseWriter, r *http.Request) {
		type gi struct{ Name, Title, Desc string }
		var out []gi
		for _, g := range registry {
			out = append(out, gi{g.Name, g.Title, g.Desc})
		}
		writeJSON(w, 200, out)
	})
	mux.HandleFunc("/api/state", func(w http.ResponseWriter, r *http.Request) {
		req, g, ok := readReq(w, r)
		if !ok {
			return
		}
		writeJSON(w, 200, describe(g, req.Moves))
	})
	mux.HandleFunc("/api/ai", func(w http.ResponseWriter, r *http.Request) {
		req, g, ok := readReq(w, r)
		if !ok {
			return
		}
		ag, err := ParseAgent(req.Agent)
		if err != nil {
			fail(w, 400, err)
			return
		}
		if over, _ := g.Result(); over {
			fail(w, 409, fmt.Errorf("the game is already over"))
			return
		}
		select {
		case aiSlots <- struct{}{}:
			defer func() { <-aiSlots }()
		default:
			w.Header().Set("Retry-After", "2")
			fail(w, 503, fmt.Errorf("the AI is busy with other requests; retry shortly"))
			return
		}
		seed := req.Seed
		if seed == 0 {
			seed = uint64(time.Now().UnixNano())
		}
		m, an, err := ag.Choose(g, seed)
		if err != nil {
			fail(w, 500, err)
			return
		}
		g.Play(m)
		writeJSON(w, 200, aiResp{Move: m, Analysis: an, State: describe(g, append(append([]int{}, req.Moves...), m))})
	})
	return mux
}

func Serve(addr string) error {
	srv := &http.Server{Addr: addr, Handler: NewMux(), ReadHeaderTimeout: 5 * time.Second,
		WriteTimeout: MaxAgentTime + 10*time.Second}
	log.Printf("Rollout listening on http://%s", addr)
	return srv.ListenAndServe()
}
