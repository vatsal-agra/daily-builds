// Package server exposes Gridwright over HTTP: a JSON API plus the embedded
// single-page construction studio.
package server

import (
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net/http"
	"runtime"
	"strconv"
	"time"

	"gridwright/fill"
	"gridwright/grid"
	"gridwright/wordlist"
)

//go:embed static
var static embed.FS

// fillList is the wordlist type the fill engine takes.
type fillList = *wordlist.List

// Server holds the shared, read-only wordlist.
type Server struct {
	WL      *wordlist.List
	WLName  string
	MaxFill time.Duration
	mux     *http.ServeMux
	slots   chan struct{} // limits concurrent CPU-heavy searches
}

// acquire waits (up to 5 s) for a search slot; false means the server is busy.
func (s *Server) acquire(r *http.Request) bool {
	t := time.NewTimer(5 * time.Second)
	defer t.Stop()
	select {
	case s.slots <- struct{}{}:
		return true
	case <-r.Context().Done():
		return false
	case <-t.C:
		return false
	}
}

func (s *Server) release() { <-s.slots }

// New builds the HTTP handler.
func New(wl *wordlist.List, name string) *Server {
	s := &Server{WL: wl, WLName: name, MaxFill: 60 * time.Second, mux: http.NewServeMux(),
		slots: make(chan struct{}, max(1, runtime.NumCPU()))}
	sub, _ := fs.Sub(static, "static")
	s.mux.Handle("GET /", http.FileServer(http.FS(sub)))
	s.mux.HandleFunc("GET /api/info", s.info)
	s.mux.HandleFunc("GET /api/match", s.match)
	s.mux.HandleFunc("POST /api/check", s.check)
	s.mux.HandleFunc("POST /api/candidates", s.candidates)
	s.mux.HandleFunc("POST /api/fill", s.fill)
	s.registerExtras()
	return s
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("X-Content-Type-Options", "nosniff")
	s.mux.ServeHTTP(w, r)
}

type apiError struct {
	Error string `json:"error"`
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	if err := json.NewEncoder(w).Encode(v); err != nil {
		log.Printf("encode: %v", err)
	}
}

func fail(w http.ResponseWriter, code int, format string, a ...any) {
	writeJSON(w, code, apiError{fmt.Sprintf(format, a...)})
}

const maxBody = 1 << 20

func decode(w http.ResponseWriter, r *http.Request, v any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, maxBody)
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		var mbe *http.MaxBytesError
		if errors.As(err, &mbe) {
			fail(w, http.StatusRequestEntityTooLarge, "request body larger than %d bytes", maxBody)
		} else if errors.Is(err, io.EOF) {
			fail(w, http.StatusBadRequest, "empty request body")
		} else {
			fail(w, http.StatusBadRequest, "bad JSON: %v", err)
		}
		return false
	}
	return true
}

// gridReq is the common request shape.
type gridReq struct {
	Grid      string `json:"grid"`
	Symmetry  *bool  `json:"symmetry,omitempty"`
	MinScore  int    `json:"minScore,omitempty"`
	Slot      int    `json:"slot,omitempty"`
	Limit     int    `json:"limit,omitempty"`
	TimeoutMs int    `json:"timeoutMs,omitempty"`
	Seed      int64  `json:"seed,omitempty"`
	Only      []int  `json:"only,omitempty"`
}

func (s *Server) parseGrid(w http.ResponseWriter, req *gridReq) *grid.Grid {
	g, err := grid.Parse(req.Grid)
	if err != nil {
		fail(w, http.StatusBadRequest, "grid: %v", err)
		return nil
	}
	if req.MinScore < 0 || req.MinScore > 100 {
		fail(w, http.StatusBadRequest, "minScore must be 0..100")
		return nil
	}
	return g
}

func (s *Server) info(w http.ResponseWriter, r *http.Request) {
	counts := map[int]int{}
	for n := 0; n <= wordlist.MaxLen; n++ {
		if b := s.WL.Bucket(n); b != nil {
			counts[n] = len(b.Words)
		}
	}
	writeJSON(w, 200, map[string]any{"wordlist": s.WLName, "words": s.WL.Count, "byLength": counts})
}

func (s *Server) match(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	min, _ := strconv.Atoi(q.Get("min"))
	limit, err := strconv.Atoi(q.Get("limit"))
	if err != nil || limit <= 0 || limit > 1000 {
		limit = 100
	}
	words, total, err := s.WL.Match(q.Get("pattern"), min, limit)
	if err != nil {
		fail(w, 400, "%v", err)
		return
	}
	if words == nil {
		words = []wordlist.Word{}
	}
	writeJSON(w, 200, map[string]any{"total": total, "words": words})
}

type layoutJSON struct {
	Numbers []int       `json:"numbers"`
	Slots   []grid.Slot `json:"slots"`
	Report  grid.Report `json:"report"`
	Grid    string      `json:"grid"`
	Width   int         `json:"width"`
	Height  int         `json:"height"`
}

func layoutOf(g *grid.Grid, rules grid.Rules) layoutJSON {
	L := g.Layout()
	rep := g.Check(rules)
	if rep.Issues == nil {
		rep.Issues = []grid.Issue{}
	}
	slots := L.Slots
	if slots == nil {
		slots = []grid.Slot{}
	}
	return layoutJSON{Numbers: L.Numbers, Slots: slots, Report: rep, Grid: g.String(), Width: g.W, Height: g.H}
}

func rulesOf(req gridReq) grid.Rules {
	r := grid.DefaultRules
	if req.Symmetry != nil {
		r.Symmetry = *req.Symmetry
	}
	return r
}

func (s *Server) check(w http.ResponseWriter, r *http.Request) {
	var req gridReq
	if !decode(w, r, &req) {
		return
	}
	g := s.parseGrid(w, &req)
	if g == nil {
		return
	}
	writeJSON(w, 200, layoutOf(g, rulesOf(req)))
}

func (s *Server) candidates(w http.ResponseWriter, r *http.Request) {
	var req gridReq
	if !decode(w, r, &req) {
		return
	}
	g := s.parseGrid(w, &req)
	if g == nil {
		return
	}
	if req.Limit <= 0 || req.Limit > 500 {
		req.Limit = 150
	}
	rep, err := fill.Candidates(g, s.WL, req.Slot, fill.Options{MinScore: req.MinScore}, req.Limit)
	if err != nil {
		fail(w, 400, "%v", err)
		return
	}
	writeJSON(w, 200, rep)
}

func (s *Server) fill(w http.ResponseWriter, r *http.Request) {
	var req gridReq
	if !decode(w, r, &req) {
		return
	}
	g := s.parseGrid(w, &req)
	if g == nil {
		return
	}
	timeout := time.Duration(req.TimeoutMs) * time.Millisecond
	if timeout <= 0 || timeout > s.MaxFill {
		timeout = 20 * time.Second
		if req.TimeoutMs > 0 {
			timeout = s.MaxFill
		}
	}
	if !s.acquire(r) {
		fail(w, http.StatusServiceUnavailable, "server is busy with other fills; try again shortly")
		return
	}
	defer s.release()
	res, err := fill.Fill(g, s.WL, fill.Options{MinScore: req.MinScore, Timeout: timeout, Seed: req.Seed, Only: req.Only, Cancel: r.Context().Done()})
	if err != nil {
		fail(w, 400, "%v", err)
		return
	}
	writeJSON(w, 200, map[string]any{"result": res, "layout": layoutOf(res.Grid, rulesOf(req))})
}
