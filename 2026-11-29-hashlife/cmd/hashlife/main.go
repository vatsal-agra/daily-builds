// Command hashlife is a Game of Life engine built on Gosper's Hashlife.
package main

import (
	"flag"
	"fmt"
	"io"
	"os"
	"strconv"
	"strings"

	"hashlife/life"
)

const usage = `hashlife — Game of Life at hyper-speed

usage:
  hashlife list                                   built-in patterns
  hashlife run    <pattern|file.rle> [-n GENS] [-rule B3/S23] [-o out.rle] [-stats]
  hashlife info   <pattern|file.rle>              population, bounding box, rule
  hashlife render <pattern|file.rle> [-n GENS] [-x X -y Y -w W -h H]   ASCII view
  hashlife detect <pattern|file.rle> [-max 2000]  find period / spaceship displacement
  hashlife serve  [-addr :8080]                   browser viewer

<pattern> is a built-in name (see "list") or "-" for RLE on stdin.
GENS may be any number up to 2^59, e.g. 1000000000000 or 2^40.`

func main() {
	if err := run(os.Args[1:], os.Stdin, os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, "hashlife:", err)
		os.Exit(1)
	}
}

func run(args []string, stdin io.Reader, out io.Writer) error {
	if len(args) == 0 || args[0] == "-h" || args[0] == "help" || args[0] == "--help" {
		fmt.Fprintln(out, usage)
		return nil
	}
	cmd, rest := args[0], args[1:]
	switch cmd {
	case "list":
		for _, n := range life.LibraryNames() {
			p, _ := life.ParseRLE(life.Library[n])
			fmt.Fprintf(out, "%-16s %3d cells  %s\n", n, len(p.Cells), p.Rule)
		}
		return nil
	case "run":
		return cmdRun(rest, stdin, out)
	case "info":
		return cmdInfo(rest, stdin, out)
	case "render":
		return cmdRender(rest, stdin, out)
	case "detect":
		return cmdDetect(rest, stdin, out)
	case "serve":
		return cmdServe(rest, out)
	}
	return fmt.Errorf("unknown command %q (try 'hashlife help')", cmd)
}

// parseGens accepts "1000", "1_000", "2^40", "1e9".
func parseGens(s string) (uint64, error) {
	s = strings.ReplaceAll(strings.TrimSpace(s), "_", "")
	if s == "" {
		return 0, fmt.Errorf("empty generation count")
	}
	if i := strings.Index(s, "^"); i > 0 {
		b, err1 := strconv.ParseUint(s[:i], 10, 64)
		e, err2 := strconv.ParseUint(s[i+1:], 10, 64)
		if err1 != nil || err2 != nil || e > 63 {
			return 0, fmt.Errorf("bad generation count %q", s)
		}
		v := uint64(1)
		for j := uint64(0); j < e; j++ {
			if b != 0 && v > ^uint64(0)/b {
				return 0, fmt.Errorf("generation count %q overflows", s)
			}
			v *= b
		}
		return v, nil
	}
	if strings.ContainsAny(s, "eE") {
		f, err := strconv.ParseFloat(s, 64)
		if err != nil || f < 0 || f != float64(uint64(f)) || f >= 1.8e19 {
			return 0, fmt.Errorf("bad generation count %q", s)
		}
		return uint64(f), nil
	}
	v, err := strconv.ParseUint(s, 10, 64)
	if err != nil {
		return 0, fmt.Errorf("bad generation count %q (must be a non-negative integer)", s)
	}
	return v, nil
}

// loadSource resolves a built-in name, "-" (stdin) or a file path to a pattern.
func loadSource(src string, stdin io.Reader) (*life.Pattern, error) {
	if txt, ok := life.Library[strings.ToLower(src)]; ok {
		p, err := life.ParseRLE(txt)
		if p != nil {
			p.Name = strings.ToLower(src)
		}
		return p, err
	}
	var data []byte
	var err error
	if src == "-" {
		data, err = io.ReadAll(stdin)
	} else {
		data, err = os.ReadFile(src)
		if err != nil && os.IsNotExist(err) {
			return nil, fmt.Errorf("%q is neither a built-in pattern (see 'hashlife list') nor a file", src)
		}
	}
	if err != nil {
		return nil, err
	}
	return life.ParseRLE(string(data))
}

// splitArgs lets flags appear before or after the single positional argument.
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
		return "", fmt.Errorf("expected exactly one pattern argument, got %d", len(pos))
	}
	return pos[0], nil
}

func newUniverse(p *life.Pattern, ruleFlag string) (*life.Universe, error) {
	rule := p.Rule
	if ruleFlag != "" {
		r, err := life.ParseRule(ruleFlag)
		if err != nil {
			return nil, err
		}
		rule = r
	}
	u, err := life.New(rule)
	if err != nil {
		return nil, err
	}
	if err := u.Load(p, 0, 0); err != nil {
		return nil, err
	}
	return u, nil
}

