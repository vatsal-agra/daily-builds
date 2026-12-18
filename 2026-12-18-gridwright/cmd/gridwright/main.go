// Command gridwright is the crossword construction studio's CLI.
package main

import (
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"strings"
	"time"

	"gridwright/data"
	"gridwright/fill"
	"gridwright/grid"
	"gridwright/server"
	"gridwright/wordlist"
)

const usage = `gridwright — crossword construction studio

usage: gridwright <command> [flags] [args]

commands:
  match <pattern>        list words matching a pattern (? = blank), e.g. match C?O?S
  check <grid.txt>       check a grid against American-style construction rules
  fill  <grid.txt>       autofill a grid (keeps letters already placed)
  gen   <size>           generate a symmetric, rule-valid, test-filled block pattern
  analyze <grid.txt>     fill-quality report for a (partly) filled grid
  export <grid.txt>      write .puz / .ipuz (clues from -clues FILE: lines like "1A: Clue")
  show  <file>           print the grid and clues of a .puz / .ipuz / text file
  serve                  run the web studio (default http://127.0.0.1:8080)

common flags:
  -words FILE            wordlist in WORD;score format (default: built-in wordfreq list)

Use "-" as the grid file to read from stdin. Run "gridwright <command> -h" for
command flags.`

func main() {
	if len(os.Args) < 2 {
		fmt.Fprintln(os.Stderr, usage)
		os.Exit(2)
	}
	cmd, args := os.Args[1], os.Args[2:]
	var err error
	switch cmd {
	case "match":
		err = cmdMatch(args)
	case "check":
		err = cmdCheck(args)
	case "fill":
		err = cmdFill(args)
	case "serve":
		err = cmdServe(args)
	case "gen":
		err = cmdGen(args)
	case "analyze":
		err = cmdAnalyze(args)
	case "export":
		err = cmdExport(args)
	case "show":
		err = cmdShow(args)
	case "-h", "--help", "help":
		fmt.Println(usage)
		return
	default:
		fmt.Fprintf(os.Stderr, "gridwright: unknown command %q\n\n%s\n", cmd, usage)
		os.Exit(2)
	}
	if err != nil {
		var ee exitErr
		if errors.As(err, &ee) {
			os.Exit(int(ee))
		}
		fmt.Fprintln(os.Stderr, "gridwright:", err)
		os.Exit(1)
	}
}

// exitErr carries a non-zero exit status whose explanation was already printed.
type exitErr int

func (e exitErr) Error() string { return fmt.Sprintf("exit %d", int(e)) }

// parseFlags parses flags that may appear before or after positional args.
func parseFlags(fs *flag.FlagSet, args []string) ([]string, error) {
	var pos []string
	for {
		if err := fs.Parse(args); err != nil {
			return nil, err
		}
		args = fs.Args()
		if len(args) == 0 {
			return pos, nil
		}
		pos = append(pos, args[0])
		args = args[1:]
	}
}

func loadWords(path string) (*wordlist.List, string, error) {
	if path == "" {
		wl, err := wordlist.Load(strings.NewReader(data.Words))
		return wl, "wordfreq (built-in)", err
	}
	wl, err := wordlist.LoadFile(path)
	if err != nil {
		return nil, "", fmt.Errorf("wordlist %s: %w", path, err)
	}
	for _, w := range wl.Stats.Warnings {
		fmt.Fprintln(os.Stderr, "wordlist warning:", w)
	}
	return wl, path, nil
}

func readGrid(path string) (*grid.Grid, error) {
	var b []byte
	var err error
	if path == "-" {
		b, err = io.ReadAll(os.Stdin)
	} else {
		b, err = os.ReadFile(path)
	}
	if err != nil {
		return nil, err
	}
	g, err := grid.Parse(string(b))
	if err != nil {
		return nil, fmt.Errorf("%s: %w", path, err)
	}
	return g, nil
}

func cmdMatch(args []string) error {
	fs := flag.NewFlagSet("match", flag.ExitOnError)
	words := fs.String("words", "", "wordlist file")
	min := fs.Int("min", 0, "minimum word score")
	limit := fs.Int("n", 30, "maximum results (0 = all)")
	pos, err := parseFlags(fs, args)
	if err != nil {
		return err
	}
	if len(pos) != 1 {
		return fmt.Errorf("match: expected one pattern, e.g. gridwright match 'C?O?S'")
	}
	wl, _, err := loadWords(*words)
	if err != nil {
		return err
	}
	res, total, err := wl.Match(pos[0], *min, *limit)
	if err != nil {
		return err
	}
	for _, w := range res {
		fmt.Printf("%-21s %3d\n", w.Text, w.Score)
	}
	fmt.Fprintf(os.Stderr, "%d match(es)", total)
	if len(res) < total {
		fmt.Fprintf(os.Stderr, ", showing %d", len(res))
	}
	fmt.Fprintln(os.Stderr)
	return nil
}

