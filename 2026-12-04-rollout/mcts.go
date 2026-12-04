package main

import (
	"errors"
	"math"
	"math/rand/v2"
	"sort"
	"sync"
	"time"
)

// Proof status of a node, relative to the player to move AT that node.
const (
	Unknown int8 = 0
	Win     int8 = 1
	Loss    int8 = -1
	Draw    int8 = 2
)

func proofName(p int8) string {
	switch p {
	case Win:
		return "win"
	case Loss:
		return "loss"
	case Draw:
		return "draw"
	}
	return ""
}

type MCTSConfig struct {
	Iters   int           // total iteration budget across workers (0 = unlimited, needs Time)
	Time    time.Duration // wall-clock budget (0 = none)
	C       float64       // UCT exploration constant
	Solver  bool          // propagate proven results (MCTS-Solver)
	Rave    bool          // blend AMAF statistics
	RaveK   float64       // RAVE equivalence parameter
	Smart   bool          // use game-specific playout policy when available
	Workers int           // independent root-parallel trees
	Seed    uint64
}

// hardIterCap bounds total tree size (~100+ bytes per node) for any single search.
const hardIterCap = 3_000_000

type node struct {
	move     int
	parent   *node
	children []*node
	untried  []int
	mover    int // player who made `move`; wins are from this player's view
	toMove   int
	visits   int
	wins     float64
	raveN    float64
	raveW    float64
	terminal bool
	proven   int8
}

type MoveStat struct {
	Move    int     `json:"move"`
	Label   string  `json:"label"`
	Visits  int     `json:"visits"`
	Winrate float64 `json:"winrate"` // for the player to move at the root
	Proven  string  `json:"proven"`  // from the root player's view: win/loss/draw/""
}

type Analysis struct {
	Move       int        `json:"move"`
	Stats      []MoveStat `json:"stats"`
	Iterations int        `json:"iterations"`
	Depth      int        `json:"depth"`
	Value      float64    `json:"value"`  // estimated win probability for the player to move
	Proven     string     `json:"proven"` // root proof from the player-to-move's view
	ElapsedMs  float64    `json:"elapsedMs"`
}

func newNode(g Game, parent *node, move, mover int) *node {
	n := &node{move: move, parent: parent, mover: mover, toMove: g.ToMove()}
	if over, w := g.Result(); over {
		n.terminal = true
		switch {
		case w < 0:
			n.proven = Draw
		case w == n.toMove:
			n.proven = Win
		default:
			n.proven = Loss
		}
	} else {
		n.untried = g.Moves()
	}
	return n
}

// relTo expresses a node's proof from the viewpoint of player p. Because a
// player may move twice in a row (Othello pass), parent and child can share a
// side to move, so we cannot assume the proof simply negates.
func relTo(c *node, p int) int8 {
	if (c.proven == Win || c.proven == Loss) && c.toMove != p {
		return -c.proven
	}
	return c.proven
}

// updateProof derives n's proof from its children. A node is a Win if any
// move wins; otherwise, once every move is known, a Draw if any draws, else a Loss.
func (n *node) updateProof() {
	if n.terminal || n.proven != Unknown {
		return
	}
	anyWin, anyDraw, open := false, false, len(n.untried) > 0
	for _, c := range n.children {
		switch relTo(c, n.toMove) {
		case Win:
			anyWin = true
		case Draw:
			anyDraw = true
		case Unknown:
			open = true
		}
	}
	switch {
	case anyWin:
		n.proven = Win
	case !open && anyDraw:
		n.proven = Draw
	case !open:
		n.proven = Loss
	}
}

type searcher struct {
	cfg   MCTSConfig
	rng   *rand.Rand
	root  *node
	g     Game
	iters int
	maxD  int
	marks [2][]bool
}

func (s *searcher) score(parent, c *node) float64 {
	q := c.wins / float64(c.visits)
	if s.cfg.Rave && c.raveN > 0 {
		beta := math.Sqrt(s.cfg.RaveK / (3*float64(c.visits) + s.cfg.RaveK))
		q = (1-beta)*q + beta*(c.raveW/c.raveN)
	}
	return q + s.cfg.C*math.Sqrt(math.Log(float64(parent.visits))/float64(c.visits))
}

func (s *searcher) selectChild(n *node) *node {
	var best, doomed *node
	bestV := math.Inf(-1)
	for _, c := range n.children {
		if s.cfg.Solver {
			switch relTo(c, n.toMove) {
			case Win:
				return c
			case Loss:
				doomed = c
				continue
			}
		}
		if v := s.score(n, c); v > bestV {
			bestV, best = v, c
		}
	}
	if best == nil {
		return doomed
	}
	return best
}

