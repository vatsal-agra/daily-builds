// Package attack implements a ciphertext-only attack on the Enigma in the
// spirit of Gillogly (1995) and Weierud & Sullivan (2005): no crib at all.
//
//  1. Wheel search: every wheel order × 17,576 start positions is tried with
//     ring settings AAA and an empty plugboard; the index of coincidence of
//     the "decrypt" ranks them (the right wheels leave English letter
//     frequencies partly visible even through an unknown plugboard).
//  2. Ring search: for the best candidates the right-hand ring setting (which
//     decides where the middle wheel turns over) is searched, keeping the
//     wheels' core offsets fixed.
//  3. Plugboard: greedy hill-climbing over cable pairs — first on IoC, then on
//     English trigram log-likelihood — followed by a final ring refinement.
package attack

import (
	"errors"
	"runtime"
	"sort"
	"sync"
	"sync/atomic"
	"time"

	"bombe/enigma"
	"bombe/ngram"
)

// Options configures a ciphertext-only attack.
type Options struct {
	Orders     [][3]string // default: the 60 Army wheel orders
	Reflectors []string    // default: B
	Keep       int         // wheel candidates kept after stage 1 (default 200)
	Climb      int         // candidates given the full plugboard climb (default 12)
	Workers    int
	Progress   func(stage string, done, total int64)
	Cancel     *atomic.Bool
}

// Result is the outcome of an attack.
type Result struct {
	Key       enigma.Key
	Plaintext string
	Score     float64 // trigram score of the plaintext
	IoC       float64
	Tested    int64
	Elapsed   time.Duration
}

type cand struct {
	order [3]string
	refl  string
	table []byte
	key   enigma.Key // rings + positions (plugboard identity)
	ioc   float64
}

// phases are the right-ring settings tried in the wheel search. Measured:
// trying {0, 9, 18} cost 3x and solved no extra keys (the failures are keys
// whose plugboard hides the frequent letters, which kills the IoC signal),
// so one phase is used; stage 2 and the final refinement fix the ring.
var phases = []int{0}

// MinLength is the shortest message the attack will attempt; below a few
// hundred letters the IoC signal through a plugboard is too weak.
const MinLength = 150

// Solve runs the attack on a ciphertext (non-letters are ignored).
func Solve(cipher string, opt Options) (Result, error) {
	t0 := time.Now()
	ct := ngram.ToIdx(cipher)
	if len(ct) < MinLength {
		return Result{}, errors.New("ciphertext too short for a ciphertext-only attack (need at least 150 letters; several hundred is realistic)")
	}
	if len(opt.Orders) == 0 {
		opt.Orders = enigma.WheelOrders(enigma.StandardRotors)
	}
	if len(opt.Reflectors) == 0 {
		opt.Reflectors = []string{"B"}
	}
	if opt.Keep <= 0 {
		opt.Keep = 3000
	}
	if opt.Climb <= 0 {
		opt.Climb = 25
	}
	if opt.Workers <= 0 {
		opt.Workers = runtime.GOMAXPROCS(0)
	}
	type job struct {
		order [3]string
		refl  string
	}
	var jobs []job
	for _, o := range opt.Orders {
		for _, r := range opt.Reflectors {
			if _, ok := enigma.Reflectors[r]; !ok {
				return Result{}, errors.New("unknown reflector " + r)
			}
			jobs = append(jobs, job{o, r})
		}
	}
	total := int64(len(jobs)) * 17576 * int64(len(phases))
	var done atomic.Int64
	var mu sync.Mutex
	var pool []cand
	ch := make(chan job)
	var wg sync.WaitGroup
	cancelled := func() bool { return opt.Cancel != nil && opt.Cancel.Load() }
	for w := 0; w < opt.Workers; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			buf := make([]byte, len(ct))
			for j := range ch {
				refl, err := enigma.ReflectorWiring(j.refl, "", 0)
				if err != nil {
					continue
				}
				table, err := enigma.ScramblerTable(j.order, refl)
				if err != nil {
					continue
				}
				var local []cand
				for p := 0; p < 17576 && !cancelled(); p++ {
					// The right ring decides where the middle wheel turns over.
					var bestK enigma.Key
					bestIoC := -1.0
					for _, rr := range phases {
						k := enigma.Key{Reflector: j.refl, Rotors: j.order, Rings: [3]int{0, 0, rr},
							Positions: [3]int{p / 676, p / 26 % 26, (p%26 + rr) % 26}, Plugboard: enigma.IdentityPlugboard()}
						if ioc := ngram.IoC(decrypt(buf, ct, k, table, &k.Plugboard)); ioc > bestIoC {
							bestK, bestIoC = k, ioc
						}
					}
					local = keep(local, cand{order: j.order, refl: j.refl, table: table, key: bestK, ioc: bestIoC}, opt.Keep)
				}
				mu.Lock()
				for _, c := range local {
					pool = keep(pool, c, opt.Keep)
				}
				mu.Unlock()
				d := done.Add(17576 * int64(len(phases)))
				if opt.Progress != nil {
					opt.Progress("wheels", d, total)
				}
			}
		}()
	}
	for _, j := range jobs {
		if cancelled() {
			break
		}
		ch <- j
	}
	close(ch)
	wg.Wait()
	if cancelled() {
		return Result{}, errors.New("cancelled")
	}

	// Stage 2: right ring setting (moves the middle wheel's turnover point)
	// with the wheels' core offsets held fixed.
	buf := make([]byte, len(ct))
	for i := range pool {
		c := &pool[i]
		best := c.key
		bestIoC := c.ioc
		coreR := (c.key.Positions[2] - c.key.Rings[2] + 26) % 26
		for rr := 0; rr < 26; rr++ {
			k := c.key
			k.Rings[2] = rr
			k.Positions[2] = (coreR + rr) % 26
			if v := ngram.IoC(decrypt(buf, ct, k, c.table, &k.Plugboard)); v > bestIoC {
				best, bestIoC = k, v
			}
		}
		c.key, c.ioc = best, bestIoC
		if opt.Progress != nil {
			opt.Progress("rings", int64(i+1), int64(len(pool)))
		}
	}
	sort.SliceStable(pool, func(i, j int) bool { return pool[i].ioc > pool[j].ioc })

	// Stage 3: plugboard hill-climb on the most promising candidates.
	var best Result
	best.Score = -1e18
	n := opt.Climb
	if n > len(pool) {
		n = len(pool)
	}
	for i := 0; i < n && !cancelled(); i++ {
		c := pool[i]
		k := c.key
		k.Plugboard = climb(ct, k, c.table, k.Plugboard, func(p []byte) float64 { return ngram.IoC(p) })
		k.Plugboard = climb(ct, k, c.table, k.Plugboard, ngram.English.TrigramScore)
		k = refineRings(ct, k, c.table)
		k.Plugboard = climb(ct, k, c.table, k.Plugboard, ngram.English.TrigramScore)
		pt := decrypt(buf, ct, k, c.table, &k.Plugboard)
		sc := ngram.English.TrigramScore(pt)
		if sc > best.Score {
			best = Result{Key: k, Plaintext: ngram.FromIdx(pt), Score: sc, IoC: ngram.IoC(pt)}
		}
		if opt.Progress != nil {
			opt.Progress("plugboard", int64(i+1), int64(n))
		}
	}
	best.Tested = total
	best.Elapsed = time.Since(t0)
	// Independent check on a real machine.
	m, err := enigma.New(best.Key)
	if err != nil {
		return best, err
	}
	best.Plaintext = m.Encrypt(ngram.FromIdx(ct))
	return best, nil
}

