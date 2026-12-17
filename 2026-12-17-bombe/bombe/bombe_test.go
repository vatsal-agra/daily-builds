package bombe

import (
	"math/bits"
	"math/rand"
	"os"
	"strings"
	"testing"

	"bombe/enigma"
	"bombe/menu"
)

func heldoutRaw(t testing.TB) string {
	b, err := os.ReadFile("../tests/testdata/heldout.txt")
	if err != nil {
		t.Fatal(err)
	}
	s := string(b)
	return s[strings.Index(s, "----")+4:]
}

func heldout(t testing.TB) string { return enigma.Clean(heldoutRaw(t)) }

// passage returns about n letters of held-out text starting at a word
// boundary (real messages do not start mid-word).
func passage(t testing.TB, rng *rand.Rand, n int) string {
	raw := heldoutRaw(t)
	for {
		i := rng.Intn(len(raw) - 4*n)
		j := strings.IndexAny(raw[i:], " \n")
		if j < 0 {
			continue
		}
		p := enigma.Clean(raw[i+j:])
		if len(p) >= n {
			return p[:n]
		}
	}
}

func randKey(rng *rand.Rand, pairs int) enigma.Key {
	perm := rng.Perm(5)
	k := enigma.Key{Reflector: "B", Plugboard: enigma.IdentityPlugboard()}
	for i := 0; i < 3; i++ {
		k.Rotors[i] = enigma.StandardRotors[perm[i]]
		k.Rings[i], k.Positions[i] = rng.Intn(26), rng.Intn(26)
	}
	l := rng.Perm(26)
	for i := 0; i < pairs; i++ {
		k.Plugboard[l[2*i]], k.Plugboard[l[2*i+1]] = l[2*i+1], l[2*i]
	}
	return k
}

// trueState returns the Bombe hypothesis (core offsets before the window
// plus wheel-motion hypothesis) that describes the real machine over the
// menu window starting at message index start.
func trueState(k enigma.Key, m menu.Menu) ([3]int, hyp, bool) {
	span := m.Edges[len(m.Edges)-1].Offset - m.Start + 1
	mc := enigma.MustNew(k)
	for j := 0; j < m.Start; j++ {
		mc.Step()
	}
	core := func(p [3]int) [3]int {
		return [3]int{(p[0] - k.Rings[0] + 26) % 26, (p[1] - k.Rings[1] + 26) % 26, (p[2] - k.Rings[2] + 26) % 26}
	}
	c0 := core(mc.Positions())
	var after [][3]int
	for s := 1; s <= span; s++ {
		mc.Step()
		after = append(after, core(mc.Positions()))
	}
	for pre := 0; pre < 3; pre++ {
		dl0, dm0 := []int{0, 0, 1}[pre], []int{0, 1, 1}[pre]
		base := [3]int{(c0[0] + dl0) % 26, (c0[1] + dm0) % 26, c0[2]}
		for _, h := range hypotheses(m, enigma.NotchMask(k.Rotors[2]), true, true, false) {
			ok := true
			for s := 1; s <= span && ok; s++ {
				dl, dm := shift(h.steps, h.dbl, s)
				ok = after[s-1] == [3]int{(base[0] + dl) % 26, (base[1] + dm) % 26, (base[2] + s) % 26}
			}
			if ok {
				return base, h, true
			}
		}
	}
	return c0, hyp{}, false
}

// Soundness: whatever the key, the Bombe must stop at the true position with
// the true stecker of the test letter (if the menu's assumptions hold).
func TestBombeNeverMissesTruePosition(t *testing.T) {
	rng := rand.New(rand.NewSource(1940))
	text := heldout(t)
	checked := 0
	for trial := 0; trial < 25; trial++ {
		k := randKey(rng, 10)
		off := rng.Intn(len(text) - 200)
		plain := text[off : off+120]
		ct := enigma.MustNew(k).Encrypt(plain)
		pos := rng.Intn(60)
		crib := plain[pos : pos+14]
		if len(menu.Crash(ct, crib, pos)) > 0 {
			t.Fatal("true crib position crashes: impossible")
		}
		m, err := menu.Best(ct, crib, pos, 14)
		if err != nil {
			t.Fatal(err)
		}
		core, h, ok := trueState(k, m)
		if !ok {
			t.Fatalf("trial %d: real wheel motion not covered by any hypothesis", trial)
		}
		res, err := Run(m, Config{Orders: [][3]string{k.Rotors}, Turnover: true, DoubleStep: h.dbl > 0, MaxStops: 10000000})
		if err != nil {
			t.Fatal(err)
		}
		found := false
		for _, s := range res.Stops {
			if s.Core == core && s.Steps == h.steps && s.DoubleAt == h.dbl && s.Stecker == k.Plugboard[m.TestLetter] {
				found = true
			}
		}
		if !found {
			t.Fatalf("trial %d: true stop missing (core %v hyp %+v key %s)", trial, core, h, k)
		}
		checked++
	}
	if checked < 20 {
		t.Fatalf("only %d trials were in-model", checked)
	}
}

