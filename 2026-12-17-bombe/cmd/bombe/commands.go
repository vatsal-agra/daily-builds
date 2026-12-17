package main

import (
	"bombe/attack"
	"errors"
	"flag"
	"fmt"
	"io"
	"math/rand"
	"os"
	"strings"
	"sync"
	"time"

	"bombe/bombe"
	"bombe/enigma"
	"bombe/menu"
)

func keyFlags(fs *flag.FlagSet) func() (enigma.Key, error) {
	refl := fs.String("reflector", "B", "reflector: A, B, C, B-THIN, C-THIN")
	rot := fs.String("rotors", "I-II-III", "wheel order left-to-right, e.g. II-IV-V or BETA-II-IV-I (M4)")
	rings := fs.String("rings", "", "ring settings (letters AAA or numbers 01-01-01; default all A)")
	pos := fs.String("pos", "", "start positions (window letters, default all A)")
	plug := fs.String("plug", "", `plugboard pairs, e.g. "AV BS CG"`)
	return func() (enigma.Key, error) { return enigma.ParseKey(*refl, *rot, *rings, *pos, *plug) }
}

func cmdEncrypt(args []string, w io.Writer) error {
	fs := flag.NewFlagSet("encrypt", flag.ContinueOnError)
	key := keyFlags(fs)
	file := fs.String("file", "", "read text from a file")
	raw := fs.Bool("raw", false, "print without five-letter grouping")
	if err := parse(fs, args); err != nil {
		return err
	}
	k, err := key()
	if err != nil {
		return err
	}
	text, err := readText(fs, *file)
	if err != nil {
		return err
	}
	if enigma.Clean(text) == "" {
		return errors.New("text contains no letters A-Z")
	}
	out := enigma.MustNew(k).Encrypt(text)
	if *raw {
		fmt.Fprintln(w, out)
	} else {
		fmt.Fprintln(w, groups(out, 10))
	}
	return nil
}

type cribArgs struct {
	crib   *string
	at     *int
	file   *string
	maxLen *int
}

func addCrib(fs *flag.FlagSet, needAt bool) cribArgs {
	c := cribArgs{
		crib:   fs.String("crib", "", "guessed plaintext (letters only are used)"),
		file:   fs.String("file", "", "read the ciphertext from a file"),
		maxLen: fs.Int("menu-len", 20, "longest menu window"),
	}
	def := -1
	if needAt {
		def = 0
	}
	c.at = fs.Int("at", def, "message index where the crib starts (-1: drag)")
	return c
}

func (c cribArgs) load(fs *flag.FlagSet) (string, string, error) {
	if *c.maxLen < 2 || *c.maxLen > menu.MaxLen {
		return "", "", fmt.Errorf("--menu-len must be 2..%d (the Bombe models one revolution of the fast wheel)", menu.MaxLen)
	}
	if *c.at < -1 {
		return "", "", errors.New("--at must be a message index (0 or more), or -1 to drag the crib")
	}
	crib := menu.Clean(*c.crib)
	if crib == "" {
		return "", "", errors.New("--crib is required and must contain letters")
	}
	text, err := readText(fs, *c.file)
	if err != nil {
		return "", "", err
	}
	ct := menu.Clean(text)
	if len(ct) < len(crib) {
		return "", "", fmt.Errorf("ciphertext (%d letters) is shorter than the crib (%d)", len(ct), len(crib))
	}
	return ct, crib, nil
}

func cmdDrag(args []string, w io.Writer) error {
	fs := flag.NewFlagSet("drag", flag.ContinueOnError)
	c := addCrib(fs, false)
	top := fs.Int("top", 15, "positions to list")
	if err := parse(fs, args); err != nil {
		return err
	}
	ct, crib, err := c.load(fs)
	if err != nil {
		return err
	}
	total := len(ct) - len(crib) + 1
	cands := menu.Drag(ct, crib, *c.maxLen)
	fmt.Fprintf(w, "%d of %d positions survive the no-self-encipherment test\n", len(cands), total)
	if len(cands) == 0 {
		return nil
	}
	fmt.Fprintln(w, "  pos  loops  letters  window       ciphertext under crib")
	for i, cd := range cands {
		if i >= *top {
			fmt.Fprintf(w, "  ... %d more\n", len(cands)-i)
			break
		}
		m := cd.Menu
		fmt.Fprintf(w, "  %3d  %5d  %7d  %3d..%-3d     %s\n", cd.Pos, m.Loops, m.Letters, m.Start, m.Start+m.Len-1, ct[cd.Pos:cd.Pos+len(crib)])
	}
	return nil
}

