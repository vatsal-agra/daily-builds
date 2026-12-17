// Package bombe simulates the Turing–Welchman Bombe: for every wheel order
// and every one of the 17,576 core positions it tests the menu's stecker
// hypothesis by electrical propagation through a 26×26 "wire" matrix, with
// Welchman's diagonal board, and reports the positions where the test
// register is not fully energised ("stops").
package bombe

import (
	"errors"
	"fmt"
	"math/bits"
	"runtime"
	"sort"
	"sync"
	"sync/atomic"
	"time"

	"bombe/enigma"
	"bombe/menu"
)

const full = 1<<26 - 1

// ErrWeakMenu reports a menu that produces too many stops to be useful.
var ErrWeakMenu = errors.New("menu too weak")

// Config controls a Bombe run.
type Config struct {
	Orders     [][3]string // wheel orders to test (default: the 60 Army orders)
	Reflectors []string    // default: just "B"
	Greek      string      // M4: Greek wheel (BETA/GAMMA); requires thin reflectors
	GreekCores []int       // M4: Greek wheel core offsets to try (default all 26)
	Turnover   bool        // also test "middle wheel steps inside the menu" hypotheses (from the fast wheel's notches)
	DoubleStep bool        // also test "...and then double-steps with the left wheel" (needs Turnover)
	OnlyDouble bool        // test only the double-step hypotheses (a second pass after a failed run)
	NoDiagonal bool        // disable Welchman's diagonal board (for experiments)
	Workers    int         // goroutines (default GOMAXPROCS)
	Progress   func(done, total int64)
	Cancel     *atomic.Bool
	MaxStops   int // abort if more raw stops than this (0 = 1000 per 17,576-position block)
}

// Stop is a position where the test register did not fill.
type Stop struct {
	Order     [3]string
	Reflector string
	Greek     string
	GreekCore int
	Core      [3]int // core offsets (window - ring) before the menu's first key press
	Steps     uint32 // key presses (bit s = press s, 1-based) on which the middle wheel steps
	DoubleAt  int    // press on which middle and left double-step (0: none)
	Lit       int    // test-register wires lit by the initial hypothesis
	Stecker   int    // confirmed stecker partner of the test letter
	CribPos   int    // message index of the crib this stop came from
}

// Result summarises a run.
type Result struct {
	Menu        menu.Menu
	Tested      int64 // positions × hypotheses examined
	RawStops    int64 // positions where the test register was not full
	Stops       []Stop
	Elapsed     time.Duration
	Cancelled   bool
	DiagonalOff bool
}

type job struct {
	order [3]string
	refl  string
	greek string
	gcore int
	hyp   hyp
}

// hyp is a wheel-motion hypothesis over the menu window.
type hyp struct {
	steps uint32 // bit s set: the middle wheel steps on key press s (s >= 2)
	dbl   int    // key press on which the middle wheel double-steps, carrying the left (0: none)
}

// shift returns how far the left and middle wheels have moved (relative to
// the core offsets of the hypothesis) after key press st (1-based).
func shift(steps uint32, dbl int, st int) (dl, dm int) {
	dm = bits.OnesCount32(steps & (uint32(1)<<uint(st+1) - 1))
	if dbl > 0 && st >= dbl {
		dm++
		dl++
	}
	return
}

