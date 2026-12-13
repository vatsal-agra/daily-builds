// Package server is Viaduct's web studio: a JSON API around the parser,
// placer, router, DRC and Gerber writer, plus a single-page UI.
package server

import (
	"archive/zip"
	"bytes"
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"viaduct"
	"viaduct/board"
	"viaduct/drc"
	"viaduct/gerber"
	"viaduct/place"
	"viaduct/route"
)

//go:embed index.html
var indexHTML []byte

const maxBody = 1 << 20

// Server handles HTTP requests. Routing jobs are CPU-heavy, so at most
// `slots` run at once; others wait up to the request deadline.
type Server struct {
	slots   chan struct{}
	timeout time.Duration
}

// New returns a server allowing `parallel` concurrent routing jobs.
func New(parallel int, timeout time.Duration) *Server {
	if parallel < 1 {
		parallel = 1
	}
	return &Server{slots: make(chan struct{}, parallel), timeout: timeout}
}

// Handler returns the HTTP handler.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/", s.index)
	mux.HandleFunc("/api/examples", s.examples)
	mux.HandleFunc("/api/route", s.route)
	mux.HandleFunc("/api/gerber", s.gerber)
	return mux
}

func (s *Server) index(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path != "/" {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Write(indexHTML)
}

func (s *Server) examples(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, viaduct.Examples())
}

// RouteRequest is the body of POST /api/route.
type RouteRequest struct {
	Text       string `json:"text"`
	Iters      int    `json:"iters"`
	Sequential bool   `json:"sequential"`
	Place      bool   `json:"place"`
	Seed       int64  `json:"seed"`
	Refine     *bool  `json:"refine"`
}

type jPad struct {
	Name  string  `json:"name"`
	X     float64 `json:"x"`
	Y     float64 `json:"y"`
	W     float64 `json:"w"`
	H     float64 `json:"h"`
	Shape string  `json:"shape"`
	Drill float64 `json:"drill"`
	Net   int     `json:"net"`
}
type jTrack struct {
	L   int        `json:"l"`
	A   [2]float64 `json:"a"`
	B   [2]float64 `json:"b"`
	W   float64    `json:"w"`
	Net int        `json:"net"`
}
type jVia struct {
	X     float64 `json:"x"`
	Y     float64 `json:"y"`
	D     float64 `json:"d"`
	Drill float64 `json:"drill"`
	Net   int     `json:"net"`
}
type jPart struct {
	Ref string     `json:"ref"`
	Min [2]float64 `json:"min"`
	Max [2]float64 `json:"max"`
}

// RouteResponse is the JSON answer.
type RouteResponse struct {
	Error     string            `json:"error,omitempty"`
	W         float64           `json:"w"`
	H         float64           `json:"h"`
	Layers    int               `json:"layers"`
	Nets      []string          `json:"nets"`
	Pads      []jPad            `json:"pads"`
	Tracks    []jTrack          `json:"tracks"`
	Vias      []jVia            `json:"vias"`
	Parts     []jPart           `json:"parts"`
	Routed    int               `json:"routed"`
	Failed    map[string]string `json:"failed"`
	Iters     []route.IterStat  `json:"iters"`
	Converged bool              `json:"converged"`
	Refined   string            `json:"refined"`
	Grid      [3]int            `json:"grid"`
	Pitch     float64           `json:"pitch"`
	Wire      float64           `json:"wire"`
	Millis    float64           `json:"millis"`
	DRC       *drc.Report       `json:"drc"`
	Placement *place.Result     `json:"placement,omitempty"`
	RoutedVd  string            `json:"routedVd"`
}

func (s *Server) acquire(ctx context.Context) error {
	select {
	case s.slots <- struct{}{}:
		return nil
	case <-ctx.Done():
		return errors.New("server busy, try again")
	}
}

func (s *Server) release() { <-s.slots }

func decode(w http.ResponseWriter, r *http.Request) (*RouteRequest, *board.Board, int, error) {
	if r.Method != http.MethodPost {
		return nil, nil, http.StatusMethodNotAllowed, errors.New("POST required")
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxBody))
	if err != nil {
		return nil, nil, http.StatusRequestEntityTooLarge, fmt.Errorf("request too large (limit %d bytes)", maxBody)
	}
	var req RouteRequest
	if err := json.Unmarshal(body, &req); err != nil {
		return nil, nil, http.StatusBadRequest, fmt.Errorf("bad JSON: %v", err)
	}
	if strings.TrimSpace(req.Text) == "" {
		return nil, nil, http.StatusBadRequest, errors.New("the board is empty: start with 'board <width> <height>' or load an example")
	}
	if req.Iters == 0 {
		req.Iters = 50
	}
	if req.Iters < 1 || req.Iters > 500 {
		return nil, nil, http.StatusBadRequest, errors.New("iterations must be 1..500")
	}
	b, err := board.Parse(strings.NewReader(req.Text))
	if err != nil {
		return &req, nil, http.StatusUnprocessableEntity, err
	}
	return &req, b, 0, nil
}

