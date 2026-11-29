package main

import (
	"embed"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	"hashlife/life"
)

//go:embed web
var webFS embed.FS

// app is the state behind the browser viewer: one shared universe.
type app struct {
	mu sync.Mutex
	u  *life.Universe
}

func cmdServe(args []string, out io.Writer) error {
	fs2 := flag.NewFlagSet("serve", flag.ContinueOnError)
	fs2.SetOutput(io.Discard)
	addr := fs2.String("addr", "127.0.0.1:8080", "listen address")
	if err := fs2.Parse(args); err != nil {
		return err
	}
	ln, err := net.Listen("tcp", *addr)
	if err != nil {
		return err
	}
	a, err := newApp()
	if err != nil {
		return err
	}
	fmt.Fprintf(out, "hashlife viewer on http://%s\n", ln.Addr())
	srv := &http.Server{Handler: a.routes(), ReadHeaderTimeout: 5 * time.Second}
	return srv.Serve(ln)
}

func newApp() (*app, error) {
	u, err := life.New(life.Conway)
	if err != nil {
		return nil, err
	}
	a := &app{u: u}
	p, _ := life.ParseRLE(life.Library["gun"])
	if err := u.Load(p, 0, 0); err != nil {
		return nil, err
	}
	return a, nil
}

func (a *app) routes() http.Handler {
	mux := http.NewServeMux()
	sub, _ := fs.Sub(webFS, "web")
	mux.Handle("/", http.FileServer(http.FS(sub)))
	mux.HandleFunc("/api/state", a.wrap(a.state))
	mux.HandleFunc("/api/library", a.wrap(a.library))
	mux.HandleFunc("/api/load", a.wrap(a.load))
	mux.HandleFunc("/api/step", a.wrap(a.step))
	mux.HandleFunc("/api/view", a.wrap(a.view))
	mux.HandleFunc("/api/toggle", a.wrap(a.toggle))
	mux.HandleFunc("/api/export", a.wrap(a.export))
	mux.HandleFunc("/api/detect", a.wrap(a.detect))
	return mux
}

type apiErr struct {
	code int
	msg  string
}

func (e apiErr) Error() string { return e.msg }

func bad(format string, args ...any) error { return apiErr{400, fmt.Sprintf(format, args...)} }

// wrap serialises access, bounds request bodies and renders JSON or errors.
func (a *app) wrap(h func(r *http.Request) (any, error)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		r.Body = http.MaxBytesReader(w, r.Body, 8<<20)
		a.mu.Lock()
		v, err := h(r)
		a.mu.Unlock()
		w.Header().Set("Cache-Control", "no-store")
		if err != nil {
			code := 500
			if ae, ok := err.(apiErr); ok {
				code = ae.code
			}
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(code)
			json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
			return
		}
		if s, ok := v.(rawText); ok {
			w.Header().Set("Content-Type", "text/plain; charset=utf-8")
			io.WriteString(w, string(s))
			return
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(v)
	}
}

type rawText string

type stateDTO struct {
	Gen        string    `json:"gen"` // string: may exceed 2^53
	Population string    `json:"population"`
	Rule       string    `json:"rule"`
	BBox       *[4]int64 `json:"bbox"`
	Nodes      int       `json:"nodes"`
	Memoized   int       `json:"memoized"`
	Level      int       `json:"level"`
}

func (a *app) snapshot() stateDTO {
	s := a.u.Stats()
	d := stateDTO{Gen: fmt.Sprint(s.Gen), Population: fmt.Sprint(s.Population), Rule: a.u.Rule().String(),
		Nodes: s.Nodes, Memoized: s.Memoized, Level: s.Level}
	if x0, y0, x1, y1, ok := a.u.BBox(); ok {
		d.BBox = &[4]int64{x0, y0, x1, y1}
	}
	return d
}

func (a *app) state(r *http.Request) (any, error) { return a.snapshot(), nil }

func (a *app) library(r *http.Request) (any, error) { return life.LibraryNames(), nil }

func readJSON(r *http.Request, v any) error {
	if r.Method != http.MethodPost {
		return apiErr{405, "POST required"}
	}
	dec := json.NewDecoder(r.Body)
	if err := dec.Decode(v); err != nil {
		return bad("invalid JSON body: %v", err)
	}
	return nil
}

