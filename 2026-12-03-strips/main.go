package main

import (
	"flag"
	"fmt"
	"os"
	"runtime/pprof"
	"strings"
	"text/tabwriter"
	"time"
)

const usage = `strips — a from-scratch PDDL planner

usage:
  strips solve    DOMAIN PROBLEM [-s ALGO] [-h HEUR[,HEUR]] [-w N] [-max N] [-maxnodes N] [-timeout D] [-o PLAN] [-opt]
  strips validate DOMAIN PROBLEM PLAN
  strips ground   DOMAIN PROBLEM [-v] [-lm]
  strips bench    DOMAIN PROBLEM [-max N] [-timeout D]
  strips report   DOMAIN PROBLEM [-o FILE.html] [solve flags]
  strips gen      blocks|gripper|hanoi|logistics N [SEED]

algorithms: bfs astar wastar gbfs ehc        (default gbfs)
heuristics: blind goalcount hmax hadd hff lmcount   (default hff,lmcount)
-opt is shorthand for -s astar -h hmax (cost-optimal)
exit status: 0 solved, 1 error, 2 proved unsolvable, 3 limit/timeout, 4 invalid plan`

func die(f string, a ...any) {
	fmt.Fprintf(os.Stderr, "strips: "+f+"\n", a...)
	os.Exit(1)
}

func load(dp, pp string) (*Domain, *Problem) {
	db, err := os.ReadFile(dp)
	if err != nil {
		die("%v", err)
	}
	pb, err := os.ReadFile(pp)
	if err != nil {
		die("%v", err)
	}
	d, err := ParseDomain(string(db))
	if err != nil {
		die("%s: %v", dp, err)
	}
	p, err := ParseProblem(string(pb))
	if err != nil {
		die("%s: %v", pp, err)
	}
	if p.Domain != "" && p.Domain != d.Name {
		die("%s: problem is for domain %q but %s defines %q", pp, p.Domain, dp, d.Name)
	}
	return d, p
}

type solveFlags struct {
	algo, heur, out  string
	w, max, maxNodes int
	timeout          time.Duration
	opt              bool
}

func addSolveFlags(fs *flag.FlagSet) *solveFlags {
	f := &solveFlags{}
	fs.StringVar(&f.algo, "s", "gbfs", "search algorithm")
	fs.StringVar(&f.heur, "h", "hff,lmcount", "heuristic(s), comma separated")
	fs.IntVar(&f.w, "w", 3, "weight for wastar")
	fs.IntVar(&f.max, "max", 0, "max expansions (0 = unlimited)")
	fs.IntVar(&f.maxNodes, "maxnodes", 0, "max stored states (default 3,000,000)")
	fs.DurationVar(&f.timeout, "timeout", 60*time.Second, "time limit")
	fs.StringVar(&f.out, "o", "", "output file")
	fs.BoolVar(&f.opt, "opt", false, "cost-optimal search (astar + hmax)")
	return f
}

func (f *solveFlags) config() Config {
	if f.opt {
		f.algo, f.heur = "astar", "hmax"
	}
	return Config{Algo: f.algo, Heurs: strings.Split(f.heur, ","), Weight: f.w, MaxExpand: f.max, MaxNodes: f.maxNodes, Timeout: f.timeout}
}

func parseFlags(fs *flag.FlagSet, args []string, npos int) []string {
	// allow flags before or after positional args
	var pos []string
	for len(args) > 0 {
		if err := fs.Parse(args); err != nil {
			os.Exit(1)
		}
		args = fs.Args()
		if len(args) > 0 {
			pos = append(pos, args[0])
			args = args[1:]
		}
	}
	if len(pos) < npos {
		fmt.Fprintln(os.Stderr, usage)
		os.Exit(1)
	}
	return pos
}

func prepare(d *Domain, p *Problem) (*Task, *Model) {
	t, err := Ground(d, p)
	if err != nil {
		die("%v", err)
	}
	if t.Unsolvable != "" {
		fmt.Printf("UNSOLVABLE (proved during grounding): %s\n", t.Unsolvable)
		os.Exit(2)
	}
	return t, NewModel(t)
}

