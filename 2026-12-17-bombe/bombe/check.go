package bombe

import (
	"errors"
	"sort"

	"bombe/enigma"
	"bombe/menu"
	"bombe/ngram"
)

// Solution is a fully recovered key and decrypt.
type Solution struct {
	Key       enigma.Key
	Plaintext string
	Score     float64 // mean trigram log-probability of the decrypt
	Stop      Stop
	FromCrib  int  // stecker pairs (incl. self-steckers) deduced from the crib
	CribOK    bool // decrypt reproduces the whole crib at its position
	Confident bool // reads as language AND enough text beyond the crib to judge
}

// MinJudge is how many letters beyond the crib a decrypt needs before its
// n-gram score means anything: on shorter texts the plugboard hill-climb
// can make almost anything look English.
const MinJudge = 40

// IsConfident reports whether a decrypt of n letters with a crib of c
// letters and the given trigram score should be called readable.
func IsConfident(score float64, n, c int) bool {
	return n-c >= MinJudge && score > Confident
}

// Candidate is a (stop, ring setting, start position) combination that
// survived stecker extension over the whole crib, with a partial plugboard.
type Candidate struct {
	Stop  Stop
	Key   enigma.Key // plugboard not yet filled
	Plug  [26]int    // -1 = not determined by the crib
	Known int
	Score float64 // trigram score with undetermined letters left unsteckered
}

// offsets returns the scrambler-table offset used at every message index
// for a candidate key (wheel order fixed by the table).
func offsets(k enigma.Key, n int) []int {
	out := make([]int, n)
	offsetsInto(k, out)
	return out
}

func offsetsInto(k enigma.Key, out []int) {
	midN, rightN := enigma.NotchMask(k.Rotors[1]), enigma.NotchMask(k.Rotors[2])
	q := k.Positions
	for j := range out {
		q = enigma.StepPositions(midN, rightN, q)
		out[j] = idx((q[0]-k.Rings[0]+26)%26, (q[1]-k.Rings[1]+26)%26, (q[2]-k.Rings[2]+26)%26) * 26
	}
}

// perStop bounds how many ring/start candidates one stop may contribute
// (the best-scoring ones); weak menus otherwise flood the checker.
const perStop = 8

// keepBest inserts c into list (sorted by descending score), dropping
// duplicates of an identical decrypt score and keeping at most n entries.
func keepBest(list []Candidate, c Candidate, n int) []Candidate {
	for _, x := range list {
		if x.Score == c.Score {
			return list
		}
	}
	i := sort.Search(len(list), func(i int) bool { return list[i].Score < c.Score })
	if i >= n {
		return list
	}
	list = append(list, Candidate{})
	copy(list[i+1:], list[i:])
	list[i] = c
	if len(list) > n {
		list = list[:n]
	}
	return list
}

