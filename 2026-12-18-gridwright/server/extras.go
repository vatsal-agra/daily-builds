package server

import (
	"io"
	"math/rand"
	"net/http"
	"path"
	"strings"
	"time"

	"gridwright/analyze"
	"gridwright/fill"
	"gridwright/grid"
	"gridwright/puz"
)

func (s *Server) registerExtras() {
	s.mux.HandleFunc("POST /api/generate", s.generate)
	s.mux.HandleFunc("POST /api/analyze", s.analyze)
	s.mux.HandleFunc("POST /api/export", s.export)
	s.mux.HandleFunc("POST /api/import", s.importFile)
}

type genReq struct {
	Width    int   `json:"width"`
	Height   int   `json:"height"`
	Blocks   int   `json:"blocks,omitempty"`
	MaxRun   int   `json:"maxRun,omitempty"`
	Seed     int64 `json:"seed,omitempty"`
	MinScore int   `json:"minScore,omitempty"`
	Screen   *bool `json:"screen,omitempty"` // test-fill candidates (default true)
}

// GeneratePattern makes up to `tries` symmetric patterns and returns the
// first one a quick test fill succeeds on (screening out patterns like
// stacked long entries that a single-word list cannot fill).
func GeneratePattern(req genReq, wl fillList, cancel <-chan struct{}) (*grid.Grid, bool, int, error) {
	rng := rand.New(rand.NewSource(req.Seed))
	var last *grid.Grid
	per, total := 3*time.Second, 20*time.Second
	if req.Width*req.Height > 225 {
		per = 6 * time.Second
	}
	start := time.Now()
	tries := 8
	screen := req.Screen == nil || *req.Screen
	if !screen {
		tries = 1
	}
	for t := 1; t <= tries; t++ {
		g, err := grid.Generate(req.Width, req.Height, grid.GenOptions{Blocks: req.Blocks, MaxRun: req.MaxRun}, rng)
		if err != nil {
			return nil, false, t, err
		}
		last = g
		if !screen {
			return g, false, t, nil
		}
		r, err := fill.Fill(g, wl, fill.Options{MinScore: req.MinScore, Timeout: per, Seed: req.Seed + int64(t), Cancel: cancel})
		if err != nil {
			return nil, false, t, err
		}
		if r.Status == fill.Filled {
			return g, true, t, nil
		}
		select {
		case <-cancel:
			return g, false, t, nil
		default:
		}
		if time.Since(start)+per > total {
			return g, false, t, nil
		}
	}
	return last, false, tries, nil
}

func (s *Server) generate(w http.ResponseWriter, r *http.Request) {
	var req genReq
	if !decode(w, r, &req) {
		return
	}
	if req.Height == 0 {
		req.Height = req.Width
	}
	if req.MinScore < 0 || req.MinScore > 100 {
		fail(w, 400, "minScore must be 0..100")
		return
	}
	if !s.acquire(r) {
		fail(w, http.StatusServiceUnavailable, "server is busy; try again shortly")
		return
	}
	defer s.release()
	g, ok, tries, err := GeneratePattern(req, s.WL, r.Context().Done())
	if err != nil {
		fail(w, 400, "%v", err)
		return
	}
	rep := g.Check(grid.DefaultRules)
	writeJSON(w, 200, map[string]any{"grid": g.String(), "fillable": ok, "tries": tries, "blocks": rep.Stats.Blocks, "words": rep.Stats.Words})
}

func (s *Server) analyze(w http.ResponseWriter, r *http.Request) {
	var req gridReq
	if !decode(w, r, &req) {
		return
	}
	g := s.parseGrid(w, &req)
	if g == nil {
		return
	}
	writeJSON(w, 200, analyze.Analyze(g, s.WL, 8))
}

type exportReq struct {
	Grid   string   `json:"grid"`
	Clues  []string `json:"clues"`
	Title  string   `json:"title"`
	Author string   `json:"author"`
}

func (s *Server) export(w http.ResponseWriter, r *http.Request) {
	var req exportReq
	if !decode(w, r, &req) {
		return
	}
	g, err := grid.Parse(req.Grid)
	if err != nil {
		fail(w, 400, "grid: %v", err)
		return
	}
	p := &puz.Puzzle{Grid: g, Clues: req.Clues, Title: req.Title, Author: req.Author}
	var body []byte
	var ctype string
	switch format := r.URL.Query().Get("format"); format {
	case "puz":
		body, err = p.MarshalPuz()
		ctype = "application/x-crossword"
	case "ipuz":
		body, err = p.MarshalIpuz()
		ctype = "application/json"
	case "txt", "":
		body, ctype = []byte(g.String()), "text/plain; charset=utf-8"
	default:
		fail(w, 400, "unknown format %q (use puz, ipuz or txt)", format)
		return
	}
	if err != nil {
		fail(w, 400, "%v", err)
		return
	}
	w.Header().Set("Content-Type", ctype)
	w.Write(body)
}

// DecodeAny reads a .puz, .ipuz/.json or text grid, chosen by name and content.
func DecodeAny(name string, data []byte) (*puz.Puzzle, error) {
	ext := strings.ToLower(path.Ext(name))
	switch {
	case ext == ".puz" || strings.Contains(string(data[:min(len(data), 64)]), "ACROSS&DOWN"):
		return puz.UnmarshalPuz(data)
	case ext == ".ipuz" || ext == ".json" || strings.HasPrefix(strings.TrimSpace(string(data)), "{"):
		return puz.UnmarshalIpuz(data)
	default:
		g, err := grid.Parse(string(data))
		if err != nil {
			return nil, err
		}
		return &puz.Puzzle{Grid: g}, nil
	}
}

func (s *Server) importFile(w http.ResponseWriter, r *http.Request) {
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxBody))
	if err != nil {
		fail(w, http.StatusRequestEntityTooLarge, "file too large (max %d bytes)", maxBody)
		return
	}
	if len(data) == 0 {
		fail(w, 400, "empty file")
		return
	}
	p, err := DecodeAny(r.URL.Query().Get("name"), data)
	if err != nil {
		fail(w, 400, "%v", err)
		return
	}
	if p.Clues == nil {
		p.Clues = []string{}
	}
	writeJSON(w, 200, map[string]any{"grid": p.Grid.String(), "clues": p.Clues, "title": p.Title, "author": p.Author})
}

// GenRequest builds a generator request (for the CLI).
func GenRequest(w, h, blocks, maxRun int, seed int64, minScore int, screen bool) genReq {
	return genReq{Width: w, Height: h, Blocks: blocks, MaxRun: maxRun, Seed: seed, MinScore: minScore, Screen: &screen}
}