// End to end: ciphertext + crib -> key and plaintext, with the true wheel
// order hidden among several decoys.
func TestBreakRecoversKey(t *testing.T) {
	rng := rand.New(rand.NewSource(1942))
	orders := enigma.WheelOrders(enigma.StandardRotors)
	solved := 0
	trials := 6
	for trial := 0; trial < trials; trial++ {
		k := randKey(rng, 10)
		plain := passage(t, rng, 150+rng.Intn(100))
		ct := enigma.MustNew(k).Encrypt(plain)
		pos := rng.Intn(40)
		crib := plain[pos : pos+22]
		// true order + 5 random decoys
		test := [][3]string{k.Rotors}
		for _, i := range rng.Perm(len(orders))[:6] {
			if orders[i] != k.Rotors && len(test) < 6 {
				test = append(test, orders[i])
			}
		}
		rep, err := Break(ct, crib, BreakOptions{CribPos: pos, Config: Config{Orders: test, Turnover: true}})
		if err != nil {
			t.Logf("trial %d: %v", trial, err)
			continue
		}
		best := rep.Solutions[0]
		if best.Plaintext != plain {
			t.Logf("trial %d: wrong plaintext\n got %s\nwant %s\n key %s\ntrue %s", trial, best.Plaintext, plain, best.Key, k)
			continue
		}
		if best.Key.Rotors != k.Rotors {
			t.Fatalf("plaintext right but wheel order wrong?")
		}
		solved++
	}
	if solved < trials {
		t.Fatalf("solved %d/%d", solved, trials)
	}
}

func TestNoDiagonalStillSound(t *testing.T) {
	rng := rand.New(rand.NewSource(77))
	text := heldout(t)
	k := randKey(rng, 10)
	plain := text[1000:1100]
	ct := enigma.MustNew(k).Encrypt(plain)
	m, _ := menu.Best(ct, plain[:14], 0, 14)
	core, h, ok := trueState(k, m)
	if !ok {
		t.Fatal("motion not modelled")
	}
	with, _ := Run(m, Config{Orders: [][3]string{k.Rotors}, Turnover: true})
	without, err := Run(m, Config{Orders: [][3]string{k.Rotors}, Turnover: true, NoDiagonal: true, MaxStops: 5000000})
	t.Logf("with %d raw, without %d raw, err %v", with.RawStops, without.RawStops, err)
	if without.RawStops < with.RawStops {
		t.Fatalf("diagonal board should not increase stops: %d vs %d", with.RawStops, without.RawStops)
	}
	found := false
	for _, s := range without.Stops {
		if s.Core == core && s.Steps == h.steps && s.DoubleAt == h.dbl {
			found = true
		}
	}
	if !found {
		t.Fatal("no-diagonal run missed the true position")
	}
}

// A double step inside the menu window is outside the first pass's model;
// Break must find the key on its second (double-step) pass.
func TestBreakDoubleStepInsideMenu(t *testing.T) {
	rng := rand.New(rand.NewSource(1943))
	plain := passage(t, rng, 160)
	// I-II-III, middle at D (one before II's notch E), right three before
	// III's notch V: the middle steps on key 4 and double-steps on key 5,
	// carrying the left wheel — inside any menu that covers keys 1..20.
	k, err := enigma.ParseKey("B", "I-II-III", "AAA", "QDS", "AR BY CU DH EQ FS GL IP JX KN")
	if err != nil {
		t.Fatal(err)
	}
	ct := enigma.MustNew(k).Encrypt(plain)
	crib := plain[:20]
	m, _ := menu.Best(ct, crib, 0, 20)
	if m.Start > 3 || m.Start+m.Len < 6 {
		t.Skipf("menu window %d..%d avoids the double step", m.Start, m.Start+m.Len-1)
	}
	var logs []string
	rep, err := Break(ct, crib, BreakOptions{CribPos: 0, Config: Config{Orders: [][3]string{{"I", "II", "III"}, {"III", "II", "I"}}, Turnover: true},
		Log: func(s string) { logs = append(logs, s) }})
	if err != nil {
		t.Fatalf("%v\n%s", err, strings.Join(logs, "\n"))
	}
	if rep.Solutions[0].Plaintext != plain {
		t.Fatalf("wrong plaintext %s", rep.Solutions[0].Plaintext)
	}
	if rep.Passes != 2 || rep.Solutions[0].Stop.DoubleAt == 0 {
		t.Fatalf("expected the double-step pass to find it (passes %d, stop %+v)", rep.Passes, rep.Solutions[0].Stop)
	}
}