// Candidates plays the role of Bletchley's checking machine for one stop: it
// finds ring settings consistent with the stop's turnover hypothesis, walks
// the wheels back over the crib, extends the stecker deductions over every
// crib letter (rejecting contradictions) and, for survivors, walks back to
// the message start and scores the partial decrypt. A false stop yields no
// candidates.
func Candidates(cipher, crib string, m menu.Menu, st Stop) ([]Candidate, error) {
	steck, err := Steckers(m, st)
	if err != nil {
		return nil, nil // inconsistent stop: simply false
	}
	table, err := scramblerTable(st.Order, st.Reflector, st.Greek, st.GreekCore)
	if err != nil {
		return nil, err
	}
	midN, rightN := enigma.NotchMask(st.Order[1]), enigma.NotchMask(st.Order[2])
	ct := ngram.ToIdx(cipher)
	cr := ngram.ToIdx(crib)
	if m.CribPos+len(cr) > len(ct) {
		return nil, errors.New("crib runs past the end of the message")
	}
	span := m.Edges[len(m.Edges)-1].Offset - m.Start + 1
	cribEnd := m.CribPos + len(cr) // exclusive
	var out []Candidate
	seen := map[[6]int]bool{}
	perms := make([]int, len(ct))
	full := make([]int, len(ct))
	buf := make([]byte, len(ct))
	// The Bombe only constrains the core offsets AFTER each key press of the
	// window. Hypothesis "no movement at middle offset M" also covers a real
	// machine whose middle wheel sat at M-1 and stepped on the very first key
	// press, so those pre-window states are tried too (pre).
	for rr := 0; rr < 26; rr++ {
		for mr := 0; mr < 26; mr++ {
			for pre := 0; pre < 3; pre++ {
				// pre 0: the window starts at the core offsets themselves; pre 1:
				// the middle wheel sat one behind and stepped on key press 1; pre
				// 2: middle and left sat one behind and double-stepped on press 1.
				dl0, dm0 := [3]int{0, 0, 1}[pre], [3]int{0, 1, 1}[pre]
				// (every pre-state is checked below against the cores the
				// Bombe actually used after each press)
				rings := [3]int{0, mr, rr}
				w := [3]int{(st.Core[0] - dl0 + 26) % 26, (st.Core[1] - dm0 + mr + 26) % 26, (st.Core[2] + rr) % 26}
				core := func(q [3]int) int {
					return idx((q[0]-rings[0]+26)%26, (q[1]-rings[1]+26)%26, (q[2]-rings[2]+26)%26) * 26
				}
				// The real stepping must match the hypothesis over the window.
				ok := true
				p := w
				for s := 1; s <= span; s++ {
					p = enigma.StepPositions(midN, rightN, p)
					dl, dmv := shift(st.Steps, st.DoubleAt, s)
					if core(p) != idx(st.Core[0]+dl, st.Core[1]+dmv, st.Core[2]+s)*26 {
						ok = false
						break
					}
				}
				if !ok {
					continue
				}
				// Walk back to the crib start (states before its first key press).
				states := [][3]int{w}
				for s := m.CribPos; s < m.Start && len(states) > 0; s++ {
					var next [][3]int
					for _, q := range states {
						next = append(next, enigma.PrevPositions(midN, rightN, q)...)
					}
					states = dedupe(next)
				}
				for _, cs := range states {
					// scrambler offsets over the crib
					q := cs
					for j := m.CribPos; j < cribEnd; j++ {
						q = enigma.StepPositions(midN, rightN, q)
						perms[j] = core(q)
					}
					plug, n, ok := extend(steck, cr, ct, m.CribPos, perms, table)
					if !ok {
						continue
					}
					// Survivor: walk back to the message start.
					starts := [][3]int{cs}
					for s := 0; s < m.CribPos && len(starts) > 0; s++ {
						var next [][3]int
						for _, q := range starts {
							next = append(next, enigma.PrevPositions(midN, rightN, q)...)
						}
						starts = dedupe(next)
					}
					for _, start := range starts {
						sig := [6]int{rings[0], rings[1], rings[2], start[0], start[1], start[2]}
						if seen[sig] {
							continue
						}
						seen[sig] = true
						k := enigma.Key{Reflector: st.Reflector, Greek: st.Greek, GreekPos: st.GreekCore,
							Rotors: st.Order, Rings: rings, Positions: start}
						offsetsInto(k, full)
						c := Candidate{Stop: st, Key: k, Plug: plug, Known: n}
						c.Score = ngram.English.TrigramScore(decryptInto(buf, ct, full, table, fillSelf(plug)))
						out = keepBest(out, c, perStop)
					}
				}
			}
		}
	}
	return out, nil
}

// Finish completes a candidate's plugboard by hill-climbing over the letters
// the crib left undetermined, then verifies the key on a real machine.
func Finish(cipher, crib string, cribPos int, c Candidate) (Solution, error) {
	ct := ngram.ToIdx(cipher)
	table, err := scramblerTable(c.Stop.Order, c.Stop.Reflector, c.Stop.Greek, c.Stop.GreekCore)
	if err != nil {
		return Solution{}, err
	}
	plug := climb(ct, offsets(c.Key, len(ct)), table, c.Plug)
	k := c.Key
	for i := 0; i < 26; i++ {
		k.Plugboard[i] = plug[i]
	}
	sol := Solution{Key: k, Stop: c.Stop, FromCrib: c.Known}
	mach, err := enigma.New(k)
	if err != nil {
		return sol, err
	}
	sol.Plaintext = mach.Encrypt(cipher)
	sol.Score = ngram.English.TrigramScore(ngram.ToIdx(sol.Plaintext))
	sol.CribOK = cribPos+len(crib) <= len(sol.Plaintext) && sol.Plaintext[cribPos:cribPos+len(crib)] == crib
	sol.Confident = IsConfident(sol.Score, len(sol.Plaintext), len(crib))
	if !sol.CribOK {
		return sol, errors.New("decrypt does not reproduce the crib")
	}
	return sol, nil
}