type rec struct{ player, move int }

func (s *searcher) playout(g Game, path *[]rec) {
	for {
		if over, _ := g.Result(); over {
			return
		}
		var m int
		if pol, ok := g.(Playout); ok && s.cfg.Smart {
			m = pol.SmartMove(s.rng)
		} else {
			ms := g.Moves()
			m = ms[s.rng.IntN(len(ms))]
		}
		if path != nil {
			*path = append(*path, rec{g.ToMove(), m})
		}
		g.Play(m)
	}
}

func (s *searcher) iterate() {
	g := s.g.Clone()
	n := s.root
	depth := 0
	var path []rec
	for !n.terminal {
		if s.cfg.Solver && n != s.root && n.proven != Unknown {
			break
		}
		if len(n.untried) > 0 {
			i := s.rng.IntN(len(n.untried))
			m := n.untried[i]
			n.untried[i] = n.untried[len(n.untried)-1]
			n.untried = n.untried[:len(n.untried)-1]
			mover := g.ToMove()
			g.Play(m)
			c := newNode(g, n, m, mover)
			n.children = append(n.children, c)
			path = append(path, rec{mover, m})
			n = c
			depth++
			break
		}
		c := s.selectChild(n)
		path = append(path, rec{n.toMove, c.move})
		g.Play(c.move)
		n = c
		depth++
	}
	if depth > s.maxD {
		s.maxD = depth
	}

	var winner int
	if n.proven != Unknown && (n.terminal || s.cfg.Solver) {
		switch n.proven {
		case Win:
			winner = n.toMove
		case Loss:
			winner = n.toMove ^ 1
		default:
			winner = -1
		}
	} else {
		var rp *[]rec
		if s.cfg.Rave {
			rp = &path
		}
		s.playout(g, rp)
		_, winner = g.Result()
	}

	if s.cfg.Rave {
		for _, r := range path[depth:] {
			s.marks[r.player][r.move] = true
		}
	}
	d := depth
	for x := n; x != nil; x = x.parent {
		x.visits++
		if winner < 0 {
			x.wins += 0.5
		} else if winner == x.mover {
			x.wins++
		}
		if s.cfg.Rave {
			if len(x.children) > 0 {
				rew := 0.5
				if winner >= 0 {
					rew = 0
					if winner == x.toMove {
						rew = 1
					}
				}
				for _, c := range x.children {
					if s.marks[x.toMove][c.move] {
						c.raveN++
						c.raveW += rew
					}
				}
			}
			if d > 0 {
				d--
				s.marks[path[d].player][path[d].move] = true
			}
		}
		if s.cfg.Solver {
			x.updateProof()
		}
	}
	if s.cfg.Rave {
		for _, r := range path {
			s.marks[r.player][r.move] = false
		}
	}
	s.iters++
}

type childResult struct {
	move   int
	visits int
	wins   float64
	proof  int8 // from root player's view
}

type workerResult struct {
	children  []childResult
	iters     int
	depth     int
	rootProof int8
}

func (s *searcher) run(iterBudget int, deadline time.Time) workerResult {
	for s.iters < iterBudget {
		if s.cfg.Solver && s.root.proven != Unknown {
			break
		}
		if s.iters&31 == 0 && !deadline.IsZero() && time.Now().After(deadline) {
			break
		}
		s.iterate()
	}
	var wr workerResult
	wr.iters, wr.depth = s.iters, s.maxD
	if s.cfg.Solver { // terminal flags are always set, but only the solver may report proofs
		wr.rootProof = s.root.proven
	}
	for _, c := range s.root.children {
		var pf int8
		if s.cfg.Solver {
			pf = relTo(c, s.root.toMove)
		}
		wr.children = append(wr.children, childResult{c.move, c.visits, c.wins, pf})
	}
	return wr
}

var ErrNoMoves = errors.New("position is terminal: no legal moves")