// Run searches every configured wheel order / reflector for the menu.
func Run(m menu.Menu, cfg Config) (Result, error) {
	start := time.Now()
	res := Result{Menu: m, DiagonalOff: cfg.NoDiagonal}
	if len(m.Edges) == 0 {
		return res, errors.New("empty menu")
	}
	if span := m.Edges[len(m.Edges)-1].Offset - m.Start + 1; span > 26 {
		return res, fmt.Errorf("menu spans %d key presses; at most 26 are supported (the wheel-motion model covers one revolution of the fast wheel)", span)
	}
	if len(cfg.Orders) == 0 {
		cfg.Orders = enigma.WheelOrders(enigma.StandardRotors)
	}
	if len(cfg.Reflectors) == 0 {
		if cfg.Greek != "" {
			cfg.Reflectors = []string{"B-THIN"}
		} else {
			cfg.Reflectors = []string{"B"}
		}
	}
	if cfg.Workers <= 0 {
		cfg.Workers = runtime.GOMAXPROCS(0)
	}
	autoLimit := cfg.MaxStops <= 0
	var jobs []job
	for _, o := range cfg.Orders {
		for _, r := range cfg.Reflectors {
			if cfg.Greek == "" {
				jobs = append(jobs, job{order: o, refl: r})
				continue
			}
			gc := cfg.GreekCores
			if len(gc) == 0 {
				for i := 0; i < 26; i++ {
					gc = append(gc, i)
				}
			}
			for _, g := range gc {
				jobs = append(jobs, job{order: o, refl: r, greek: cfg.Greek, gcore: g})
			}
		}
	}
	// validate every job up front so errors surface before work starts
	for _, j := range jobs {
		if _, err := enigma.ReflectorWiring(j.refl, j.greek, j.gcore); err != nil {
			return res, err
		}
		for _, n := range j.order {
			if spec, ok := enigma.Rotors[n]; !ok || spec.Greek {
				return res, fmt.Errorf("unknown wheel %q", n)
			}
		}
		if j.order[0] == j.order[1] || j.order[1] == j.order[2] || j.order[0] == j.order[2] {
			return res, fmt.Errorf("wheel order %v repeats a wheel", j.order)
		}
	}
	// one job per (wheel order, reflector, greek, motion hypothesis) so even
	// a single wheel order keeps every core busy
	var hjobs []job
	for _, j := range jobs {
		hyps := hypotheses(m, enigma.NotchMask(j.order[2]), cfg.Turnover, cfg.DoubleStep, cfg.OnlyDouble)
		for _, k := range hyps {
			j.hyp = k
			hjobs = append(hjobs, j)
		}
	}
	jobs = hjobs
	total := int64(len(jobs)) * 17576
	if autoLimit {
		// A useful menu gives a handful of stops per block; more than 1000
		// per block on average means it cannot discriminate (Bletchley would
		// never have run it).
		cfg.MaxStops = 1000*len(jobs) + 5000
	}
	var done, raw atomic.Int64
	var mu sync.Mutex
	var stops []Stop
	var tooMany atomic.Bool
	ch := make(chan job)
	var wg sync.WaitGroup
	for w := 0; w < cfg.Workers; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			s := newSearcher(m, !cfg.NoDiagonal)
			var table []byte
			var tkey job
			for j := range ch {
				tk := j
				tk.hyp = hyp{}
				if table == nil || tk != tkey {
					refl, _ := enigma.ReflectorWiring(j.refl, j.greek, j.gcore)
					table, _ = enigma.ScramblerTable(j.order, refl)
					tkey = tk
				}
				{
					k := j.hyp
					if (cfg.Cancel != nil && cfg.Cancel.Load()) || tooMany.Load() {
						continue
					}
					found, nraw := s.scan(table, k)
					raw.Add(nraw)
					if raw.Load() > int64(cfg.MaxStops) {
						tooMany.Store(true)
					}
					if len(found) > 0 {
						mu.Lock()
						for _, f := range found {
							f.Order, f.Reflector, f.Greek, f.GreekCore, f.CribPos = j.order, j.refl, j.greek, j.gcore, m.CribPos
							stops = append(stops, f)
						}
						mu.Unlock()
					}
					d := done.Add(17576)
					if cfg.Progress != nil {
						cfg.Progress(d, total)
					}
				}
			}
		}()
	}
	for _, j := range jobs {
		if (cfg.Cancel != nil && cfg.Cancel.Load()) || tooMany.Load() {
			break
		}
		ch <- j
	}
	close(ch)
	wg.Wait()
	res.Tested = done.Load()
	res.RawStops = raw.Load()
	res.Stops = stops
	res.Elapsed = time.Since(start)
	res.Cancelled = cfg.Cancel != nil && cfg.Cancel.Load()
	if tooMany.Load() {
		return res, fmt.Errorf("%w: more than %d raw stops (choose a longer crib or a window with more loops)", ErrWeakMenu, cfg.MaxStops)
	}
	sortStops(res.Stops)
	return res, nil
}