// run places (optionally) and routes a request's board.
func (s *Server) run(ctx context.Context, req *RouteRequest, b *board.Board) (*route.Result, *place.Result, error) {
	var pres *place.Result
	if req.Place {
		opt := place.DefaultOptions()
		if req.Seed != 0 {
			opt.Seed = req.Seed
		}
		var err error
		pres, err = place.Place(b, opt)
		if err != nil {
			return nil, pres, err
		}
	}
	opt := route.DefaultOptions()
	opt.MaxIters = req.Iters
	opt.Negotiate = !req.Sequential
	if req.Refine != nil {
		opt.Refine = *req.Refine
	}
	if dl, ok := ctx.Deadline(); ok {
		opt.TimeLimit = max(time.Until(dl)*3/4, 500*time.Millisecond)
	}
	res, err := route.Route(b, opt)
	return res, pres, err
}

func (s *Server) route(w http.ResponseWriter, r *http.Request) {
	req, b, code, err := decode(w, r)
	if err != nil {
		writeJSON(w, code, RouteResponse{Error: err.Error()})
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), s.timeout)
	defer cancel()
	if err := s.acquire(ctx); err != nil {
		writeJSON(w, http.StatusServiceUnavailable, RouteResponse{Error: err.Error()})
		return
	}
	defer s.release()
	res, pres, err := s.run(ctx, req, b)
	if err != nil {
		writeJSON(w, http.StatusUnprocessableEntity, RouteResponse{Error: err.Error(), Placement: pres})
		return
	}
	writeJSON(w, http.StatusOK, toResponse(res, pres))
}

func toResponse(res *route.Result, pres *place.Result) RouteResponse {
	b := res.Board
	out := RouteResponse{W: b.W, H: b.H, Layers: b.Layers, Routed: len(res.Routed), Failed: map[string]string{},
		Iters: res.Iters, Converged: res.Converged, Refined: res.Refined, Grid: [3]int{res.Grid.W, res.Grid.H, res.Grid.L},
		Pitch: res.Grid.Pitch, Millis: float64(res.Elapsed.Microseconds()) / 1000, Placement: pres,
		Pads: []jPad{}, Tracks: []jTrack{}, Vias: []jVia{}, Parts: []jPart{}, Nets: []string{}}
	if out.Iters == nil {
		out.Iters = []route.IterStat{}
	}
	for _, n := range b.Nets {
		out.Nets = append(out.Nets, n.Name)
	}
	for _, p := range b.Pads {
		out.Pads = append(out.Pads, jPad{Name: p.Name(), X: p.Pos.X, Y: p.Pos.Y, W: p.W, H: p.H, Shape: p.Def.Shape.String(), Drill: p.Def.Drill, Net: p.Net})
	}
	for _, t := range b.Tracks {
		out.Tracks = append(out.Tracks, jTrack{L: t.Layer, A: [2]float64{t.A.X, t.A.Y}, B: [2]float64{t.B.X, t.B.Y}, W: t.Width, Net: t.Net})
	}
	for _, v := range b.Vias {
		out.Vias = append(out.Vias, jVia{X: v.Pos.X, Y: v.Pos.Y, D: v.Dia, Drill: v.Drill, Net: v.Net})
	}
	for _, pt := range b.Parts {
		mn, mx := pt.Courtyard(0.3)
		out.Parts = append(out.Parts, jPart{Ref: pt.Ref, Min: [2]float64{mn.X, mn.Y}, Max: [2]float64{mx.X, mx.Y}})
	}
	for _, n := range res.Failed {
		out.Failed[b.Nets[n].Name] = res.Reasons[n]
	}
	out.Wire = b.CopperStats().Wirelength
	out.DRC = drc.Check(b)
	var sb strings.Builder
	board.Write(&sb, b)
	out.RoutedVd = sb.String()
	return out
}

// gerber routes the board and returns a zip of Gerber + drill files.
func (s *Server) gerber(w http.ResponseWriter, r *http.Request) {
	req, b, code, err := decode(w, r)
	if err != nil {
		http.Error(w, err.Error(), code)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), s.timeout)
	defer cancel()
	if err := s.acquire(ctx); err != nil {
		http.Error(w, err.Error(), http.StatusServiceUnavailable)
		return
	}
	defer s.release()
	res, _, err := s.run(ctx, req, b)
	if err != nil {
		http.Error(w, err.Error(), http.StatusUnprocessableEntity)
		return
	}
	dir, err := os.MkdirTemp("", "viaduct-gerber-")
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	defer os.RemoveAll(dir)
	files, err := gerber.Write(res.Board, dir, "board")
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for _, f := range append(append([]string{}, files.Copper...), files.Outline, files.Drill) {
		data, err := os.ReadFile(f)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		fw, _ := zw.Create(filepath.Base(f))
		fw.Write(data)
	}
	zw.Close()
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", `attachment; filename="viaduct-gerber.zip"`)
	w.Write(buf.Bytes())
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(v)
}
