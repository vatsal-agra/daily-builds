package main

import (
	"errors"
	"flag"
	"fmt"
	"io"
	"math/rand"
	"strings"

	"bombe/bombe"
	"bombe/enigma"
	"bombe/menu"
)

// cmdExperiment measures what Welchman's diagonal board buys: the same menus
// are run with and without it over the same wheel orders, and the raw stops
// (positions where the test register did not fill) are counted.
func cmdExperiment(args []string, w io.Writer) error {
	fs := flag.NewFlagSet("experiment", flag.ContinueOnError)
	trials := fs.Int("trials", 6, "random messages/menus")
	cribLen := fs.Int("crib-len", 12, "menu length (letters)")
	orders := fs.Int("orders", 3, "wheel orders searched per trial (true order + decoys)")
	seed := fs.Int64("seed", 1941, "random seed")
	if err := parse(fs, args); err != nil {
		return err
	}
	if *trials < 1 || *trials > 100 {
		return errors.New("--trials must be 1..100")
	}
	if *cribLen < 4 || *cribLen > 26 {
		return errors.New("--crib-len must be 4..26")
	}
	if *orders < 1 || *orders > 60 {
		return errors.New("--orders must be 1..60")
	}
	rng := rand.New(rand.NewSource(*seed))
	all := enigma.WheelOrders(enigma.StandardRotors)
	fmt.Fprintf(w, "Diagonal-board experiment: %d trials, %d-letter menus, %d wheel order(s) each, no turnover hypotheses\n\n", *trials, *cribLen, *orders)
	fmt.Fprintln(w, " trial  loops  Turing est./order   stops w/o diagonal   stops with diagonal   reduction   true stop found")
	var sumWith, sumWithout int64
	for t := 0; t < *trials; t++ {
		// Controlled experiment: draw keys until the menu window has no
		// middle-wheel movement, so a single hypothesis per position is exact.
		var k enigma.Key
		var m menu.Menu
		for {
			k = randomArmyKey(rng, 10)
			plain := enigma.Clean(strings.Repeat(demoMessages[t%len(demoMessages)], 2))
			ct := enigma.MustNew(k).Encrypt(plain)
			pos := rng.Intn(40)
			var err error
			// best window of the requested length from a slightly longer crib
			m, err = menu.Best(ct, plain[pos:pos+*cribLen+6], pos, *cribLen)
			if err != nil {
				return err
			}
			if !middleMoves(k, m) {
				break
			}
		}
		ord := [][3]string{k.Rotors}
		for _, i := range rng.Perm(len(all)) {
			if len(ord) >= *orders {
				break
			}
			if all[i] != k.Rotors {
				ord = append(ord, all[i])
			}
		}
		cfg := bombe.Config{Orders: ord, MaxStops: 1 << 30}
		with, err := bombe.Run(m, cfg)
		if err != nil {
			return err
		}
		cfg.NoDiagonal = true
		without, err := bombe.Run(m, cfg)
		if err != nil {
			return err
		}
		mc := enigma.MustNew(k)
		for i := 0; i < m.Start; i++ {
			mc.Step()
		}
		p0 := mc.Positions()
		core := [3]int{(p0[0] - k.Rings[0] + 26) % 26, (p0[1] - k.Rings[1] + 26) % 26, (p0[2] - k.Rings[2] + 26) % 26}
		found := "NO"
		for _, s := range with.Stops {
			if s.Order == k.Rotors && s.Core == core && s.Stecker == k.Plugboard[m.TestLetter] {
				found = "yes"
			}
		}
		red := "∞"
		if with.RawStops > 0 {
			red = fmt.Sprintf("%.0f×", float64(without.RawStops)/float64(with.RawStops))
		}
		fmt.Fprintf(w, " %5d  %5d  %17.0f   %18d   %19d   %9s   %s\n", t+1, m.TestLoops, m.EstStops, without.RawStops, with.RawStops, red, found)
		sumWith += with.RawStops
		sumWithout += without.RawStops
	}
	fmt.Fprintf(w, "\ntotal raw stops: %d without the diagonal board, %d with it", sumWithout, sumWith)
	if sumWith > 0 {
		fmt.Fprintf(w, " (%.0f× fewer)", float64(sumWithout)/float64(sumWith))
	}
	fmt.Fprintln(w)
	return nil
}

// middleMoves reports whether the middle (or left) wheel moves during the
// menu's key presses.
func middleMoves(k enigma.Key, m menu.Menu) bool {
	mc := enigma.MustNew(k)
	for i := 0; i < m.Start; i++ {
		mc.Step()
	}
	p0 := mc.Positions()
	span := m.Edges[len(m.Edges)-1].Offset - m.Start + 1
	for i := 0; i < span; i++ {
		mc.Step()
		if p := mc.Positions(); p[0] != p0[0] || p[1] != p0[1] {
			return true
		}
	}
	return false
}