func cmdMenu(args []string, w io.Writer) error {
	fs := flag.NewFlagSet("menu", flag.ContinueOnError)
	c := addCrib(fs, true)
	if err := parse(fs, args); err != nil {
		return err
	}
	ct, crib, err := c.load(fs)
	if err != nil {
		return err
	}
	m, err := menu.Best(ct, crib, *c.at, *c.maxLen)
	if err != nil {
		return err
	}
	fmt.Fprintf(w, "crib    %s\ncipher  %s\n", crib, ct[*c.at:*c.at+len(crib)])
	fmt.Fprint(w, m.Describe())
	return nil
}

type bombeArgs struct {
	orders, refl, greek *string
	noTurn, noDiag      *bool
	double              *bool
	workers             *int
	quiet               *bool
}

func addBombe(fs *flag.FlagSet) bombeArgs {
	return bombeArgs{
		orders:  fs.String("orders", "army", `wheel orders: "army" (60 of I-V), "naval" (336 of I-VIII) or a list "I-II-III,IV-V-I"`),
		refl:    fs.String("reflectors", "B", `reflectors to try, e.g. "B,C" (M4: B-THIN,C-THIN)`),
		greek:   fs.String("greek", "", "M4: Greek wheel BETA or GAMMA (searches its 26 positions)"),
		noTurn:  fs.Bool("no-turnover", false, "assume the middle wheel does not step inside the menu (faster, misses ~half of real keys)"),
		double:  fs.Bool("double-step", false, "also test double-step hypotheses in the first pass (break does a second pass automatically)"),
		noDiag:  fs.Bool("no-diagonal", false, "disable Welchman's diagonal board"),
		workers: fs.Int("workers", 0, "parallel workers (default: all CPUs)"),
		quiet:   fs.Bool("quiet", false, "no progress output"),
	}
}

func (b bombeArgs) config(w io.Writer) (bombe.Config, error) {
	cfg := bombe.Config{Turnover: !*b.noTurn, DoubleStep: *b.double && !*b.noTurn, NoDiagonal: *b.noDiag, Workers: *b.workers}
	switch strings.ToLower(*b.orders) {
	case "army", "":
		cfg.Orders = enigma.WheelOrders(enigma.StandardRotors)
	case "naval":
		cfg.Orders = enigma.WheelOrders(enigma.NavalRotors)
	default:
		for _, o := range strings.Split(*b.orders, ",") {
			parts := strings.Split(strings.ToUpper(strings.TrimSpace(o)), "-")
			if len(parts) != 3 {
				return cfg, fmt.Errorf("wheel order %q must be three wheels like I-II-III", o)
			}
			var ord [3]string
			copy(ord[:], parts)
			if ord[0] == ord[1] || ord[1] == ord[2] || ord[0] == ord[2] {
				return cfg, fmt.Errorf("wheel order %q repeats a wheel", o)
			}
			for _, n := range ord {
				if s, ok := enigma.Rotors[n]; !ok || s.Greek {
					return cfg, fmt.Errorf("unknown wheel %q in %q", n, o)
				}
			}
			cfg.Orders = append(cfg.Orders, ord)
		}
	}
	for _, r := range strings.Split(strings.ToUpper(*b.refl), ",") {
		r = strings.TrimSpace(r)
		if _, ok := enigma.Reflectors[r]; !ok {
			return cfg, fmt.Errorf("unknown reflector %q", r)
		}
		cfg.Reflectors = append(cfg.Reflectors, r)
	}
	if *b.greek != "" {
		cfg.Greek = strings.ToUpper(*b.greek)
		if s, ok := enigma.Rotors[cfg.Greek]; !ok || !s.Greek {
			return cfg, fmt.Errorf("unknown Greek wheel %q (BETA or GAMMA)", *b.greek)
		}
		if strings.EqualFold(strings.TrimSpace(*b.refl), "B") {
			cfg.Reflectors = []string{"B-THIN"}
		} else if strings.EqualFold(strings.TrimSpace(*b.refl), "C") {
			cfg.Reflectors = []string{"C-THIN"}
		}
		for _, r := range cfg.Reflectors {
			if !strings.HasSuffix(r, "THIN") {
				return cfg, fmt.Errorf("the M4 Greek wheel needs a thin reflector, not %s", r)
			}
		}
	} else {
		for _, r := range cfg.Reflectors {
			if strings.HasSuffix(r, "THIN") {
				return cfg, fmt.Errorf("thin reflector %s needs --greek BETA|GAMMA", r)
			}
		}
	}
	if !*b.quiet {
		last := time.Now()
		var mu sync.Mutex
		cfg.Progress = func(done, total int64) {
			mu.Lock()
			defer mu.Unlock()
			if time.Since(last) > 500*time.Millisecond || done == total {
				last = time.Now()
				fmt.Fprintf(os.Stderr, "\r  bombe %5.1f%%  (%d/%d)", 100*float64(done)/float64(total), done, total)
				if done == total {
					fmt.Fprintln(os.Stderr)
				}
			}
		}
	}
	return cfg, nil
}

