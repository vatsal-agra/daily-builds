package main

import (
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"math/rand"
	"net"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"bombe/attack"
	"bombe/bombe"
	"bombe/enigma"
	"bombe/menu"
	"bombe/web"
)

func cmdServe(args []string, w io.Writer) error {
	fsf := flag.NewFlagSet("serve", flag.ContinueOnError)
	addr := fsf.String("addr", "127.0.0.1:8941", "listen address")
	if err := fsf.Parse(args); err != nil {
		return err
	}
	ln, err := net.Listen("tcp", *addr)
	if err != nil {
		return err
	}
	fmt.Fprintf(w, "Bombe lab UI on http://%s/  (Ctrl-C to stop)\n", ln.Addr())
	return http.Serve(ln, newServer())
}

// ---- API types -------------------------------------------------------------

type keyJSON struct {
	Reflector string `json:"reflector"`
	Rotors    string `json:"rotors"`
	Rings     string `json:"rings"`
	Pos       string `json:"pos"`
	Plug      string `json:"plug"`
}

func (k keyJSON) parse() (enigma.Key, error) {
	return enigma.ParseKey(k.Reflector, k.Rotors, k.Rings, k.Pos, k.Plug)
}

func keyToJSON(k enigma.Key) keyJSON {
	l := func(g int, a [3]int) string {
		s := ""
		if k.Greek != "" {
			s += letter(g)
		}
		for _, x := range a {
			s += letter(x)
		}
		return s
	}
	rot := strings.Join(k.Rotors[:], "-")
	if k.Greek != "" {
		rot = k.Greek + "-" + rot
	}
	return keyJSON{Reflector: k.Reflector, Rotors: rot, Rings: l(k.GreekRing, k.Rings), Pos: l(k.GreekPos, k.Positions), Plug: k.Plugboard.String()}
}

type job struct {
	ID       int64          `json:"id"`
	Kind     string         `json:"kind"`
	Stage    string         `json:"stage"`
	Done     int64          `json:"done"`
	Total    int64          `json:"total"`
	Log      []string       `json:"log"`
	Finished bool           `json:"finished"`
	Error    string         `json:"error,omitempty"`
	Result   map[string]any `json:"result,omitempty"`
	cancel   atomic.Bool
	started  time.Time
}

type server struct {
	mu     sync.Mutex
	jobs   map[int64]*job
	nextID int64
	busy   *job
	mux    *http.ServeMux
}

func newServer() *server {
	s := &server{jobs: map[int64]*job{}, mux: http.NewServeMux()}
	static, _ := fs.Sub(web.Static, "static")
	s.mux.Handle("/", http.FileServer(http.FS(static)))
	s.mux.HandleFunc("/api/encrypt", s.handleEncrypt)
	s.mux.HandleFunc("/api/drag", s.handleDrag)
	s.mux.HandleFunc("/api/random", s.handleRandom)
	s.mux.HandleFunc("/api/break", s.handleBreak)
	s.mux.HandleFunc("/api/solve", s.handleSolve)
	s.mux.HandleFunc("/api/jobs/", s.handleJob)
	return s
}

func (s *server) ServeHTTP(w http.ResponseWriter, r *http.Request) { s.mux.ServeHTTP(w, r) }

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(v)
}

func fail(w http.ResponseWriter, code int, err error) {
	writeJSON(w, code, map[string]string{"error": err.Error()})
}

func decode(w http.ResponseWriter, r *http.Request, v any) bool {
	if r.Method != http.MethodPost {
		fail(w, http.StatusMethodNotAllowed, errors.New("POST required"))
		return false
	}
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20))
	if err := dec.Decode(v); err != nil {
		fail(w, http.StatusBadRequest, fmt.Errorf("bad JSON: %v", err))
		return false
	}
	return true
}

// /api/encrypt: {key, text} -> {output, positions (window letters after each key)}
func (s *server) handleEncrypt(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Key  keyJSON `json:"key"`
		Text string  `json:"text"`
	}
	if !decode(w, r, &req) {
		return
	}
	k, err := req.Key.parse()
	if err != nil {
		fail(w, http.StatusBadRequest, err)
		return
	}
	text := enigma.Clean(req.Text)
	if len(text) > 20000 {
		fail(w, http.StatusBadRequest, errors.New("text too long (max 20000 letters)"))
		return
	}
	m := enigma.MustNew(k)
	out := make([]byte, len(text))
	pos := make([]string, len(text))
	for i := 0; i < len(text); i++ {
		out[i] = byte('A' + m.PressKey(int(text[i]-'A')))
		p := m.Positions()
		pos[i] = letter(p[0]) + letter(p[1]) + letter(p[2])
	}
	p := m.Positions()
	writeJSON(w, 200, map[string]any{"input": text, "output": string(out), "positions": pos,
		"final": letter(p[0]) + letter(p[1]) + letter(p[2])})
}

