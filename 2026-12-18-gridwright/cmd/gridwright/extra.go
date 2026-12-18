package main

import (
	"bufio"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"

	"gridwright/analyze"
	"gridwright/grid"
	"gridwright/puz"
	"gridwright/server"
)

func cmdGen(args []string) error {
	fs := flag.NewFlagSet("gen", flag.ExitOnError)
	words := fs.String("words", "", "wordlist file (used for the fillability screen)")
	blocks := fs.Int("blocks", 0, "target block count (default ~1/6 of the grid)")
	maxRun := fs.Int("maxlen", 0, "longest entry allowed (default depends on size)")
	seed := fs.Int64("seed", 1, "random seed")
	min := fs.Int("min", 35, "minimum word score for the test fill")
	noscreen := fs.Bool("noscreen", false, "skip the test fill")
	pos, err := parseFlags(fs, args)
	if err != nil {
		return err
	}
	if len(pos) != 1 {
		return fmt.Errorf("gen: expected a size such as 15 or 15x13")
	}
	w, h, err := parseSize(pos[0])
	if err != nil {
		return err
	}
	wl, _, err := loadWords(*words)
	if err != nil {
		return err
	}
	screen := !*noscreen
	g, ok, tries, err := server.GeneratePattern(server.GenRequest(w, h, *blocks, *maxRun, *seed, *min, screen), wl, nil)
	if err != nil {
		return err
	}
	fmt.Print(g.String())
	st := g.Check(grid.DefaultRules).Stats
	note := "not test-filled"
	if screen {
		note = fmt.Sprintf("test fill failed on all %d patterns; this one may be unfillable", tries)
		if ok {
			note = fmt.Sprintf("test fill succeeded (pattern %d)", tries)
		}
	}
	fmt.Fprintf(os.Stderr, "%dx%d: %d blocks, %d entries; %s\n", w, h, st.Blocks, st.Words, note)
	return nil
}

func parseSize(s string) (int, int, error) {
	a, b, found := strings.Cut(strings.ToLower(s), "x")
	w, err := strconv.Atoi(a)
	if err != nil {
		return 0, 0, fmt.Errorf("bad size %q", s)
	}
	h := w
	if found {
		if h, err = strconv.Atoi(b); err != nil {
			return 0, 0, fmt.Errorf("bad size %q", s)
		}
	}
	return w, h, nil
}

func cmdAnalyze(args []string) error {
	fs := flag.NewFlagSet("analyze", flag.ExitOnError)
	words := fs.String("words", "", "wordlist file")
	pos, err := parseFlags(fs, args)
	if err != nil {
		return err
	}
	if len(pos) != 1 {
		return fmt.Errorf("analyze: expected one grid file")
	}
	g, err := readGrid(pos[0])
	if err != nil {
		return err
	}
	wl, _, err := loadWords(*words)
	if err != nil {
		return err
	}
	r := analyze.Analyze(g, wl, 8)
	if r.Entries == 0 {
		fmt.Println("no complete entries to analyse")
		return nil
	}
	fmt.Printf("%d/%d complete entries, avg score %.1f (lowest %d), %d not in the wordlist\n", r.Entries, r.Total, r.AvgScore, r.MinScore, r.NotInList)
	fmt.Printf("Scrabble value %.2f per letter; %s\n", r.Scrabble, r.Freshness)
	if r.Pangram {
		fmt.Println("pangram: every letter A-Z appears")
	} else {
		fmt.Printf("missing letters: %s\n", strings.Join(r.Missing, ""))
	}
	maxN := 1
	for _, b := range r.Histogram {
		maxN = max(maxN, b.Count)
	}
	for _, b := range r.Histogram {
		fmt.Printf("  %3d-%-3d %-30s %d\n", b.Lo, b.Hi, strings.Repeat("█", b.Count*30/maxN), b.Count)
	}
	var weak []string
	for _, e := range r.Weakest {
		weak = append(weak, fmt.Sprintf("%s(%d)", e.Word, e.Score))
	}
	fmt.Println("weakest:", strings.Join(weak, " "))
	for _, st := range r.Stems {
		fmt.Printf("shared stem: %s / %s\n", st[0], st[1])
	}
	return nil
}