func planText(m *Model, res *Result, d *Domain) string {
	var sb strings.Builder
	for _, oi := range res.Plan {
		sb.WriteString(m.T.Ops[oi].Name + "\n")
	}
	fmt.Fprintf(&sb, "; cost = %d (%d steps)\n", res.Cost, len(res.Plan))
	return sb.String()
}

func main() {
	if len(os.Args) < 2 {
		fmt.Fprintln(os.Stderr, usage)
		os.Exit(1)
	}
	cmd, args := os.Args[1], os.Args[2:]
	if pf := os.Getenv("STRIPS_CPUPROFILE"); pf != "" {
		if f, err := os.Create(pf); err == nil {
			pprof.StartCPUProfile(f)
			defer pprof.StopCPUProfile()
		}
	}
	switch cmd {
	case "solve", "report":
		fs := flag.NewFlagSet(cmd, flag.ExitOnError)
		sf := addSolveFlags(fs)
		pos := parseFlags(fs, args, 2)
		d, p := load(pos[0], pos[1])
		t, m := prepare(d, p)
		res, err := Solve(m, sf.config())
		if err != nil {
			die("%v", err)
		}
		rc := finishSolve(cmd, d, p, t, m, res, sf)
		pprof.StopCPUProfile()
		os.Exit(rc)
	case "validate":
		fs := flag.NewFlagSet(cmd, flag.ExitOnError)
		pos := parseFlags(fs, args, 3)
		d, p := load(pos[0], pos[1])
		if err := CheckProblem(d, p); err != nil {
			die("%v", err)
		}
		src, err := os.ReadFile(pos[2])
		if err != nil {
			die("%v", err)
		}
		steps, err := ParsePlan(string(src))
		if err != nil {
			die("%v", err)
		}
		rep := Validate(d, p, steps)
		if rep.Valid {
			fmt.Printf("VALID plan: %d steps, cost %d\n", rep.Steps, rep.Cost)
			return
		}
		fmt.Printf("INVALID plan: %s\n", rep.Reason)
		os.Exit(4)
	case "ground":
		fs := flag.NewFlagSet(cmd, flag.ExitOnError)
		verbose := fs.Bool("v", false, "list every ground operator")
		lm := fs.Bool("lm", false, "list fact landmarks")
		pos := parseFlags(fs, args, 2)
		d, p := load(pos[0], pos[1])
		t, m := prepare(d, p)
		s := t.Stats
		fmt.Printf("objects %d | fluent facts %d (+%d complement) | static atoms %d | always-true pruned %d\n", s.Objects, s.Fluents, s.Complements, s.StaticAtoms, s.AlwaysTrue)
		fmt.Printf("ground operators %d | grounding rounds %d | goal facts %d\n", s.Ops, s.Rounds, len(t.Goal))
		if *verbose {
			for _, op := range t.Ops {
				fmt.Printf("%s cost=%d\n  pre %v\n  add %v\n  del %v\n", op.Name, op.Cost, names(t, op.Pre), names(t, op.Add), names(t, op.Del))
			}
		}
		if *lm {
			l := BuildLandmarks(m)
			fmt.Printf("%d fact landmarks:\n", l.Count)
			for _, f := range l.List() {
				fmt.Println("  ", t.Facts[f])
			}
		}
	case "bench":
		fs := flag.NewFlagSet(cmd, flag.ExitOnError)
		max := fs.Int("max", 0, "max expansions")
		to := fs.Duration("timeout", 20*time.Second, "time limit per planner")
		pos := parseFlags(fs, args, 2)
		d, p := load(pos[0], pos[1])
		t, m := prepare(d, p)
		runBench(d, p, t, m, *max, *to)
	case "gen":
		fs := flag.NewFlagSet(cmd, flag.ExitOnError)
		pos := parseFlags(fs, args, 2)
		var n int
		var seed int64 = 1
		if _, err := fmt.Sscan(pos[1], &n); err != nil {
			die("N must be an integer")
		}
		if len(pos) > 2 {
			fmt.Sscan(pos[2], &seed)
		}
		out, err := Generate(pos[0], n, seed)
		if err != nil {
			die("%v", err)
		}
		fmt.Print(out)
	case "help", "-h", "--help":
		fmt.Println(usage)
	default:
		fmt.Fprintf(os.Stderr, "strips: unknown command %q\n%s\n", cmd, usage)
		os.Exit(1)
	}
}

