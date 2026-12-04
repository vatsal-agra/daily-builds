package main

import (
	"bufio"
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"
)

const usage = `rollout — Monte Carlo Tree Search game-AI lab

  rollout serve   [-addr 127.0.0.1:8080]
  rollout arena   -game connect4 [-games 20] [-open 2] [-json out.json] agent agent [agent...]
  rollout analyze -game hex7 -agent uct:20000+w4 [-moves 24,31,...]
  rollout play    -game connect4 -agent uct:2000 [-human 0|1]
  rollout perft   -game othello -depth 5
  rollout demo

Agents: random | uct:N | uct:250ms | rave:N | ab:D   (+smart +rave +nosolve +wK +cX)
Games : tictactoe connect4 othello6 othello hex7 hex9
`

func main() {
	if len(os.Args) < 2 {
		fmt.Print(usage)
		os.Exit(2)
	}
	var err error
	switch os.Args[1] {
	case "serve":
		fs := flag.NewFlagSet("serve", flag.ExitOnError)
		addr := fs.String("addr", "127.0.0.1:8080", "listen address")
		fs.Parse(os.Args[2:])
		err = Serve(*addr)
	case "arena":
		err = cmdArena(os.Args[2:])
	case "analyze":
		err = cmdAnalyze(os.Args[2:])
	case "play":
		err = cmdPlay(os.Args[2:])
	case "perft":
		err = cmdPerft(os.Args[2:])
	case "demo":
		err = cmdDemo()
	case "-h", "--help", "help":
		fmt.Print(usage)
	default:
		fmt.Fprintf(os.Stderr, "unknown command %q\n\n%s", os.Args[1], usage)
		os.Exit(2)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		os.Exit(1)
	}
}

func parseMoves(s string) ([]int, error) {
	if strings.TrimSpace(s) == "" {
		return nil, nil
	}
	var out []int
	for _, p := range strings.Split(s, ",") {
		n, err := strconv.Atoi(strings.TrimSpace(p))
		if err != nil {
			return nil, fmt.Errorf("bad move %q", p)
		}
		out = append(out, n)
	}
	return out, nil
}

func cmdArena(args []string) error {
	fs := flag.NewFlagSet("arena", flag.ExitOnError)
	game := fs.String("game", "connect4", "game")
	games := fs.Int("games", 20, "games per pairing (even recommended)")
	open := fs.Int("open", 2, "random opening plies")
	seed := fs.Uint64("seed", 1, "seed")
	par := fs.Int("par", 0, "parallel games (0 = NumCPU)")
	jsonOut := fs.String("json", "", "write results JSON here")
	fs.Parse(args)
	cfg := ArenaConfig{Game: *game, Specs: fs.Args(), Games: *games, OpenPlies: *open, Seed: *seed, Parallel: *par}
	cfg.Progress = func(d, t int) {
		if d == t || d%10 == 0 {
			fmt.Fprintf(os.Stderr, "\r  %d/%d games", d, t)
		}
	}
	t0 := time.Now()
	res, err := RunArena(cfg)
	fmt.Fprintln(os.Stderr)
	if err != nil {
		return err
	}
	fmt.Printf("Arena: %s, %d games/pair, %d random opening plies (%.1fs)\n\n", *game, *games, *open, time.Since(t0).Seconds())
	fmt.Print(res.Table())
	if *jsonOut != "" {
		b, _ := json.MarshalIndent(res, "", " ")
		return os.WriteFile(*jsonOut, b, 0o644)
	}
	return nil
}

func cmdAnalyze(args []string) error {
	fs := flag.NewFlagSet("analyze", flag.ExitOnError)
	game := fs.String("game", "connect4", "game")
	agent := fs.String("agent", "uct:20000", "agent")
	moves := fs.String("moves", "", "comma-separated move history")
	seed := fs.Uint64("seed", 1, "seed")
	fs.Parse(args)
	mv, err := parseMoves(*moves)
	if err != nil {
		return err
	}
	g, err := Replay(*game, mv)
	if err != nil {
		return err
	}
	ag, err := ParseAgent(*agent)
	if err != nil {
		return err
	}
	fmt.Println(render(g))
	m, an, err := ag.Choose(g, *seed)
	if err != nil {
		return err
	}
	fmt.Printf("best move: %s (id %d)\n", g.MoveLabel(m), m)
	if an != nil {
		fmt.Printf("value %.1f%%  proven=%q  iterations=%d  depth=%d  %.0fms\n", an.Value*100, an.Proven, an.Iterations, an.Depth, an.ElapsedMs)
		for _, s := range an.Stats {
			fmt.Printf("  %-7s visits %-8d win %5.1f%% %s\n", s.Label, s.Visits, s.Winrate*100, s.Proven)
		}
	}
	return nil
}

