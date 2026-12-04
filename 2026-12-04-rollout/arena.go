package main

import (
	"fmt"
	"math"
	"runtime"
	"sort"
	"strings"
	"sync"
)

type GameRecord struct {
	A, B   int   // agent indices; A moved first
	Winner int   // -1 draw, 0 = A, 1 = B (by seat)
	Moves  []int `json:"moves"`
	AScore float64
}

type ArenaConfig struct {
	Game      string
	Specs     []string
	Games     int // games per pairing (both colours alternate)
	OpenPlies int // random opening plies for variety
	Seed      uint64
	Parallel  int
	Progress  func(done, total int)
}

type PairResult struct {
	A, B    int
	W, D, L int // from A's perspective
}

type Standing struct {
	Spec  string  `json:"spec"`
	Games int     `json:"games"`
	W     int     `json:"w"`
	D     int     `json:"d"`
	L     int     `json:"l"`
	Score float64 `json:"score"` // fraction in [0,1]
	CILo  float64 `json:"ciLo"`  // Wilson 95%
	CIHi  float64 `json:"ciHi"`
	Elo   float64 `json:"elo"`
}

type ArenaResult struct {
	Game      string       `json:"game"`
	Standings []Standing   `json:"standings"`
	Pairs     []PairResult `json:"pairs"`
	Records   []GameRecord `json:"-"`
}

// RunArena plays a full round robin. Every pairing plays cfg.Games games with
// colours alternating; the first OpenPlies moves are random (shared by a
// colour-swapped pair) so repeated deterministic matchups do not collapse.
func RunArena(cfg ArenaConfig) (*ArenaResult, error) {
	if len(cfg.Specs) < 2 {
		return nil, fmt.Errorf("arena needs at least 2 agents")
	}
	if cfg.Games < 2 || cfg.Games%2 != 0 {
		return nil, fmt.Errorf("games per pairing must be an even number >= 2 so both colours are balanced (got %d)", cfg.Games)
	}
	if _, err := NewGameByName(cfg.Game); err != nil {
		return nil, err
	}
	agents := make([]Agent, len(cfg.Specs))
	for i, s := range cfg.Specs {
		a, err := ParseAgent(s)
		if err != nil {
			return nil, err
		}
		agents[i] = a
	}
	type job struct{ a, b, k int }
	var jobs []job
	for a := 0; a < len(agents); a++ {
		for b := a + 1; b < len(agents); b++ {
			for k := 0; k < cfg.Games; k++ {
				jobs = append(jobs, job{a, b, k})
			}
		}
	}
	par := cfg.Parallel
	if par <= 0 {
		par = runtime.NumCPU()
	}
	recs := make([]GameRecord, len(jobs))
	errs := make([]error, len(jobs))
	var wg sync.WaitGroup
	ch := make(chan int)
	var mu sync.Mutex
	done := 0
	for w := 0; w < par; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for ji := range ch {
				j := jobs[ji]
				recs[ji], errs[ji] = playGame(cfg, agents, j.a, j.b, j.k)
				if cfg.Progress != nil {
					mu.Lock()
					done++
					cfg.Progress(done, len(jobs))
					mu.Unlock()
				}
			}
		}()
	}
	for i := range jobs {
		ch <- i
	}
	close(ch)
	wg.Wait()
	for _, e := range errs {
		if e != nil {
			return nil, e
		}
	}

	res := &ArenaResult{Game: cfg.Game, Records: recs}
	n := len(agents)
	pair := map[[2]int]*PairResult{}
	for _, r := range recs {
		k := [2]int{r.A, r.B}
		p := pair[k]
		if p == nil {
			p = &PairResult{A: r.A, B: r.B}
			pair[k] = p
		}
		switch r.AScore {
		case 1:
			p.W++
		case 0.5:
			p.D++
		default:
			p.L++
		}
	}
	for a := 0; a < n; a++ {
		for b := a + 1; b < n; b++ {
			res.Pairs = append(res.Pairs, *pair[[2]int{a, b}])
		}
	}
	st := make([]Standing, n)
	for i := range st {
		st[i].Spec = cfg.Specs[i]
	}
	for _, p := range res.Pairs {
		st[p.A].W += p.W
		st[p.A].D += p.D
		st[p.A].L += p.L
		st[p.B].W += p.L
		st[p.B].D += p.D
		st[p.B].L += p.W
	}
	for i := range st {
		st[i].Games = st[i].W + st[i].D + st[i].L
		pts := float64(st[i].W) + 0.5*float64(st[i].D)
		st[i].Score = pts / float64(st[i].Games)
		st[i].CILo, st[i].CIHi = WilsonInterval(pts, float64(st[i].Games))
	}
	elo := FitElo(n, res.Pairs)
	for i := range st {
		st[i].Elo = elo[i]
	}
	sort.SliceStable(st, func(i, j int) bool { return st[i].Elo > st[j].Elo })
	res.Standings = st
	return res, nil
}