func names(t *Task, ids []int) []string {
	out := make([]string, len(ids))
	for i, f := range ids {
		out[i] = t.Facts[f]
	}
	return out
}

func finishSolve(cmd string, d *Domain, p *Problem, t *Task, m *Model, res *Result, sf *solveFlags) int {
	fmt.Printf("; %s  heuristics=[%s]  expanded=%d generated=%d evaluated=%d  %.3fs\n", res.Algo, strings.TrimSpace(res.Heurs), res.Expanded, res.Generated, res.Evaluated, res.Time.Seconds())
	switch res.Status {
	case "solved":
		txt := planText(m, res, d)
		var steps []PlanStep
		steps, _ = ParsePlan(txt)
		rep := Validate(d, p, steps)
		if !rep.Valid {
			fmt.Printf("INTERNAL ERROR: planner produced a plan the validator rejects: %s\n", rep.Reason)
			return 4
		}
		if cmd == "report" {
			out := sf.out
			if out == "" {
				out = "plan-report.html"
			}
			if err := WriteReport(out, d, p, t, m, res); err != nil {
				die("%v", err)
			}
			fmt.Printf("; wrote %s\n", out)
		} else if sf.out != "" {
			if err := os.WriteFile(sf.out, []byte(txt), 0o644); err != nil {
				die("%v", err)
			}
		}
		if cmd != "report" || sf.out == "" {
			fmt.Print(txt)
		}
		opt := ""
		if res.Optimal {
			opt = ", proven optimal"
		}
		fmt.Printf("; validated independently against the lifted domain: OK%s\n", opt)
		if res.Note != "" {
			fmt.Printf("; note: %s\n", res.Note)
		}
		return 0
	case "unsolvable":
		fmt.Printf("UNSOLVABLE: %s\n", res.Note)
		return 2
	}
	fmt.Printf("STOPPED (%s) before finding a plan\n", res.Status)
	if res.Note != "" {
		fmt.Printf("; note: %s\n", res.Note)
	}
	return 3
}

func runBench(d *Domain, p *Problem, t *Task, m *Model, max int, to time.Duration) {
	type row struct {
		algo, heur string
		w          int
	}
	rows := []row{{"bfs", "", 1}, {"astar", "blind", 1}, {"astar", "hmax", 1}, {"wastar", "hff", 3}, {"gbfs", "goalcount", 1}, {"gbfs", "hadd", 1}, {"gbfs", "hff", 1}, {"gbfs", "lmcount", 1}, {"gbfs", "hff,lmcount", 1}, {"ehc", "hff", 1}}
	tw := tabwriter.NewWriter(os.Stdout, 0, 4, 2, ' ', 0)
	fmt.Fprintln(tw, "planner\tstatus\tcost\tsteps\texpanded\tgenerated\ttime\tvalid")
	for _, r := range rows {
		cfg := Config{Algo: r.algo, Weight: r.w, MaxExpand: max, Timeout: to}
		if r.heur != "" {
			cfg.Heurs = strings.Split(r.heur, ",")
		}
		res, err := Solve(m, cfg)
		label := r.algo
		if r.heur != "" {
			label += "+" + r.heur
		}
		if err != nil {
			fmt.Fprintf(tw, "%s\terror: %v\n", label, err)
			continue
		}
		valid := "-"
		if res.Status == "solved" {
			var sb strings.Builder
			for _, oi := range res.Plan {
				sb.WriteString(m.T.Ops[oi].Name + "\n")
			}
			steps, _ := ParsePlan(sb.String())
			if Validate(d, p, steps).Valid {
				valid = "yes"
			} else {
				valid = "NO"
			}
		}
		star := ""
		if res.Optimal {
			star = "*"
		}
		fmt.Fprintf(tw, "%s\t%s\t%d%s\t%d\t%d\t%d\t%.3fs\t%s\n", label, res.Status, res.Cost, star, len(res.Plan), res.Expanded, res.Generated, res.Time.Seconds(), valid)
	}
	tw.Flush()
	fmt.Println("(* = proven cost-optimal)")
}
