package bombe

import (
	"errors"
	"fmt"
	"sort"
	"time"

	"bombe/menu"
)

// BreakOptions configures an end-to-end crib attack.
type BreakOptions struct {
	Config
	CribPos      int // -1: drag the crib and try every non-crashing position
	MaxMenuLen   int // longest menu window (default 20)
	MaxPositions int // crib positions to try when dragging (default 8)
	Refine       int // candidates refined by plugboard hill-climbing (default 6)
	Log          func(string)
}

// Report is the outcome of Break.
type Report struct {
	Solutions []Solution // verified, best first (distinct plaintexts)
	Runs      []Result
	Checked   int // confirmed stops sent to the checking machine
	Survivors int // stops with at least one ring setting surviving crib extension
	Elapsed   time.Duration
}

// Break recovers the key of an Enigma message from a crib: it chooses a
// menu, runs the Bombe, passes every stop through the checking machine and
// returns verified solutions.
func Break(cipher, crib string, opt BreakOptions) (Report, error) {
	t0 := time.Now()
	var rep Report
	cipher, crib = menu.Clean(cipher), menu.Clean(crib)
	if len(crib) < 2 {
		return rep, errors.New("crib must have at least 2 letters")
	}
	if len(cipher) < len(crib) {
		return rep, errors.New("crib is longer than the ciphertext")
	}
	if opt.MaxMenuLen <= 0 {
		opt.MaxMenuLen = 20
	}
	if opt.MaxPositions <= 0 {
		opt.MaxPositions = 8
	}
	if opt.Refine <= 0 {
		opt.Refine = 6
	}
	logf := func(f string, a ...any) {
		if opt.Log != nil {
			opt.Log(fmt.Sprintf(f, a...))
		}
	}
	var menus []menu.Menu
	if opt.CribPos >= 0 {
		m, err := menu.Best(cipher, crib, opt.CribPos, opt.MaxMenuLen)
		if err != nil {
			return rep, err
		}
		menus = append(menus, m)
	} else {
		for i, c := range menu.Drag(cipher, crib, opt.MaxMenuLen) {
			if i >= opt.MaxPositions {
				break
			}
			menus = append(menus, c.Menu)
		}
		if len(menus) == 0 {
			return rep, errors.New("the crib crashes at every position (some letter would encipher to itself)")
		}
	}
	var cands []Candidate
	var lastErr error
	for _, m := range menus {
		logf("crib at %d: %d-letter menu, %d loops, test letter %c", m.CribPos, m.Len, m.Loops, 'A'+m.TestLetter)
		res, err := Run(m, opt.Config)
		rep.Runs = append(rep.Runs, res)
		if err != nil {
			logf("  bombe: %v", err)
			lastErr = err
			continue
		}
		logf("  bombe: %d hypotheses tested, %d raw stops, %d confirmed, %.1fs", res.Tested, res.RawStops, len(res.Stops), res.Elapsed.Seconds())
		for _, st := range res.Stops {
			rep.Checked++
			cs, err := Candidates(cipher, crib, m, st)
			if err != nil {
				return rep, err
			}
			if len(cs) > 0 {
				rep.Survivors++
			}
			cands = append(cands, cs...)
			if len(cands) > 4*maxPool {
				cands = trim(cands, maxPool)
			}
		}
		if res.Cancelled {
			break
		}
	}
	cands = trim(cands, maxPool)
	sort.SliceStable(cands, func(i, j int) bool { return cands[i].Score > cands[j].Score })
	seen := map[string]bool{}
	for i := 0; i < len(cands) && i < opt.Refine*4 && len(rep.Solutions) < opt.Refine; i++ {
		c := cands[i]
		pos := c.Stop.CribPos
		sol, err := Finish(cipher, crib, pos, c)
		if err != nil {
			continue
		}
		if seen[sol.Plaintext] {
			continue
		}
		seen[sol.Plaintext] = true
		rep.Solutions = append(rep.Solutions, sol)
	}
	sort.SliceStable(rep.Solutions, func(i, j int) bool { return rep.Solutions[i].Score > rep.Solutions[j].Score })
	rep.Elapsed = time.Since(t0)
	if len(rep.Solutions) == 0 {
		if lastErr != nil && rep.Checked == 0 {
			return rep, lastErr
		}
		return rep, errors.New("no stop survived the checking machine (wrong crib, wrong position, or a turnover/double-step inside the menu: try --turnover or a different crib)")
	}
	return rep, nil
}

// maxPool is how many best-scoring candidates are kept across all stops.
const maxPool = 256

func trim(c []Candidate, n int) []Candidate {
	sort.SliceStable(c, func(i, j int) bool { return c[i].Score > c[j].Score })
	if len(c) > n {
		c = append([]Candidate(nil), c[:n]...)
	}
	return c
}