func playGame(cfg ArenaConfig, agents []Agent, a, b, k int) (GameRecord, error) {
	g, _ := NewGameByName(cfg.Game)
	seed := cfg.Seed*1_000_003 + uint64(a)*10_007 + uint64(b)*101 + uint64(k/2)
	rng := newRand(seed)
	var moves []int
	for i := 0; i < cfg.OpenPlies; i++ {
		ms := g.Moves()
		if len(ms) == 0 {
			break
		}
		// opening shared by the colour-swapped pair (same k/2)
		m := ms[rng.IntN(len(ms))]
		g.Play(m)
		moves = append(moves, m)
	}
	// seat 0 (first mover) is agent a on even k, b on odd k
	seat := [2]int{a, b}
	if k%2 == 1 {
		seat = [2]int{b, a}
	}
	step := 0
	for {
		over, w := g.Result()
		if over {
			rec := GameRecord{A: a, B: b, Moves: moves}
			switch {
			case w < 0:
				rec.Winner, rec.AScore = -1, 0.5
			case seat[w] == a:
				rec.Winner, rec.AScore = 0, 1
			default:
				rec.Winner, rec.AScore = 1, 0
			}
			return rec, nil
		}
		ag := agents[seat[g.ToMove()]]
		m, _, err := ag.Choose(g, seed*31+uint64(step)+uint64(k)*977)
		if err != nil {
			return GameRecord{}, err
		}
		g.Play(m)
		moves = append(moves, m)
		step++
	}
}

// WilsonInterval is the 95% Wilson score interval for `pts` successes of n
// trials (draws count 0.5, which is the standard approximation for match score).
func WilsonInterval(pts, n float64) (lo, hi float64) {
	if n == 0 {
		return 0, 1
	}
	const z = 1.959964
	p := pts / n
	den := 1 + z*z/n
	centre := (p + z*z/(2*n)) / den
	half := z * math.Sqrt(p*(1-p)/n+z*z/(4*n*n)) / den
	return math.Max(0, centre-half), math.Min(1, centre+half)
}

// FitElo fits Bradley-Terry strengths by minorisation-maximisation, treating a
// draw as half a win for each side, and maps them onto the Elo scale centred at
// 1000. Perfect records (all wins / all losses) would diverge, so a half-game
// pseudo-draw against a virtual 1000-rated opponent regularises the fit.
func FitElo(n int, pairs []PairResult) []float64 {
	wins := make([][]float64, n) // wins[i][j] = points i scored against j
	for i := range wins {
		wins[i] = make([]float64, n)
	}
	for _, p := range pairs {
		wins[p.A][p.B] += float64(p.W) + 0.5*float64(p.D)
		wins[p.B][p.A] += float64(p.L) + 0.5*float64(p.D)
	}
	// virtual opponent node n with fixed strength 1
	const prior = 0.5
	s := make([]float64, n)
	for i := range s {
		s[i] = 1
	}
	for it := 0; it < 5000; it++ {
		maxd := 0.0
		for i := 0; i < n; i++ {
			w := prior
			den := 0.0
			for j := 0; j < n; j++ {
				if i == j {
					continue
				}
				w += wins[i][j]
				g := wins[i][j] + wins[j][i]
				if g > 0 {
					den += g / (s[i] + s[j])
				}
			}
			den += 2 * prior / (s[i] + 1)
			ns := w / den
			if d := math.Abs(math.Log(ns / s[i])); d > maxd {
				maxd = d
			}
			s[i] = ns
		}
		// normalise geometric mean to 1
		lg := 0.0
		for _, v := range s {
			lg += math.Log(v)
		}
		gm := math.Exp(lg / float64(n))
		for i := range s {
			s[i] /= gm
		}
		if maxd < 1e-10 {
			break
		}
	}
	out := make([]float64, n)
	for i := range s {
		out[i] = 1000 + 400*math.Log10(s[i])
	}
	return out
}

func (r *ArenaResult) Table() string {
	var b strings.Builder
	w := 5
	for _, s := range r.Standings {
		if len(s.Spec) > w {
			w = len(s.Spec)
		}
	}
	fmt.Fprintf(&b, "%-4s %-*s %6s %5s %5s %5s %7s  %-15s %6s\n", "rank", w, "agent", "games", "W", "D", "L", "score", "95% CI", "Elo")
	for i, s := range r.Standings {
		fmt.Fprintf(&b, "%-4d %-*s %6d %5d %5d %5d %6.1f%%  [%5.1f%%,%5.1f%%] %6.0f\n",
			i+1, w, s.Spec, s.Games, s.W, s.D, s.L, s.Score*100, s.CILo*100, s.CIHi*100, s.Elo)
	}
	return b.String()
}