// Search runs MCTS from g and returns the analysis, including the chosen move.
func Search(g Game, cfg MCTSConfig) (*Analysis, error) {
	start := time.Now()
	moves := g.Moves()
	if len(moves) == 0 {
		return nil, ErrNoMoves
	}
	if cfg.C == 0 {
		cfg.C = 1.0
	}
	if cfg.RaveK == 0 {
		cfg.RaveK = 300
	}
	if cfg.Workers < 1 {
		cfg.Workers = 1
	}
	if cfg.Iters > 0 && cfg.Workers > cfg.Iters {
		cfg.Workers = cfg.Iters
	}
	if cfg.Iters == 0 && cfg.Time == 0 {
		cfg.Iters = 1000
	}
	total := cfg.Iters
	if total == 0 || total > hardIterCap {
		total = hardIterCap
	}
	var deadline time.Time
	if cfg.Time > 0 {
		deadline = start.Add(cfg.Time)
	}
	w, h := g.Dims()
	per := (total + cfg.Workers - 1) / cfg.Workers
	results := make([]workerResult, cfg.Workers)
	var wg sync.WaitGroup
	for i := 0; i < cfg.Workers; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			s := &searcher{cfg: cfg, g: g, rng: newRand(cfg.Seed + uint64(i)*7919 + 1)}
			s.root = newNode(g, nil, -1, g.ToMove()^1)
			s.marks = [2][]bool{make([]bool, w*h+1), make([]bool, w*h+1)}
			results[i] = s.run(per, deadline)
		}(i)
	}
	wg.Wait()

	merged := map[int]*childResult{}
	a := &Analysis{}
	var rootProof int8
	for _, r := range results {
		a.Iterations += r.iters
		if r.depth > a.Depth {
			a.Depth = r.depth
		}
		if r.rootProof != Unknown {
			rootProof = r.rootProof
		}
		for _, c := range r.children {
			m := merged[c.move]
			if m == nil {
				cc := c
				merged[c.move] = &cc
				continue
			}
			m.visits += c.visits
			m.wins += c.wins
			if c.proof != Unknown {
				m.proof = c.proof
			}
		}
	}
	// Moves a solver never needed to expand still appear with 0 visits.
	for _, m := range moves {
		if merged[m] == nil {
			merged[m] = &childResult{move: m}
		}
	}
	list := make([]*childResult, 0, len(merged))
	for _, c := range merged {
		list = append(list, c)
	}
	sort.Slice(list, func(i, j int) bool { return list[i].move < list[j].move })

	// Choose: proven win > best non-losing by visits (winrate tiebreak) > any.
	rank := func(c *childResult) (int, int, float64) {
		tier := 1
		switch c.proof {
		case Win:
			tier = 3
		case Loss:
			tier = 0
		}
		wr := 0.0
		if c.visits > 0 {
			wr = c.wins / float64(c.visits)
		}
		return tier, c.visits, wr
	}
	best := list[0]
	for _, c := range list[1:] {
		t1, v1, w1 := rank(c)
		t2, v2, w2 := rank(best)
		if t1 != t2 {
			if t1 > t2 {
				best = c
			}
		} else if v1 != v2 {
			if v1 > v2 {
				best = c
			}
		} else if w1 > w2 {
			best = c
		}
	}
	a.Move = best.move
	var sumW float64
	var sumV int
	for _, c := range list {
		wr := 0.0
		if c.visits > 0 {
			wr = c.wins / float64(c.visits)
		}
		switch c.proof {
		case Win:
			wr = 1
		case Loss:
			wr = 0
		case Draw:
			wr = 0.5
		}
		a.Stats = append(a.Stats, MoveStat{c.move, g.MoveLabel(c.move), c.visits, wr, proofName(c.proof)})
		sumW += c.wins
		sumV += c.visits
	}
	if sumV > 0 {
		a.Value = sumW / float64(sumV)
	} else {
		a.Value = 0.5
	}
	switch rootProof {
	case Win:
		a.Value = 1
	case Loss:
		a.Value = 0
	case Draw:
		a.Value = 0.5
	}
	if rootProof == Unknown {
		// a worker may not have proven the root, but a child proof is exact.
		anyUnknown, anyDraw := false, false
		for _, c := range list {
			switch c.proof {
			case Win:
				rootProof = Win
			case Draw:
				anyDraw = true
			case Unknown:
				anyUnknown = true
			}
			if rootProof == Win {
				break
			}
		}
		if rootProof != Win && !anyUnknown {
			if anyDraw {
				rootProof = Draw
			} else {
				rootProof = Loss
			}
		}
		if rootProof == Win {
			a.Value = 1
		} else if rootProof == Loss {
			a.Value = 0
		} else if rootProof == Draw {
			a.Value = 0.5
		}
	}
	a.Proven = proofName(rootProof)
	a.ElapsedMs = float64(time.Since(start).Microseconds()) / 1000
	return a, nil
}