var clueLine = regexp.MustCompile(`^\s*(\d+)\s*-?\s*([AaDd])[a-zA-Z]*\s*[.:)\-]?\s*(.*)$`)

// readClues parses lines like "1A: Clue", "1-Across. Clue" or "12 d) Clue".
func readClues(path string, g *grid.Grid) ([]string, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	slots := g.Layout().Slots
	clues := make([]string, len(slots))
	byKey := map[string]int{}
	for _, s := range slots {
		byKey[fmt.Sprintf("%d%c", s.Num, s.Dir.String()[0])] = s.ID
	}
	sc := bufio.NewScanner(f)
	n := 0
	for sc.Scan() {
		n++
		line := strings.TrimSpace(sc.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		m := clueLine.FindStringSubmatch(line)
		if m == nil {
			return nil, fmt.Errorf("%s:%d: expected a line like \"1A: Clue\", got %q", path, n, line)
		}
		key := m[1] + strings.ToUpper(m[2])
		id, ok := byKey[key]
		if !ok {
			return nil, fmt.Errorf("%s:%d: the grid has no entry %s", path, n, key)
		}
		clues[id] = m[3]
	}
	return clues, sc.Err()
}

func cmdExport(args []string) error {
	fs := flag.NewFlagSet("export", flag.ExitOnError)
	cluesPath := fs.String("clues", "", "clue file (lines like \"1A: Clue\")")
	title := fs.String("title", "", "puzzle title")
	author := fs.String("author", "", "author")
	out := fs.String("o", "", "output file (.puz or .ipuz)")
	pos, err := parseFlags(fs, args)
	if err != nil {
		return err
	}
	if len(pos) != 1 || *out == "" {
		return fmt.Errorf("export: usage: gridwright export grid.txt -o puzzle.puz [-clues clues.txt -title T -author A]")
	}
	g, err := readGrid(pos[0])
	if err != nil {
		return err
	}
	p := &puz.Puzzle{Grid: g, Title: *title, Author: *author}
	if *cluesPath != "" {
		if p.Clues, err = readClues(*cluesPath, g); err != nil {
			return err
		}
	}
	var b []byte
	switch strings.ToLower(filepath.Ext(*out)) {
	case ".puz":
		b, err = p.MarshalPuz()
	case ".ipuz", ".json":
		b, err = p.MarshalIpuz()
	default:
		return fmt.Errorf("export: output must end in .puz or .ipuz")
	}
	if err != nil {
		return err
	}
	if err := os.WriteFile(*out, b, 0o644); err != nil {
		return err
	}
	fmt.Fprintf(os.Stderr, "wrote %s (%d bytes)\n", *out, len(b))
	return nil
}

func cmdShow(args []string) error {
	if len(args) != 1 {
		return fmt.Errorf("show: expected one file")
	}
	data, err := os.ReadFile(args[0])
	if err != nil {
		return err
	}
	p, err := server.DecodeAny(args[0], data)
	if err != nil {
		return err
	}
	if p.Title != "" || p.Author != "" {
		fmt.Printf("%s — %s\n\n", p.Title, p.Author)
	}
	fmt.Print(p.Grid.String())
	slots := p.Grid.Layout().Slots
	for _, dir := range []grid.Dir{grid.Across, grid.Down} {
		fmt.Printf("\n%s\n", strings.ToUpper(dir.String()))
		for _, s := range slots {
			if s.Dir == dir {
				clue := ""
				if s.ID < len(p.Clues) {
					clue = p.Clues[s.ID]
				}
				fmt.Printf("%4d  %-24s %s\n", s.Num, clue, p.Grid.Pattern(s))
			}
		}
	}
	return nil
}