func cmdRun(args []string, stdin io.Reader, out io.Writer) error {
	fs := flag.NewFlagSet("run", flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	ns := fs.String("n", "1", "generations to advance")
	rule := fs.String("rule", "", "override rule, e.g. B36/S23")
	outf := fs.String("o", "", "write final pattern as RLE to this file")
	stats := fs.Bool("stats", false, "print engine statistics")
	src, err := splitArgs(fs, args)
	if err != nil {
		return err
	}
	n, err := parseGens(*ns)
	if err != nil {
		return err
	}
	p, err := loadSource(src, stdin)
	if err != nil {
		return err
	}
	u, err := newUniverse(p, *rule)
	if err != nil {
		return err
	}
	if err := u.Advance(n); err != nil {
		return err
	}
	printInfo(out, u)
	if *stats {
		s := u.Stats()
		fmt.Fprintf(out, "nodes=%d memoized_results=%d join_cache_hits=%d root_level=%d\n", s.Nodes, s.Memoized, s.JoinHits, s.Level)
	}
	if *outf != "" {
		cells, err := u.Cells(0)
		if err != nil {
			return fmt.Errorf("cannot write RLE: %w", err)
		}
		if err := os.WriteFile(*outf, []byte(life.FormatRLE(cells, u.Rule(), p.Name)), 0o644); err != nil {
			return err
		}
		fmt.Fprintf(out, "wrote %s\n", *outf)
	}
	return nil
}

func printInfo(out io.Writer, u *life.Universe) {
	fmt.Fprintf(out, "rule        %s\ngeneration  %d\npopulation  %d\n", u.Rule(), u.Gen, u.Population())
	if x0, y0, x1, y1, ok := u.BBox(); ok {
		fmt.Fprintf(out, "bbox        x[%d..%d] y[%d..%d]  (%d x %d)\n", x0, x1, y0, y1, x1-x0+1, y1-y0+1)
	} else {
		fmt.Fprintln(out, "bbox        (empty)")
	}
}

func cmdInfo(args []string, stdin io.Reader, out io.Writer) error {
	fs := flag.NewFlagSet("info", flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	src, err := splitArgs(fs, args)
	if err != nil {
		return err
	}
	p, err := loadSource(src, stdin)
	if err != nil {
		return err
	}
	u, err := newUniverse(p, "")
	if err != nil {
		return err
	}
	if p.Name != "" {
		fmt.Fprintf(out, "name        %s\n", p.Name)
	}
	printInfo(out, u)
	return nil
}

func cmdRender(args []string, stdin io.Reader, out io.Writer) error {
	fs := flag.NewFlagSet("render", flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	ns := fs.String("n", "0", "generations to advance first")
	x := fs.Int64("x", 0, "left edge")
	y := fs.Int64("y", 0, "top edge")
	w := fs.Int("w", 0, "width (default: fit bbox)")
	h := fs.Int("h", 0, "height (default: fit bbox)")
	src, err := splitArgs(fs, args)
	if err != nil {
		return err
	}
	n, err := parseGens(*ns)
	if err != nil {
		return err
	}
	p, err := loadSource(src, stdin)
	if err != nil {
		return err
	}
	u, err := newUniverse(p, "")
	if err != nil {
		return err
	}
	if err := u.Advance(n); err != nil {
		return err
	}
	set := map[string]bool{}
	fs.Visit(func(f *flag.Flag) { set[f.Name] = true })
	if !set["w"] || !set["h"] || !set["x"] || !set["y"] {
		x0, y0, x1, y1, ok := u.BBox()
		if !ok {
			fmt.Fprintf(out, "(empty universe at generation %d)\n", u.Gen)
			return nil
		}
		if !set["x"] {
			*x = x0
		}
		if !set["y"] {
			*y = y0
		}
		if !set["w"] {
			*w = int(min(x1-*x+1, 200))
		}
		if !set["h"] {
			*h = int(min(y1-*y+1, 80))
		}
	}
	if *w <= 0 || *h <= 0 || *w > 2000 || *h > 2000 {
		return fmt.Errorf("render size must be within 1..2000 (got %dx%d)", *w, *h)
	}
	fmt.Fprintf(out, "generation %d, population %d\n", u.Gen, u.Population())
	for r := 0; r < *h; r++ {
		var sb strings.Builder
		for c := 0; c < *w; c++ {
			if u.Get(*x+int64(c), *y+int64(r)) {
				sb.WriteByte('#')
			} else {
				sb.WriteByte('.')
			}
		}
		fmt.Fprintln(out, sb.String())
	}
	return nil
}
