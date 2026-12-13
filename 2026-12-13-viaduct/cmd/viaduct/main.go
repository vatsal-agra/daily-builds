// Command viaduct is the CLI for the Viaduct PCB autorouter.
package main

import (
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"

	"viaduct/board"
	"viaduct/drc"
	"viaduct/render"
	"viaduct/route"
)

const usage = `viaduct — PCB autorouter

usage:
  viaduct check  <board.vd>                     parse and validate a board
  viaduct route  <board.vd> [flags]             route it, verify with DRC, write outputs
  viaduct drc    <board.vd> [-svg out.svg]      check routed copper in a board file
  viaduct render <board.vd> -o out.svg          draw a board
  viaduct footprints                            list the footprint generators

route flags:
  -o DIR          output directory (default: out)
  -iters N        PathFinder iterations before legalisation (default 50)
  -sequential     classic one-pass router with hard blocking (no negotiation)
  -via COST       via cost in grid steps (default 6)
  -quiet          no per-iteration progress
  -no-refine      do not retry failed boards on a half-pitch grid
  -time DUR       time limit, e.g. 30s (default 60s)

exit codes: 0 ok, 1 error, 2 usage, 3 DRC errors, 4 some nets unrouted
`

func main() {
	if len(os.Args) < 2 {
		fmt.Fprint(os.Stderr, usage)
		os.Exit(2)
	}
	var err error
	code := 0
	switch os.Args[1] {
	case "check":
		code, err = cmdCheck(os.Args[2:])
	case "route":
		code, err = cmdRoute(os.Args[2:])
	case "drc":
		code, err = cmdDRC(os.Args[2:])
	case "render":
		code, err = cmdRender(os.Args[2:])
	case "footprints":
		for _, n := range board.LibraryNames() {
			fmt.Println(" ", n)
		}
	case "-h", "--help", "help":
		fmt.Print(usage)
	default:
		err = fmt.Errorf("unknown command %q\n\n%s", os.Args[1], usage)
		code = 2
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "error:", err)
		if code == 0 {
			code = 1
		}
	}
	os.Exit(code)
}

func load(path string) (*board.Board, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	b, err := board.Parse(f)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", path, err)
	}
	return b, nil
}

// splitArgs allows flags after the positional file argument.
func splitArgs(fs *flag.FlagSet, args []string) (string, error) {
	var pos []string
	for len(args) > 0 {
		if err := fs.Parse(args); err != nil {
			return "", err
		}
		args = fs.Args()
		if len(args) > 0 {
			pos = append(pos, args[0])
			args = args[1:]
		}
	}
	if len(pos) != 1 {
		return "", fmt.Errorf("expected exactly one board file, got %d", len(pos))
	}
	return pos[0], nil
}

func cmdCheck(args []string) (int, error) {
	fs := flag.NewFlagSet("check", flag.ContinueOnError)
	path, err := splitArgs(fs, args)
	if err != nil {
		return 2, err
	}
	b, err := load(path)
	if err != nil {
		return 1, err
	}
	pins := 0
	for _, n := range b.Nets {
		pins += len(n.Pads)
	}
	fmt.Printf("%s: OK — %gx%g mm, %d layers, %d parts, %d pads, %d nets (%d routable, %d pins), grid %.3f mm\n",
		path, b.W, b.H, b.Layers, len(b.Parts), len(b.Pads), len(b.Nets), len(b.RoutableNets()), pins, b.Rules.Pitch())
	for _, n := range b.Nets {
		if len(n.Pads) < 2 {
			fmt.Printf("  warning: net %s (line %d) has %d pin(s) and will not be routed\n", n.Name, n.Line, len(n.Pads))
		}
	}
	bad, g, err := route.Unreachable(b)
	if err != nil {
		return 1, err
	}
	fmt.Printf("  routing grid %dx%dx%d, origin (%.3f, %.3f)\n", g.W, g.H, g.L, g.X0, g.Y0)
	if len(bad) > 0 {
		fmt.Printf("  warning: %d pad(s) have no grid access at %.3f mm: %s\n", len(bad), g.Pitch, strings.Join(bad, " "))
		if b.Rules.Grid == 0 {
			fmt.Printf("           the router will retry on a %.3f mm grid; or set 'rules grid <g>'\n", g.Pitch/2)
		}
	}
	return 0, nil
}