func letter(i int) string { return string(rune('A' + i)) }

func cmdRun(args []string, w io.Writer) error {
	fs := flag.NewFlagSet("run", flag.ContinueOnError)
	c := addCrib(fs, true)
	b := addBombe(fs)
	limit := fs.Int("show", 40, "stops to print")
	if err := parse(fs, args); err != nil {
		return err
	}
	ct, crib, err := c.load(fs)
	if err != nil {
		return err
	}
	cfg, err := b.config(w)
	if err != nil {
		return err
	}
	m, err := menu.Best(ct, crib, *c.at, *c.maxLen)
	if err != nil {
		return err
	}
	fmt.Fprint(w, m.Describe())
	res, err := bombe.Run(m, cfg)
	if err != nil {
		return err
	}
	fmt.Fprintf(w, "tested %d positions×hypotheses in %.2fs: %d raw stops, %d confirmed stecker hypotheses\n",
		res.Tested, res.Elapsed.Seconds(), res.RawStops, len(res.Stops))
	for i, s := range res.Stops {
		if i >= *limit {
			fmt.Fprintf(w, "  ... %d more\n", len(res.Stops)-i)
			break
		}
		turn := "none"
		var ks []string
		for st := 2; st <= 26; st++ {
			if s.Steps&(1<<uint(st)) != 0 {
				ks = append(ks, fmt.Sprint(st))
			}
		}
		if len(ks) > 0 {
			turn = "key " + strings.Join(ks, ",")
		}
		if s.DoubleAt > 0 {
			turn += fmt.Sprintf(" dbl@%d", s.DoubleAt)
		}
		g := ""
		if s.Greek != "" {
			g = fmt.Sprintf(" %s@%s", s.Greek, letter(s.GreekCore))
		}
		fmt.Fprintf(w, "  %s %-12s%s core %s%s%s  middle steps: %-7s  %s<->%s\n", s.Reflector, strings.Join(s.Order[:], "-"), g,
			letter(s.Core[0]), letter(s.Core[1]), letter(s.Core[2]), turn, letter(m.TestLetter), letter(s.Stecker))
	}
	return nil
}