func keep(list []cand, c cand, n int) []cand {
	if len(list) >= n && c.ioc <= list[len(list)-1].ioc {
		return list
	}
	i := sort.Search(len(list), func(i int) bool { return list[i].ioc < c.ioc })
	list = append(list, cand{})
	copy(list[i+1:], list[i:])
	list[i] = c
	if len(list) > n {
		list = list[:n]
	}
	return list
}

// decrypt deciphers ct under k (wheel order fixed by table) into buf.
func decrypt(buf, ct []byte, k enigma.Key, table []byte, plug *enigma.Plugboard) []byte {
	midN, rightN := enigma.NotchMask(k.Rotors[1]), enigma.NotchMask(k.Rotors[2])
	q := k.Positions
	for j, c := range ct {
		q = enigma.StepPositions(midN, rightN, q)
		o := (((q[0]-k.Rings[0]+26)%26*26+(q[1]-k.Rings[1]+26)%26)*26 + (q[2]-k.Rings[2]+26)%26) * 26
		buf[j] = byte(plug[table[o+plug[c]]])
	}
	return buf
}

// climb greedily improves the plugboard: every pair of letters is tried as a
// new cable (breaking cables they already have), and an existing cable may
// be removed; the best improving move is applied until none remains.
func climb(ct []byte, k enigma.Key, table []byte, start enigma.Plugboard, fit func([]byte) float64) enigma.Plugboard {
	buf := make([]byte, len(ct))
	plug := start
	score := fit(decrypt(buf, ct, k, table, &plug))
	for {
		bestMove, bestScore := plug, score
		for a := 0; a < 26; a++ {
			for b := a + 1; b < 26; b++ {
				trial := plug
				if trial[a] == b {
					trial[a], trial[b] = a, b
				} else {
					if pa := trial[a]; pa != a {
						trial[pa] = pa
					}
					if pb := trial[b]; pb != b {
						trial[pb] = pb
					}
					trial[a], trial[b] = b, a
				}
				if s := fit(decrypt(buf, ct, k, table, &trial)); s > bestScore+1e-12 {
					bestMove, bestScore = trial, s
				}
			}
		}
		if bestScore <= score+1e-12 {
			return plug
		}
		plug, score = bestMove, bestScore
	}
}

// refineRings searches the middle and right ring settings with the
// plugboard in place, scoring by trigrams. The wheel search fixed the core
// offsets only up to the timing of turnovers, so the left and middle core
// offsets are also allowed to move by one in either direction (a double step
// placed one revolution early or late shows up exactly like that).
func refineRings(ct []byte, k enigma.Key, table []byte) enigma.Key {
	buf := make([]byte, len(ct))
	best := k
	bestScore := ngram.English.TrigramScore(decrypt(buf, ct, k, table, &k.Plugboard))
	core := [3]int{(k.Positions[0] - k.Rings[0] + 26) % 26, (k.Positions[1] - k.Rings[1] + 26) % 26, (k.Positions[2] - k.Rings[2] + 26) % 26}
	for dl := -1; dl <= 1; dl++ {
		for dm := -1; dm <= 1; dm++ {
			for mr := 0; mr < 26; mr++ {
				for rr := 0; rr < 26; rr++ {
					t := k
					t.Rings = [3]int{0, mr, rr}
					t.Positions = [3]int{(core[0] + dl + 26) % 26, (core[1] + dm + mr + 26) % 26, (core[2] + rr) % 26}
					if s := ngram.English.TrigramScore(decrypt(buf, ct, t, table, &t.Plugboard)); s > bestScore {
						best, bestScore = t, s
					}
				}
			}
		}
	}
	return best
}
