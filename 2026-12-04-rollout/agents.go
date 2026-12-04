package main

import (
	"fmt"
	"strconv"
	"strings"
	"time"
)

// Agent picks a move. Analysis is nil for agents that do not produce one.
type Agent interface {
	Spec() string
	Choose(g Game, seed uint64) (int, *Analysis, error)
}

type randomAgent struct{}

func (randomAgent) Spec() string { return "random" }
func (randomAgent) Choose(g Game, seed uint64) (int, *Analysis, error) {
	ms := g.Moves()
	if len(ms) == 0 {
		return 0, nil, ErrNoMoves
	}
	return ms[newRand(seed).IntN(len(ms))], nil, nil
}

type mctsAgent struct {
	spec string
	cfg  MCTSConfig
}

func (a mctsAgent) Spec() string { return a.spec }
func (a mctsAgent) Choose(g Game, seed uint64) (int, *Analysis, error) {
	cfg := a.cfg
	cfg.Seed = seed
	an, err := Search(g, cfg)
	if err != nil {
		return 0, nil, err
	}
	return an.Move, an, nil
}

type abAgent struct {
	spec  string
	depth int
}

func (a abAgent) Spec() string { return a.spec }
func (a abAgent) Choose(g Game, seed uint64) (int, *Analysis, error) {
	if len(g.Moves()) == 0 {
		return 0, nil, ErrNoMoves
	}
	ab := &AlphaBeta{Depth: a.depth, Budget: abNodeBudget}
	m, v, d := ab.IterativeBest(g)
	return m, &Analysis{Move: m, Value: (v + 1) / 2, Iterations: ab.Nodes, Depth: d}, nil
}

// Limits keep the public web server from being asked for unbounded work.
const (
	MaxAgentIters = 2_000_000
	MaxAgentTime  = 15 * time.Second
	MaxWorkers    = 16
	MaxABDepth    = 12
	abNodeBudget  = 3_000_000
)

// ParseAgent parses specs such as:
//
//	random            uniformly random legal moves
//	uct:2000          MCTS-UCT, 2000 iterations      (also "mcts:")
//	uct:250ms         MCTS-UCT, 250 ms per move
//	rave:5000         UCT + RAVE blending
//	ab:6              alpha-beta, depth 6
//
// followed by optional "+" flags: +smart (playout policy), +rave, +nosolve,
// +w4 (4 parallel trees), +c0.7 (exploration constant).
func ParseAgent(spec string) (Agent, error) {
	spec = strings.TrimSpace(spec)
	parts := strings.Split(spec, "+")
	head := parts[0]
	kind, param, hasParam := strings.Cut(head, ":")
	kind = strings.ToLower(strings.TrimSpace(kind))
	switch kind {
	case "random":
		if hasParam || len(parts) > 1 {
			return nil, fmt.Errorf("agent %q: random takes no parameters", spec)
		}
		return randomAgent{}, nil
	case "ab":
		d, err := strconv.Atoi(param)
		if err != nil || d < 1 || d > MaxABDepth {
			return nil, fmt.Errorf("agent %q: ab needs a depth 1..%d (e.g. ab:6)", spec, MaxABDepth)
		}
		if len(parts) > 1 {
			return nil, fmt.Errorf("agent %q: ab takes no flags", spec)
		}
		return abAgent{spec: spec, depth: d}, nil
	case "uct", "mcts", "rave":
	default:
		return nil, fmt.Errorf("unknown agent %q (try random, uct:N, rave:N, ab:D)", spec)
	}
	cfg := MCTSConfig{C: 1.0, Solver: true, RaveK: 300, Workers: 1}
	if kind == "rave" {
		cfg.Rave = true
	}
	if !hasParam || param == "" {
		return nil, fmt.Errorf("agent %q: needs a budget, e.g. %s:2000 or %s:200ms", spec, kind, kind)
	}
	switch {
	case strings.HasSuffix(param, "ms"), strings.HasSuffix(param, "s"):
		d, err := time.ParseDuration(param)
		if err != nil || d <= 0 || d > MaxAgentTime {
			return nil, fmt.Errorf("agent %q: bad time budget (1ms..%v)", spec, MaxAgentTime)
		}
		cfg.Time = d
	default:
		n, err := strconv.Atoi(param)
		if err != nil || n < 1 || n > MaxAgentIters {
			return nil, fmt.Errorf("agent %q: bad iteration count (1..%d)", spec, MaxAgentIters)
		}
		cfg.Iters = n
	}
	for _, f := range parts[1:] {
		switch {
		case f == "smart":
			cfg.Smart = true
		case f == "rave":
			cfg.Rave = true
		case f == "nosolve":
			cfg.Solver = false
		case strings.HasPrefix(f, "w"):
			w, err := strconv.Atoi(f[1:])
			if err != nil || w < 1 || w > MaxWorkers {
				return nil, fmt.Errorf("agent %q: bad worker flag %q (w1..w%d)", spec, f, MaxWorkers)
			}
			cfg.Workers = w
		case strings.HasPrefix(f, "c"):
			c, err := strconv.ParseFloat(f[1:], 64)
			if err != nil || c <= 0 || c > 10 {
				return nil, fmt.Errorf("agent %q: bad exploration flag %q (c0.1..c10)", spec, f)
			}
			cfg.C = c
		default:
			return nil, fmt.Errorf("agent %q: unknown flag %q", spec, f)
		}
	}
	return mctsAgent{spec: spec, cfg: cfg}, nil
}