func printSolution(w io.Writer, rep bombe.Report, crib string) {
	best := rep.Solutions[0]
	conf := "readable English"
	switch {
	case len(best.Plaintext)-len(crib) < bombe.MinJudge:
		conf = fmt.Sprintf("UNVERIFIED: under %d letters beyond the crib, too little text to judge — check by eye", bombe.MinJudge)
	case !best.Confident:
		conf = "LOW CONFIDENCE: the decrypt does not read as English — check it by eye"
	}
	if rep.Passes > 1 {
		fmt.Fprintln(w, "(found on the double-step pass)")
	}
	fmt.Fprintf(w, "\nKEY RECOVERED (%d stops checked, %d survived the crib on the checking machine, %.1fs)\n",
		rep.Checked, rep.Survivors, rep.Elapsed.Seconds())
	fmt.Fprintf(w, "  %s\n", best.Key)
	fmt.Fprintf(w, "  (left ring fixed at A: ring settings are recovered up to the equivalence the cipher cannot distinguish)\n")
	fmt.Fprintf(w, "  crib at %d verified, %d plugboard letters deduced from the crib, rest by hill-climbing; trigram score %.3f (%s)\n\n",
		best.Stop.CribPos, best.FromCrib, best.Score, conf)
	fmt.Fprintln(w, groups(best.Plaintext, 10))
	if len(rep.Solutions) > 1 {
		fmt.Fprintf(w, "\n%d weaker alternative(s):\n", len(rep.Solutions)-1)
		for _, s := range rep.Solutions[1:] {
			diff, first := 0, -1
			for i := range s.Plaintext {
				if i < len(best.Plaintext) && s.Plaintext[i] != best.Plaintext[i] {
					diff++
					if first < 0 {
						first = i
					}
				}
			}
			from := first - 10
			if from < 0 {
				from = 0
			}
			to := from + 50
			if to > len(s.Plaintext) {
				to = len(s.Plaintext)
			}
			fmt.Fprintf(w, "  %.3f  %s\n         differs from the best in %d letters, from position %d: …%s…\n", s.Score, s.Key, diff, first, s.Plaintext[from:to])
		}
	}
}

func cmdBreak(args []string, w io.Writer) error {
	fs := flag.NewFlagSet("break", flag.ContinueOnError)
	c := addCrib(fs, false)
	b := addBombe(fs)
	maxPos := fs.Int("max-positions", 8, "crib positions to try when dragging")
	if err := parse(fs, args); err != nil {
		return err
	}
	ct, crib, err := c.load(fs)
	if err != nil {
		return err
	}
	cfg, err := b.config(w)
	if err != nil {
		return err
	}
	opt := bombe.BreakOptions{Config: cfg, CribPos: *c.at, MaxMenuLen: *c.maxLen, MaxPositions: *maxPos,
		Log: func(s string) { fmt.Fprintln(w, s) }}
	rep, err := bombe.Break(ct, crib, opt)
	if err != nil {
		return err
	}
	printSolution(w, rep, crib)
	return nil
}

var demoMessages = []string{
	"WEATHER REPORT FOR THE NORTH SEA WIND FROM THE SOUTH WEST FORCE FIVE VISIBILITY GOOD SEA STATE MODERATE NOTHING FURTHER TO REPORT",
	"TO THE COMMANDER OF THE SECOND FLOTILLA CONVOY SIGHTED AT DAWN HEADING EAST AT TEN KNOTS REQUEST ORDERS AND FUEL REPORT BY NOON",
	"SUPPLY COLUMN DELAYED BY HEAVY RAIN THE BRIDGE AT THE RIVER IS DAMAGED ENGINEERS EXPECT REPAIRS TO TAKE TWO DAYS HOLD POSITION",
}