func cmdCheck(args []string) error {
	fs := flag.NewFlagSet("check", flag.ExitOnError)
	nosym := fs.Bool("nosym", false, "do not require rotational symmetry")
	pos, err := parseFlags(fs, args)
	if err != nil {
		return err
	}
	if len(pos) != 1 {
		return fmt.Errorf("check: expected one grid file")
	}
	g, err := readGrid(pos[0])
	if err != nil {
		return err
	}
	rules := grid.DefaultRules
	rules.Symmetry = !*nosym
	rep := g.Check(rules)
	st := rep.Stats
	fmt.Printf("%dx%d grid: %d entries (max %d), %d blocks (max %d), avg length %.2f, %d/%d cells filled\n",
		st.Width, st.Height, st.Words, st.MaxWords, st.Blocks, st.MaxBlocks, st.AvgLen, st.Filled, st.White)
	for _, is := range rep.Issues {
		fmt.Printf("  %-7s %-12s %s", is.Severity, is.Code, is.Message)
		if len(is.Cells) > 0 {
			fmt.Printf("  [%s]", cellList(g, is.Cells, 6))
		}
		fmt.Println()
	}
	if !rep.OK() {
		fmt.Println("FAIL")
		return exitErr(1)
	}
	fmt.Println("OK")
	return nil
}

func cellList(g *grid.Grid, cells []int, max int) string {
	var parts []string
	for k, i := range cells {
		if k == max {
			parts = append(parts, fmt.Sprintf("+%d more", len(cells)-max))
			break
		}
		parts = append(parts, fmt.Sprintf("r%dc%d", i/g.W+1, i%g.W+1))
	}
	return strings.Join(parts, " ")
}

func cmdFill(args []string) error {
	fs := flag.NewFlagSet("fill", flag.ExitOnError)
	words := fs.String("words", "", "wordlist file")
	min := fs.Int("min", 35, "minimum word score (0-100)")
	timeout := fs.Duration("timeout", 30*time.Second, "give up after this long")
	seed := fs.Int64("seed", 1, "random seed for restarts")
	out := fs.String("o", "", "write the filled grid to this file")
	quiet := fs.Bool("q", false, "print only the grid")
	pos, err := parseFlags(fs, args)
	if err != nil {
		return err
	}
	if len(pos) != 1 {
		return fmt.Errorf("fill: expected one grid file")
	}
	g, err := readGrid(pos[0])
	if err != nil {
		return err
	}
	if rep := g.Check(grid.Rules{MinLen: 3}); !rep.OK() {
		for _, is := range rep.Issues {
			if is.Severity == grid.Error {
				fmt.Fprintf(os.Stderr, "warning: %s\n", is.Message)
			}
		}
	}
	wl, _, err := loadWords(*words)
	if err != nil {
		return err
	}
	res, err := fill.Fill(g, wl, fill.Options{MinScore: *min, Timeout: *timeout, Seed: *seed})
	if err != nil {
		return err
	}
	fmt.Print(res.Grid.String())
	if !*quiet {
		fmt.Fprintf(os.Stderr, "%s: %s (%.0f ms)\n", res.Status, res.Message, res.Elapsed)
		if res.Status == fill.Filled {
			fmt.Fprintf(os.Stderr, "average word score %.1f, lowest %d\n", res.AvgScore, res.MinScore)
		}
		for _, d := range res.Dead {
			fmt.Fprintln(os.Stderr, "  ", d.Reason)
		}
	}
	if *out != "" && res.Status == fill.Filled {
		if err := os.WriteFile(*out, []byte(res.Grid.String()), 0o644); err != nil {
			return err
		}
	}
	if res.Status != fill.Filled {
		return exitErr(3)
	}
	return nil
}

func cmdServe(args []string) error {
	fs := flag.NewFlagSet("serve", flag.ExitOnError)
	words := fs.String("words", "", "wordlist file")
	addr := fs.String("addr", "127.0.0.1:8080", "listen address")
	if _, err := parseFlags(fs, args); err != nil {
		return err
	}
	wl, name, err := loadWords(*words)
	if err != nil {
		return err
	}
	ln, err := net.Listen("tcp", *addr)
	if err != nil {
		return err
	}
	fmt.Printf("Gridwright studio on http://%s  (%d words from %s)\n", ln.Addr(), wl.Count, name)
	srv := &http.Server{Handler: server.New(wl, name), ReadHeaderTimeout: 10 * time.Second}
	return srv.Serve(ln)
}