func dedupe(s [][3]int) [][3]int {
	seen := map[[3]int]bool{}
	var out [][3]int
	for _, x := range s {
		if !seen[x] {
			seen[x] = true
			out = append(out, x)
		}
	}
	return out
}

// extend propagates stecker knowledge over every crib letter using the exact
// scrambler at each message index until nothing changes. It returns the
// partial plugboard (-1 = unknown), the number of known letters, and false
// on contradiction.
func extend(seed [26]int, crib, ct []byte, pos int, perms []int, table []byte) ([26]int, int, bool) {
	plug := seed
	set := func(a, b int) bool {
		if plug[a] == b && plug[b] == a {
			return true
		}
		if plug[a] != -1 || plug[b] != -1 {
			return false
		}
		plug[a], plug[b] = b, a
		return true
	}
	// verify seed symmetric
	for a := 0; a < 26; a++ {
		if plug[a] >= 0 && plug[plug[a]] != a {
			return plug, 0, false
		}
	}
	for changed := true; changed; {
		changed = false
		for i := range crib {
			j := pos + i
			S := table[perms[j] : perms[j]+26]
			p, c := int(crib[i]), int(ct[j])
			// c = P(S(P(p)))  <=>  P(c) = S(P(p))
			if plug[p] >= 0 {
				want := int(S[plug[p]])
				if plug[c] != want {
					if !set(c, want) {
						return plug, 0, false
					}
					changed = true
				}
			}
			if plug[c] >= 0 {
				want := int(S[plug[c]])
				if plug[p] != want {
					if !set(p, want) {
						return plug, 0, false
					}
					changed = true
				}
			}
		}
	}
	n := 0
	for _, v := range plug {
		if v >= 0 {
			n++
		}
	}
	return plug, n, true
}

func fillSelf(p [26]int) [26]int {
	for i := range p {
		if p[i] < 0 {
			p[i] = i
		}
	}
	return p
}

func decrypt(ct []byte, perms []int, table []byte, plug [26]int) []byte {
	return decryptInto(make([]byte, len(ct)), ct, perms, table, plug)
}

func decryptInto(out, ct []byte, perms []int, table []byte, plug [26]int) []byte {
	for j, c := range ct {
		out[j] = byte(plug[table[perms[j]+plug[c]]])
	}
	return out
}

// climb completes the plugboard: letters the crib left unknown are paired
// (or left unsteckered) by greedy hill-climbing on the trigram score.
func climb(ct []byte, perms []int, table []byte, partial [26]int) [26]int {
	var free []int
	for i, v := range partial {
		if v < 0 {
			free = append(free, i)
		}
	}
	plug := fillSelf(partial)
	score := ngram.English.TrigramScore(decrypt(ct, perms, table, plug))
	for improved := true; improved; {
		improved = false
		for ai := 0; ai < len(free); ai++ {
			for bi := ai + 1; bi < len(free); bi++ {
				a, b := free[ai], free[bi]
				trial := plug
				pa, pb := trial[a], trial[b]
				switch {
				case pa == b: // disconnect a-b
					trial[a], trial[b] = a, b
				default:
					// break any existing cables on a and b, then connect them
					if pa != a {
						trial[pa] = pa
					}
					if pb != b {
						trial[pb] = pb
					}
					trial[a], trial[b] = b, a
				}
				s := ngram.English.TrigramScore(decrypt(ct, perms, table, trial))
				if s > score+1e-12 {
					plug, score, improved = trial, s, true
				}
			}
		}
	}
	return plug
}