func cmdDemo(args []string, w io.Writer) error {
	fs := flag.NewFlagSet("demo", flag.ContinueOnError)
	seed := fs.Int64("seed", 0, "random seed (0: time-based)")
	quiet := fs.Bool("quiet", false, "no progress output")
	if err := parse(fs, args); err != nil {
		return err
	}
	if *seed == 0 {
		*seed = time.Now().UnixNano() % 100000
	}
	rng := rand.New(rand.NewSource(*seed))
	k := randomArmyKey(rng, 10)
	plain := enigma.Clean(demoMessages[rng.Intn(len(demoMessages))])
	ct := enigma.MustNew(k).Encrypt(plain)
	crib := plain[:16]
	fmt.Fprintf(w, "demo seed %d\nsecret key   %s\nplaintext    %s\nciphertext   %s\n", *seed, k, plain, ct)
	fmt.Fprintf(w, "crib         %q at position 0 (a stereotyped opening)\n\n", crib)
	cfg := bombe.Config{Turnover: true}
	if !*quiet {
		b := addBombe(flag.NewFlagSet("x", flag.ContinueOnError))
		cfg, _ = b.config(w)
	}
	rep, err := bombe.Break(ct, crib, bombe.BreakOptions{Config: cfg, CribPos: 0, Log: func(s string) { fmt.Fprintln(w, s) }})
	if err != nil {
		return err
	}
	printSolution(w, rep, crib)
	best := rep.Solutions[0]
	if best.Plaintext == plain && best.Key.Plugboard == k.Plugboard {
		fmt.Fprintln(w, "\n✔ plaintext and plugboard match the secret key exactly")
	} else {
		fmt.Fprintln(w, "\n✘ recovered key differs from the secret key")
		return errors.New("demo failed to recover the key")
	}
	return nil
}

func randomArmyKey(rng *rand.Rand, pairs int) enigma.Key {
	perm := rng.Perm(5)
	var k enigma.Key
	k.Reflector = "B"
	for i := 0; i < 3; i++ {
		k.Rotors[i] = enigma.StandardRotors[perm[i]]
		k.Rings[i] = rng.Intn(26)
		k.Positions[i] = rng.Intn(26)
	}
	k.Plugboard = enigma.IdentityPlugboard()
	l := rng.Perm(26)
	for i := 0; i < pairs; i++ {
		k.Plugboard[l[2*i]], k.Plugboard[l[2*i+1]] = l[2*i+1], l[2*i]
	}
	return k
}

func cmdSolve(args []string, w io.Writer) error {
	fs := flag.NewFlagSet("solve", flag.ContinueOnError)
	file := fs.String("file", "", "read the ciphertext from a file")
	quiet := fs.Bool("quiet", false, "no progress output")
	orders := fs.String("orders", "army", `wheel orders: "army" or a list "I-II-III,IV-V-I"`)
	if err := parse(fs, args); err != nil {
		return err
	}
	text, err := readText(fs, *file)
	if err != nil {
		return err
	}
	ct := enigma.Clean(text)
	f, no := false, ""
	b := bombeArgs{orders: orders, refl: new(string), greek: &no, noTurn: &f, noDiag: &f, double: &f, workers: new(int), quiet: new(bool)}
	*b.refl = "B"
	*b.quiet = true
	cfg, err := b.config(w)
	if err != nil {
		return err
	}
	opt := attack.Options{Orders: cfg.Orders}
	if !*quiet {
		var mu sync.Mutex
		last := time.Now()
		opt.Progress = func(stage string, done, total int64) {
			mu.Lock()
			defer mu.Unlock()
			if time.Since(last) > 400*time.Millisecond || done == total {
				last = time.Now()
				fmt.Fprintf(os.Stderr, "\r  %-10s %5.1f%%", stage, 100*float64(done)/float64(total))
				if done == total {
					fmt.Fprintln(os.Stderr)
				}
			}
		}
	}
	fmt.Fprintf(w, "ciphertext-only attack on %d letters (no crib)\n", len(ct))
	res, err := attack.Solve(ct, opt)
	if err != nil {
		return err
	}
	conf := "readable English"
	if !bombe.IsConfident(res.Score, len(res.Plaintext), 0) {
		conf = "NO CONVINCING DECRYPT — the message may be too short or have too many plugboard cables for a cribless attack; try the Bombe with a crib"
	}
	fmt.Fprintf(w, "\nbest key  %s\n  IoC %.4f, trigram score %.3f (%s), %.1fs\n\n%s\n", res.Key, res.IoC, res.Score, conf, res.Elapsed.Seconds(), groups(res.Plaintext, 10))
	if !bombe.IsConfident(res.Score, len(res.Plaintext), 0) {
		return errors.New("no convincing decrypt")
	}
	return nil
}