func menuJSON(m menu.Menu) map[string]any {
	edges := make([]map[string]any, len(m.Edges))
	for i, e := range m.Edges {
		edges[i] = map[string]any{"a": letter(e.A), "b": letter(e.B), "offset": e.Offset}
	}
	return map[string]any{"cribPos": m.CribPos, "start": m.Start, "len": m.Len, "edges": edges,
		"test": letter(m.TestLetter), "letters": m.Letters, "components": m.Components,
		"loops": m.Loops, "testLoops": m.TestLoops, "strength": m.Strength(), "estStops": m.EstStops}
}

// /api/drag: {cipher, crib, maxLen} -> {positions:[{pos, menu}], total}
func (s *server) handleDrag(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Cipher string `json:"cipher"`
		Crib   string `json:"crib"`
		MaxLen int    `json:"maxLen"`
	}
	if !decode(w, r, &req) {
		return
	}
	ct, crib := menu.Clean(req.Cipher), menu.Clean(req.Crib)
	if crib == "" || ct == "" {
		fail(w, http.StatusBadRequest, errors.New("ciphertext and crib must both contain letters"))
		return
	}
	if len(crib) > len(ct) {
		fail(w, http.StatusBadRequest, fmt.Errorf("crib (%d letters) is longer than the ciphertext (%d)", len(crib), len(ct)))
		return
	}
	if req.MaxLen <= 0 {
		req.MaxLen = 20
	}
	var out []map[string]any
	cands := menu.Drag(ct, crib, req.MaxLen)
	for _, c := range cands {
		out = append(out, map[string]any{"pos": c.Pos, "menu": menuJSON(c.Menu)})
	}
	writeJSON(w, 200, map[string]any{"cipher": ct, "crib": crib, "positions": out, "total": len(ct) - len(crib) + 1})
}

// /api/random: a fresh demo message under a random key.
func (s *server) handleRandom(w http.ResponseWriter, r *http.Request) {
	rng := rand.New(rand.NewSource(time.Now().UnixNano()))
	if r.URL.Query().Get("long") != "" {
		// ciphertext-only demo: a long message and few cables, the regime
		// in which a cribless attack is realistic
		k := randomArmyKey(rng, 6)
		plain := enigma.Clean(longMessages[rng.Intn(len(longMessages))])
		writeJSON(w, 200, map[string]any{"key": keyToJSON(k), "plain": plain, "cipher": enigma.MustNew(k).Encrypt(plain)})
		return
	}
	k := randomArmyKey(rng, 10)
	plain := enigma.Clean(demoMessages[rng.Intn(len(demoMessages))])
	writeJSON(w, 200, map[string]any{"key": keyToJSON(k), "plain": plain, "cipher": enigma.MustNew(k).Encrypt(plain), "crib": plain[:20], "cribPos": 0})
}

func (s *server) start(kind string, run func(j *job) (map[string]any, error)) (*job, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.busy != nil && !s.busy.Finished {
		return nil, errors.New("another job is running — cancel it or wait")
	}
	s.nextID++
	j := &job{ID: s.nextID, Kind: kind, started: time.Now(), Stage: "starting"}
	s.jobs[j.ID] = j
	s.busy = j
	// forget old finished jobs
	for id, o := range s.jobs {
		if o.Finished && time.Since(o.started) > time.Hour {
			delete(s.jobs, id)
		}
	}
	go func() {
		res, err := run(j)
		s.mu.Lock()
		defer s.mu.Unlock()
		j.Finished = true
		j.Result = res
		if err != nil {
			j.Error = err.Error()
		}
	}()
	return j, nil
}

func (s *server) logf(j *job, f string, a ...any) {
	s.mu.Lock()
	j.Log = append(j.Log, fmt.Sprintf(f, a...))
	s.mu.Unlock()
}

func (s *server) progress(j *job, stage string, done, total int64) {
	s.mu.Lock()
	j.Stage, j.Done, j.Total = stage, done, total
	s.mu.Unlock()
}