func (a *app) load(r *http.Request) (any, error) {
	var req struct {
		Name string `json:"name"`
		RLE  string `json:"rle"`
		Rule string `json:"rule"`
	}
	if err := readJSON(r, &req); err != nil {
		return nil, err
	}
	txt := req.RLE
	if req.Name != "" {
		t, ok := life.Library[req.Name]
		if !ok {
			return nil, bad("unknown pattern %q", req.Name)
		}
		txt = t
	}
	var p *life.Pattern
	if strings.TrimSpace(txt) == "" && req.Name == "" && req.RLE == "" {
		p = &life.Pattern{Rule: life.Conway} // clear
	} else {
		var err error
		if p, err = life.ParseRLE(txt); err != nil {
			return nil, bad("%v", err)
		}
	}
	rule := p.Rule
	if req.Rule != "" {
		var err error
		if rule, err = life.ParseRule(req.Rule); err != nil {
			return nil, bad("%v", err)
		}
	}
	u, err := life.New(rule)
	if err != nil {
		return nil, bad("%v", err)
	}
	if err := u.Load(p, 0, 0); err != nil {
		return nil, bad("%v", err)
	}
	a.u = u
	return a.snapshot(), nil
}

func (a *app) step(r *http.Request) (any, error) {
	var req struct {
		N string `json:"n"`
	}
	if err := readJSON(r, &req); err != nil {
		return nil, err
	}
	n, err := parseGens(req.N)
	if err != nil {
		return nil, bad("%v", err)
	}
	t0 := time.Now()
	if err := a.u.Advance(n); err != nil {
		return nil, bad("%v", err)
	}
	s := a.snapshot()
	return map[string]any{"state": s, "ms": float64(time.Since(t0).Microseconds()) / 1000}, nil
}

func (a *app) view(r *http.Request) (any, error) {
	q := r.URL.Query()
	var x0, y0 int64
	var cols, rows, z int
	if _, err := fmt.Sscan(q.Get("x"), &x0); err != nil {
		return nil, bad("bad x")
	}
	if _, err := fmt.Sscan(q.Get("y"), &y0); err != nil {
		return nil, bad("bad y")
	}
	if _, err := fmt.Sscan(q.Get("cols"), &cols); err != nil {
		return nil, bad("bad cols")
	}
	if _, err := fmt.Sscan(q.Get("rows"), &rows); err != nil {
		return nil, bad("bad rows")
	}
	if _, err := fmt.Sscan(q.Get("z"), &z); err != nil {
		return nil, bad("bad z")
	}
	if cols < 1 || rows < 1 || cols > 2500 || rows > 2500 {
		return nil, bad("view must be 1..2500 blocks per side")
	}
	data, err := a.u.Sample(x0, y0, cols, rows, z)
	if err != nil {
		return nil, bad("%v", err)
	}
	// Sparse triples [col,row,count] keep payloads small for mostly empty space.
	trip := make([][3]uint64, 0, 1024)
	for i, v := range data {
		if v != 0 {
			trip = append(trip, [3]uint64{uint64(i % cols), uint64(i / cols), v})
		}
	}
	return map[string]any{"blocks": trip, "block": int64(1) << uint(z)}, nil
}

func (a *app) toggle(r *http.Request) (any, error) {
	var req struct {
		X, Y int64
	}
	if err := readJSON(r, &req); err != nil {
		return nil, err
	}
	if err := a.u.Set(req.X, req.Y, !a.u.Get(req.X, req.Y)); err != nil {
		return nil, bad("%v", err)
	}
	return a.snapshot(), nil
}

func (a *app) export(r *http.Request) (any, error) {
	cells, err := a.u.Cells(0)
	if err != nil {
		return nil, bad("%v", err)
	}
	return rawText(life.FormatRLE(cells, a.u.Rule(), "exported by hashlife")), nil
}

func (a *app) detect(r *http.Request) (any, error) {
	cells, err := a.u.Cells(100_000)
	if err != nil {
		return nil, bad("%v", err)
	}
	b, err := life.Detect(a.u.Rule(), cells, 2000)
	if err != nil {
		return nil, bad("%v", err)
	}
	return map[string]any{"text": b.String(), "kind": b.Kind}, nil
}