// hypotheses lists the wheel-motion hypotheses for a menu, derived from
// the fast (right) wheel's actual carry notches: for each of the 26 phases of
// the right wheel's ring relative to its core offset, the set of key presses
// on which the middle wheel steps. Naval wheels VI–VIII carry twice per
// revolution, so a window can hold two steps. A step on press 1 is folded
// into the core offset (the search covers every middle offset anyway), and
// duplicate sets are merged. With double, each step on press s is also tried
// followed by a double step (middle + left) on press s+1 — the rare case of
// the middle wheel landing on its own notch.
func hypotheses(m menu.Menu, fastNotch uint32, turnover, double, onlyDouble bool) []hyp {
	span := m.Edges[len(m.Edges)-1].Offset - m.Start + 1
	if !turnover {
		return []hyp{{}}
	}
	seen := map[hyp]bool{}
	var h []hyp
	add := func(x hyp) {
		if !seen[x] {
			seen[x] = true
			h = append(h, x)
		}
	}
	if !onlyDouble {
		add(hyp{})
	}
	for p := 0; p < 26; p++ {
		var raw uint32
		for st := 1; st <= span; st++ {
			if fastNotch&(1<<uint((p+st-1)%26)) != 0 {
				raw |= 1 << uint(st)
			}
		}
		norm := raw &^ 2
		if !onlyDouble {
			add(hyp{steps: norm})
		}
		if double || onlyDouble {
			for st := 1; st < span; st++ {
				if raw&(1<<uint(st)) != 0 {
					add(hyp{steps: norm, dbl: st + 1})
				}
			}
		}
	}
	return h
}

// searcher holds per-goroutine scratch state.
type searcher struct {
	m     menu.Menu
	diag  bool
	steps []int     // key presses from window start to each edge (1-based)
	adj   [26][]adj // per letter: edges touching it
	test  int
	input int
	live  [26]uint32
	queue [676]uint16
	off   []int32 // per edge: offset of its scrambler row in the table
	table []byte
}

type adj struct {
	edge  int
	other int
}

func newSearcher(m menu.Menu, diag bool) *searcher {
	s := &searcher{m: m, diag: diag, test: m.TestLetter}
	s.input = 0
	if s.test == 0 {
		s.input = 1
	}
	s.steps = make([]int, len(m.Edges))
	s.off = make([]int32, len(m.Edges))
	for i, e := range m.Edges {
		s.steps[i] = e.Offset - m.Start + 1
		s.adj[e.A] = append(s.adj[e.A], adj{i, e.B})
		if e.B != e.A {
			s.adj[e.B] = append(s.adj[e.B], adj{i, e.A})
		}
	}
	return s
}

func idx(l, m, r int) int { return ((l%26)*26+(m%26))*26 + r%26 }

// scan tests all 17,576 core positions for one turnover hypothesis k.
func (s *searcher) scan(table []byte, h hyp) ([]Stop, int64) {
	s.table = table
	var out []Stop
	var raw int64
	for l := 0; l < 26; l++ {
		for mid := 0; mid < 26; mid++ {
			for r := 0; r < 26; r++ {
				for i, st := range s.steps {
					dl, dm := shift(h.steps, h.dbl, st)
					s.off[i] = int32(idx(l+dl, mid+dm, r+st) * 26)
				}
				lit := s.propagate(s.input, true)
				if lit == 26 {
					continue
				}
				raw++
				// The stop: try every surviving stecker candidate, as the
				// operator would on the checking machine's first test.
				// The true stecker is never in the closure of a false
				// hypothesis, so it is among the unlit wires — or it is the
				// input wire itself when only that one is lit. (A single lit
				// wire can also come from a closed false hypothesis, so the
				// unlit wires must still be tried.)
				cands := full &^ s.live[s.test]
				if lit == 1 {
					cands |= 1 << uint(s.input)
				}
				for cands != 0 {
					c := bits.TrailingZeros32(cands)
					cands &= cands - 1
					if s.propagate(c, false) != 1 || !s.consistent() {
						continue
					}
					out = append(out, Stop{Core: [3]int{l, mid, r}, Steps: h.steps, DoubleAt: h.dbl, Lit: lit, Stecker: c})
				}
			}
		}
	}
	return out, raw
}

