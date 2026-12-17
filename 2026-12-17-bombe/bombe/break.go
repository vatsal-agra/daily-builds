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
	CribPos      int // -1: drag the crib and try non-crashing positions, best menus first
	MaxMenuLen   int // longest menu window (default 20)
	MaxPositions int // crib positions to try when dragging (default 8)
	Refine       int // candidates refined by plugboard hill-climbing (default 6)
	Log          func(string)
}

// Confident is the trigram score (mean natural-log probability per
// trigram) above which a decrypt is treated as plainly readable language.
// English text scores about -8; uniformly random letters about -11.5.
const Confident = -9.6

// Report is the outcome of Break.
type Report struct {
	Solutions []Solution // verified, best first (distinct plaintexts)
	Runs      []Result
	Checked   int // confirmed stops sent to the checking machine
	Survivors int // stops with at least one ring setting surviving crib extension
	Passes    int // 1, or 2 when the double-step pass was needed
	DragTotal int // non-crashing crib positions (when dragging)
	Elapsed   time.Duration
}

// Break recovers the key of an Enigma message from a crib: it chooses a
// menu, runs the Bombe, passes every stop through the checking machine and
// returns verified solutions. If nothing is found and turnover hypotheses
// are on, it makes a second pass with the rarer double-step hypotheses.
func Break(cipher, crib string, opt BreakOptions) (Report, error) {
	t0 := time.Now()
	var rep Report
	cipher, crib = menu.Clean(cipher), menu.Clean(crib)
	if len(crib) < 2 {
		return rep, errors.New("crib must have at least 2 letters")
	}
	if len(cipher) < len(crib) {
		return rep, fmt.Errorf("crib (%d letters) is longer than the ciphertext (%d)", len(crib), len(cipher))
	}
	if opt.CribPos >= 0 && opt.CribPos+len(crib) > len(cipher) {
		return rep, fmt.Errorf("crib of %d letters does not fit at position %d of a %d-letter message", len(crib), opt.CribPos, len(cipher))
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
		all := menu.Drag(cipher, crib, opt.MaxMenuLen)
		if len(all) == 0 {
			return rep, errors.New("the crib crashes at every position (some letter would encipher to itself)")
		}
		for i, c := range all {
			if i >= opt.MaxPositions {
				break
			}
			menus = append(menus, c.Menu)
		}
		rep.DragTotal = len(all)
		logf("dragging: %d non-crashing positions, trying the best %d", len(all), len(menus))
	}
	var lastErr error
	pass := func(cfg Config) {
		rep.Passes++
		for _, m := range menus {
			logf("crib at %d: %d-letter menu, %d loop(s), test letter %c", m.CribPos, m.Len, m.Loops, 'A'+m.TestLetter)
			res, err := Run(m, cfg)
			rep.Runs = append(rep.Runs, res)
			if err != nil {
				logf("  bombe: %v", err)
				lastErr = err
				continue
			}
			logf("  bombe: %d hypotheses tested, %d raw stops, %d confirmed, %.1fs", res.Tested, res.RawStops, len(res.Stops), res.Elapsed.Seconds())
			var cands []Candidate
			for _, st := range res.Stops {
				rep.Checked++
				cs, err := Candidates(cipher, crib, m, st)
				if err != nil {
					lastErr = err
					continue
				}
				if len(cs) > 0 {
					rep.Survivors++
				}
				cands = append(cands, cs...)
				if len(cands) > 4*maxPool {
					cands = trim(cands, maxPool)
				}
			}
			cands = trim(cands, maxPool)
			found := rep.finish(cipher, crib, cands, opt.Refine)
			if found > 0 {
				logf("  checking machine: %d verified decrypt(s), best score %.2f", found, rep.Solutions[0].Score)
			}
			if res.Cancelled {
				return
			}
			// When dragging, stop at the first position that reads as language.
			if opt.CribPos < 0 && len(rep.Solutions) > 0 && rep.Solutions[0].Confident {
				return
			}
		}
	}
	pass(opt.Config)
	if len(rep.Solutions) == 0 && opt.Turnover && !opt.DoubleStep && !opt.OnlyDouble &&
		(opt.Cancel == nil || !opt.Cancel.Load()) {
		logf("no key found: second pass with the rarer double-step hypotheses")
		cfg := opt.Config
		cfg.OnlyDouble = true
		pass(cfg)
	}
	rep.Elapsed = time.Since(t0)
	if len(rep.Solutions) == 0 {
		if lastErr != nil && rep.Checked == 0 {
			return rep, lastErr
		}
		if opt.CribPos < 0 && rep.DragTotal > len(menus) {
			return rep, fmt.Errorf("no key found at the %d strongest of %d possible crib positions (raise MaxPositions / --max-positions to try more, or give the position)", len(menus), rep.DragTotal)
		}
		return rep, errors.New("no stop survived the checking machine (wrong crib or wrong position?)")
	}
	return rep, nil
}

// finish refines the best candidates into verified solutions, merging them
// into rep.Solutions (distinct plaintexts, best first). It returns how many
// new solutions were added.
func (rep *Report) finish(cipher, crib string, cands []Candidate, refine int) int {
	seen := map[string]bool{}
	for _, s := range rep.Solutions {
		seen[s.Plaintext] = true
	}
	added := 0
	for i := 0; i < len(cands) && i < refine*4 && added < refine; i++ {
		c := cands[i]
		sol, err := Finish(cipher, crib, c.Stop.CribPos, c)
		if err != nil || seen[sol.Plaintext] {
			continue
		}
		seen[sol.Plaintext] = true
		rep.Solutions = append(rep.Solutions, sol)
		added++
	}
	sort.SliceStable(rep.Solutions, func(i, j int) bool { return rep.Solutions[i].Score > rep.Solutions[j].Score })
	return added
}

// maxPool is how many best-scoring candidates are kept per menu.
const maxPool = 256

func trim(c []Candidate, n int) []Candidate {
	sort.SliceStable(c, func(i, j int) bool { return c[i].Score > c[j].Score })
	if len(c) > n {
		c = append([]Candidate(nil), c[:n]...)
	}
	return c
}