// /api/break: {cipher, crib, cribPos (-1 drag), orders ("army"|list), reflectors, turnover}
func (s *server) handleBreak(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Cipher     string `json:"cipher"`
		Crib       string `json:"crib"`
		CribPos    *int   `json:"cribPos"`
		Orders     string `json:"orders"`
		Reflectors string `json:"reflectors"`
		NoTurnover bool   `json:"noTurnover"`
	}
	if !decode(w, r, &req) {
		return
	}
	ct, crib := menu.Clean(req.Cipher), menu.Clean(req.Crib)
	if len(crib) < 2 || ct == "" {
		fail(w, http.StatusBadRequest, errors.New("need a ciphertext and a crib of at least 2 letters"))
		return
	}
	pos := -1
	if req.CribPos != nil {
		pos = *req.CribPos
	}
	if req.Orders == "" {
		req.Orders = "army"
	}
	if req.Reflectors == "" {
		req.Reflectors = "B"
	}
	f := false
	b := bombeArgs{orders: &req.Orders, refl: &req.Reflectors, greek: new(string), noTurn: &req.NoTurnover, noDiag: &f, double: &f, workers: new(int), quiet: new(bool)}
	*b.quiet = true
	cfg, err := b.config(io.Discard)
	if err != nil {
		fail(w, http.StatusBadRequest, err)
		return
	}
	j, err := s.start("break", func(j *job) (map[string]any, error) {
		cfg.Cancel = &j.cancel
		cfg.Progress = func(d, t int64) { s.progress(j, "bombe", d, t) }
		rep, err := bombe.Break(ct, crib, bombe.BreakOptions{Config: cfg, CribPos: pos, Log: func(l string) { s.logf(j, "%s", l) }})
		res := map[string]any{"checked": rep.Checked, "survivors": rep.Survivors, "elapsed": rep.Elapsed.Seconds(), "passes": rep.Passes}
		var runs []map[string]any
		for _, r := range rep.Runs {
			runs = append(runs, map[string]any{"menu": menuJSON(r.Menu), "tested": r.Tested, "rawStops": r.RawStops, "stops": len(r.Stops), "seconds": r.Elapsed.Seconds()})
		}
		res["runs"] = runs
		if err != nil {
			return res, err
		}
		var sols []map[string]any
		for _, sol := range rep.Solutions {
			sols = append(sols, map[string]any{"key": keyToJSON(sol.Key), "keyText": sol.Key.String(), "plaintext": sol.Plaintext,
				"score": sol.Score, "fromCrib": sol.FromCrib, "cribPos": sol.Stop.CribPos, "confident": sol.Confident})
		}
		res["solutions"] = sols
		return res, nil
	})
	if err != nil {
		fail(w, http.StatusConflict, err)
		return
	}
	writeJSON(w, 202, map[string]any{"id": j.ID})
}

// /api/solve: {cipher} ciphertext-only attack.
func (s *server) handleSolve(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Cipher string `json:"cipher"`
	}
	if !decode(w, r, &req) {
		return
	}
	ct := menu.Clean(req.Cipher)
	if len(ct) < attack.MinLength {
		fail(w, http.StatusBadRequest, fmt.Errorf("ciphertext-only attack needs at least %d letters (got %d)", attack.MinLength, len(ct)))
		return
	}
	j, err := s.start("solve", func(j *job) (map[string]any, error) {
		res, err := attack.Solve(ct, attack.Options{Cancel: &j.cancel, Progress: func(st string, d, t int64) { s.progress(j, st, d, t) }})
		if err != nil {
			return nil, err
		}
		return map[string]any{"key": keyToJSON(res.Key), "keyText": res.Key.String(), "plaintext": res.Plaintext,
			"score": res.Score, "ioc": res.IoC, "elapsed": res.Elapsed.Seconds(), "confident": bombe.IsConfident(res.Score, len(res.Plaintext), 0)}, nil
	})
	if err != nil {
		fail(w, http.StatusConflict, err)
		return
	}
	writeJSON(w, 202, map[string]any{"id": j.ID})
}

// /api/jobs/{id}: GET status, DELETE cancel.
func (s *server) handleJob(w http.ResponseWriter, r *http.Request) {
	var id int64
	if _, err := fmt.Sscanf(strings.TrimPrefix(r.URL.Path, "/api/jobs/"), "%d", &id); err != nil {
		fail(w, http.StatusNotFound, errors.New("no such job"))
		return
	}
	s.mu.Lock()
	j, ok := s.jobs[id]
	s.mu.Unlock()
	if !ok {
		fail(w, http.StatusNotFound, errors.New("no such job"))
		return
	}
	if r.Method == http.MethodDelete {
		j.cancel.Store(true)
		writeJSON(w, 200, map[string]any{"cancelled": true})
		return
	}
	s.mu.Lock()
	snap := map[string]any{"id": j.ID, "kind": j.Kind, "stage": j.Stage, "done": j.Done, "total": j.Total,
		"log": append([]string(nil), j.Log...), "finished": j.Finished, "error": j.Error, "result": j.Result,
		"elapsed": time.Since(j.started).Seconds()}
	s.mu.Unlock()
	writeJSON(w, 200, snap)
}