// Naval wheels VI–VIII carry at M and Z, so a 20-letter window often holds
// two middle-wheel steps. Soundness must hold for every kind of motion,
// including double steps (searched with DoubleStep on).
func TestBombeSoundNavalWheelsAndAllMotions(t *testing.T) {
	rng := rand.New(rand.NewSource(1944))
	twoSteps, doubles := 0, 0
	for trial := 0; trial < 30; trial++ {
		k := enigma.RandomKey(rng, false, 10)
		if trial%3 != 2 { // force a VI–VIII fast wheel most of the time
			k.Rotors[2] = []string{"VI", "VII", "VIII"}[rng.Intn(3)]
			if k.Rotors[2] == k.Rotors[0] || k.Rotors[2] == k.Rotors[1] {
				continue
			}
		}
		plain := passage(t, rng, 120)
		ct := enigma.MustNew(k).Encrypt(plain)
		pos := rng.Intn(60)
		m, err := menu.Best(ct, plain[pos:pos+22], pos, 20)
		if err != nil {
			t.Fatal(err)
		}
		core, h, ok := trueState(k, m)
		if !ok {
			t.Fatalf("trial %d: motion not modelled (key %s)", trial, k)
		}
		if bits.OnesCount32(h.steps) >= 2 {
			twoSteps++
		}
		if h.dbl > 0 {
			doubles++
		}
		res, err := Run(m, Config{Orders: [][3]string{k.Rotors}, Reflectors: []string{k.Reflector}, Turnover: true, DoubleStep: true, MaxStops: 1 << 30})
		if err != nil {
			t.Fatal(err)
		}
		found := false
		for _, s := range res.Stops {
			if s.Core == core && s.Steps == h.steps && s.DoubleAt == h.dbl && s.Stecker == k.Plugboard[m.TestLetter] {
				found = true
			}
		}
		if !found {
			t.Fatalf("trial %d: true stop missing (core %v hyp %+v key %s)", trial, core, h, k)
		}
	}
	t.Logf("windows with two middle steps: %d, with a double step: %d", twoSteps, doubles)
	if twoSteps == 0 {
		t.Fatal("test never exercised two middle steps")
	}
}

// The reviewer's reproduction: fast wheel VI carrying twice inside the crib.
func TestBreakTwoCarriesNavalWheel(t *testing.T) {
	plain := enigma.Clean("WETTERVORHERSAGEFUERDIENORDSEE WIND AUS SUEDWEST STAERKE FUENF SICHT GUT SEEGANG MAESSIG KEINE BESONDEREN EREIGNISSE")
	k, _ := enigma.ParseKey("B", "I-II-VI", "AAA", "AAK", "AV BS CG DL FU HZ IN KM OW RX")
	ct := enigma.MustNew(k).Encrypt(plain)
	rep, err := Break(ct, "WETTERVORHERSAGEFUER", BreakOptions{CribPos: 0, Config: Config{Orders: [][3]string{{"I", "II", "VI"}, {"II", "I", "VI"}}, Turnover: true}})
	if err != nil {
		t.Fatal(err)
	}
	if rep.Solutions[0].Plaintext != plain {
		t.Fatalf("got %s", rep.Solutions[0].Plaintext)
	}
	if bits.OnesCount32(rep.Solutions[0].Stop.Steps) < 2 {
		t.Fatalf("expected a two-step hypothesis, got %+v", rep.Solutions[0].Stop)
	}
}

// M4: the Greek wheel never moves, so Greek wheel + thin reflector act as
// one of 26 "virtual reflectors"; the Bombe searches all of them.
func TestBreakM4(t *testing.T) {
	rng := rand.New(rand.NewSource(1945))
	plain := passage(t, rng, 180)
	k, err := enigma.ParseKey("B-THIN", "BETA-II-IV-I", "HAQX", "RCSD", "AT BL DF GJ HM NW OP QY RZ VX")
	if err != nil {
		t.Fatal(err)
	}
	ct := enigma.MustNew(k).Encrypt(plain)
	rep, err := Break(ct, plain[10:32], BreakOptions{CribPos: 10, Config: Config{Greek: "BETA", Reflectors: []string{"B-THIN"},
		Orders: [][3]string{{"II", "IV", "I"}, {"IV", "II", "I"}}, Turnover: true}})
	if err != nil {
		t.Fatal(err)
	}
	best := rep.Solutions[0]
	if best.Plaintext != plain || best.Key.Plugboard != k.Plugboard || best.Key.Greek != "BETA" {
		t.Fatalf("got %s / %s", best.Key, best.Plaintext[:40])
	}
	// the recovered (equivalent) key must decrypt identically on a fresh M4
	if enigma.MustNew(best.Key).Encrypt(ct) != plain {
		t.Fatal("recovered M4 key does not decrypt")
	}
}