// propagate energises wire w of the test letter's cable and returns how many
// test-register wires end up live. With early, it gives up (returning 26) as
// soon as the test register is full — the common case at wrong positions.
func (s *searcher) propagate(w int, early bool) int {
	s.live = [26]uint32{}
	table, off := s.table, s.off
	qh, qt := 0, 0
	s.live[s.test] = 1 << uint(w)
	s.queue[qt] = uint16(s.test*26 + w)
	qt++
	for qh < qt {
		node := int(s.queue[qh])
		qh++
		x, wire := node/26, node%26
		for _, a := range s.adj[x] {
			w2 := int(table[int(off[a.edge])+wire])
			if s.live[a.other]&(1<<uint(w2)) == 0 {
				s.live[a.other] |= 1 << uint(w2)
				s.queue[qt] = uint16(a.other*26 + w2)
				qt++
			}
		}
		if s.diag && s.live[wire]&(1<<uint(x)) == 0 {
			s.live[wire] |= 1 << uint(x)
			s.queue[qt] = uint16(wire*26 + x)
			qt++
		}
		if early && s.live[s.test] == full {
			return 26
		}
	}
	return bits.OnesCount32(s.live[s.test])
}

// consistent: after propagating a hypothesis, no cable may carry two live
// wires (a letter has exactly one stecker partner) and the implied pairs
// must be symmetric.
func (s *searcher) consistent() bool {
	for x := 0; x < 26; x++ {
		v := s.live[x]
		if v&(v-1) != 0 {
			return false
		}
		if v != 0 {
			y := bits.TrailingZeros32(v)
			if s.live[y] != 0 && s.live[y] != 1<<uint(x) {
				return false
			}
		}
	}
	return true
}

// Steckers returns the stecker pairs implied by a confirmed stop (letter ->
// partner, -1 when unknown).
func Steckers(m menu.Menu, st Stop) ([26]int, error) {
	var out [26]int
	for i := range out {
		out[i] = -1
	}
	table, err := scramblerTable(st.Order, st.Reflector, st.Greek, st.GreekCore)
	if err != nil {
		return out, err
	}
	s := newSearcher(m, true)
	for i, stp := range s.steps {
		dl, dm := shift(st.Steps, st.DoubleAt, stp)
		s.off[i] = int32(idx(st.Core[0]+dl, st.Core[1]+dm, st.Core[2]+stp) * 26)
	}
	s.table = table
	s.propagate(st.Stecker, false)
	if !s.consistent() {
		return out, errors.New("stop is not self-consistent")
	}
	for x := 0; x < 26; x++ {
		if v := s.live[x]; v != 0 {
			out[x] = bits.TrailingZeros32(v)
		}
	}
	return out, nil
}

func sortStops(st []Stop) {
	// deterministic order regardless of goroutine scheduling
	key := func(a Stop) string {
		return fmt.Sprintf("%s|%s|%s|%02d|%02d%02d%02d|%08x|%02d|%02d", a.Reflector, a.Greek, a.Order, a.GreekCore, a.Core[0], a.Core[1], a.Core[2], a.Steps, a.DoubleAt, a.Stecker)
	}
	sort.SliceStable(st, func(i, j int) bool { return key(st[i]) < key(st[j]) })
}