func render(g Game) string {
	w, h := g.Dims()
	c := g.Cells()
	var b strings.Builder
	sym := map[int8]string{-1: ".", 0: "X", 1: "O"}
	for r := 0; r < h; r++ {
		if g.Kind() == "hex" {
			b.WriteString(strings.Repeat(" ", r))
		}
		for col := 0; col < w; col++ {
			b.WriteString(sym[c[r*w+col]] + " ")
		}
		b.WriteString("\n")
	}
	over, win := g.Result()
	if over {
		if win < 0 {
			b.WriteString("draw\n")
		} else {
			b.WriteString(fmt.Sprintf("winner: %s\n", sym[int8(win)]))
		}
	} else {
		b.WriteString(fmt.Sprintf("to move: %s\n", sym[int8(g.ToMove())]))
	}
	return b.String()
}

func cmdPlay(args []string) error {
	fs := flag.NewFlagSet("play", flag.ExitOnError)
	game := fs.String("game", "connect4", "game")
	agent := fs.String("agent", "uct:2000", "agent")
	human := fs.Int("human", 0, "which side you play (0 moves first)")
	fs.Parse(args)
	if *human != 0 && *human != 1 {
		return fmt.Errorf("-human must be 0 (move first) or 1 (move second)")
	}
	g, err := NewGameByName(*game)
	if err != nil {
		return err
	}
	ag, err := ParseAgent(*agent)
	if err != nil {
		return err
	}
	in := bufio.NewScanner(os.Stdin)
	seed := uint64(time.Now().UnixNano())
	for {
		fmt.Println(render(g))
		if over, _ := g.Result(); over {
			return nil
		}
		if g.ToMove() != *human {
			m, an, err := ag.Choose(g, seed)
			seed++
			if err != nil {
				return err
			}
			extra := ""
			if an != nil && an.Iterations > 0 {
				extra = fmt.Sprintf(" (%.0f%% win est., %d iters)", an.Value*100, an.Iterations)
			}
			fmt.Printf("AI plays %s%s\n\n", g.MoveLabel(m), extra)
			g.Play(m)
			continue
		}
		legal := g.Moves()
		if o, ok := g.(*Othello); ok && len(legal) == 1 && legal[0] == o.n*o.n {
			fmt.Println("You have no legal move: pass.")
			g.Play(legal[0])
			continue
		}
		var names []string
		for _, m := range legal {
			names = append(names, g.MoveLabel(m))
		}
		fmt.Printf("your move [%s]: ", strings.Join(names, " "))
		if !in.Scan() {
			return nil
		}
		txt := strings.TrimSpace(in.Text())
		picked := -1
		for _, m := range legal {
			if g.MoveLabel(m) == txt || (g.Kind() == "drop" && txt == strconv.Itoa(m+1)) {
				picked = m
			}
		}
		if picked < 0 {
			fmt.Println("not a legal move")
			continue
		}
		g.Play(picked)
	}
}

func perft(g Game, depth int) int {
	if depth == 0 {
		return 1
	}
	ms := g.Moves()
	if len(ms) == 0 {
		return 1
	}
	n := 0
	for _, m := range ms {
		c := g.Clone()
		c.Play(m)
		n += perft(c, depth-1)
	}
	return n
}

func cmdPerft(args []string) error {
	fs := flag.NewFlagSet("perft", flag.ExitOnError)
	game := fs.String("game", "othello", "game")
	depth := fs.Int("depth", 5, "depth")
	fs.Parse(args)
	g, err := NewGameByName(*game)
	if err != nil {
		return err
	}
	for d := 1; d <= *depth; d++ {
		fmt.Printf("perft(%d) = %d\n", d, perft(g, d))
	}
	return nil
}

func cmdDemo() error {
	fmt.Println("== 1. MCTS-Solver proves the Tic-Tac-Toe opening is a draw ==")
	if err := cmdAnalyze([]string{"-game", "tictactoe", "-agent", "uct:200000"}); err != nil {
		return err
	}
	fmt.Println("\n== 2. Connect 4 tactical position: X to move must block at col 4 (id 3) or win ==")
	if err := cmdAnalyze([]string{"-game", "connect4", "-agent", "uct:20000+smart", "-moves", "3,0,3,0,3"}); err != nil {
		return err
	}
	fmt.Println("\n== 3. Arena on Hex 7x7 (RAVE vs UCT vs random) ==")
	return cmdArena([]string{"-game", "hex7", "-games", "10", "random", "uct:300", "uct:1500", "rave:1500"})
}