func cmdRoute(args []string) (int, error) {
	fs := flag.NewFlagSet("route", flag.ContinueOnError)
	out := fs.String("o", "out", "output directory")
	iters := fs.Int("iters", 50, "PathFinder iterations")
	seq := fs.Bool("sequential", false, "sequential router (no negotiation)")
	via := fs.Float64("via", 6, "via cost")
	quiet := fs.Bool("quiet", false, "no progress output")
	noRefine := fs.Bool("no-refine", false, "do not retry on a finer grid")
	limit := fs.Duration("time", 60*time.Second, "time limit")
	path, err := splitArgs(fs, args)
	if err != nil {
		return 2, err
	}
	if *iters < 1 || *iters > 10000 {
		return 2, fmt.Errorf("-iters must be 1..10000")
	}
	if *via < 0 {
		return 2, fmt.Errorf("-via must be >= 0")
	}
	b, err := load(path)
	if err != nil {
		return 1, err
	}
	if len(b.Tracks)+len(b.Vias) > 0 {
		fmt.Printf("note: discarding %d existing tracks and %d vias before routing\n", len(b.Tracks), len(b.Vias))
	}
	opt := route.DefaultOptions()
	opt.MaxIters = *iters
	opt.Negotiate = !*seq
	opt.ViaCost = *via
	opt.Refine = !*noRefine
	opt.TimeLimit = *limit
	if !*quiet {
		lastPitch := 0.0
		opt.Progress = func(s route.IterStat) {
			if s.Pitch != lastPitch {
				fmt.Printf("routing on a %.3f mm grid\n", s.Pitch)
				lastPitch = s.Pitch
			}
			fmt.Printf("  iter %3d  rerouted %4d  conflicting nets %4d  overused nodes %5d  pres %.2f  %.0f ms\n",
				s.Iter, s.Rerouted, s.Conflicts, s.Overused, s.PresFac, s.Millis)
		}
	}
	res, err := route.Route(b, opt)
	if err != nil {
		return 1, err
	}
	rep := drc.Check(res.Board)
	printSummary(res, rep)
	if err := os.MkdirAll(*out, 0o755); err != nil {
		return 1, err
	}
	base := strings.TrimSuffix(filepath.Base(path), filepath.Ext(path))
	if err := writeFile(filepath.Join(*out, base+".routed.vd"), func(w io.Writer) error { return board.Write(w, res.Board) }); err != nil {
		return 1, err
	}
	if err := writeFile(filepath.Join(*out, base+".svg"), func(w io.Writer) error {
		return render.SVG(w, res.Board, render.Options{Violations: rep.Violations, Title: base, Highlight: -1})
	}); err != nil {
		return 1, err
	}
	fmt.Printf("wrote %s/%s.routed.vd, %s.svg\n", *out, base, base)
	if !rep.OK() {
		return 3, nil
	}
	if len(res.Failed) > 0 {
		return 4, nil
	}
	return 0, nil
}

func printSummary(res *route.Result, rep *drc.Report) {
	b := res.Board
	st := b.CopperStats()
	status := "converged"
	if !res.Converged {
		status = fmt.Sprintf("did not converge; legalisation ripped up %d nets", res.Legalized)
		if res.Stalled {
			status = fmt.Sprintf("stalled with no progress; legalisation ripped up %d nets", res.Legalized)
		}
	}
	fmt.Printf("routed %d/%d nets in %d iterations (%s), %.0f ms, %d node expansions\n",
		len(res.Routed), len(res.Routed)+len(res.Failed), len(res.Iters), status, float64(res.Elapsed.Microseconds())/1000, res.Expansions)
	fmt.Printf("grid %dx%dx%d at %.3f mm (origin %.3f,%.3f); wirelength %.1f mm, %d vias, %d segments\n",
		res.Grid.W, res.Grid.H, res.Grid.L, res.Grid.Pitch, res.Grid.X0, res.Grid.Y0, st.Wirelength, st.Vias, st.Segments)
	if res.Refined != "" {
		fmt.Printf("grid refinement: %s\n", res.Refined)
	}
	for _, n := range res.Failed {
		fmt.Printf("  UNROUTED %s: %s\n", b.Nets[n].Name, res.Reasons[n])
	}
	printDRC(b, rep)
}

func printDRC(b *board.Board, rep *drc.Report) {
	fmt.Printf("DRC: %d errors, %d warnings; %d/%d nets connected; %d items, %d pairs tested\n",
		rep.Errors, rep.Warnings, rep.Connected, rep.Nets, rep.Items, rep.Pairs)
	shown := 0
	for _, v := range rep.Violations {
		if shown >= 25 {
			fmt.Printf("  ... and %d more\n", len(rep.Violations)-shown)
			break
		}
		tag := "ERROR"
		if v.Warning {
			tag = "warn "
		}
		fmt.Printf("  %s %-16s (%.3f, %.3f) %s\n", tag, v.Kind, v.X, v.Y, v.Msg)
		shown++
	}
}

func cmdDRC(args []string) (int, error) {
	fs := flag.NewFlagSet("drc", flag.ContinueOnError)
	svg := fs.String("svg", "", "write an SVG with violations marked")
	path, err := splitArgs(fs, args)
	if err != nil {
		return 2, err
	}
	b, err := load(path)
	if err != nil {
		return 1, err
	}
	rep := drc.Check(b)
	printDRC(b, rep)
	if *svg != "" {
		if err := writeFile(*svg, func(w io.Writer) error {
			return render.SVG(w, b, render.Options{Violations: rep.Violations, Title: filepath.Base(path), Highlight: -1})
		}); err != nil {
			return 1, err
		}
	}
	if !rep.OK() {
		return 3, nil
	}
	return 0, nil
}

func cmdRender(args []string) (int, error) {
	fs := flag.NewFlagSet("render", flag.ContinueOnError)
	out := fs.String("o", "", "output SVG")
	path, err := splitArgs(fs, args)
	if err != nil {
		return 2, err
	}
	if *out == "" {
		return 2, fmt.Errorf("render needs -o out.svg")
	}
	b, err := load(path)
	if err != nil {
		return 1, err
	}
	return 0, writeFile(*out, func(w io.Writer) error {
		return render.SVG(w, b, render.Options{Title: filepath.Base(path), Highlight: -1})
	})
}

func writeFile(path string, f func(io.Writer) error) error {
	fh, err := os.Create(path)
	if err != nil {
		return err
	}
	if err := f(fh); err != nil {
		fh.Close()
		return err
	}
	return fh.Close()
}
