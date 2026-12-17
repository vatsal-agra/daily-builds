package bombe

import (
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

// trueCore returns the core offsets before the key press at message index i
// and the turnover hypothesis that describes the window [i, i+span).
func trueState(k enigma.Key, start, span int) ([3]int, int, bool) {
	m := enigma.MustNew(k)
	for j := 0; j < start; j++ {
		m.Step()
	}
	p0 := m.Positions()
	core := func(p [3]int) [3]int {
		return [3]int{(p[0] - k.Rings[0] + 26) % 26, (p[1] - k.Rings[1] + 26) % 26, (p[2] - k.Rings[2] + 26) % 26}
	}
	c0 := core(p0)
	turn := 0
	for s := 1; s <= span; s++ {
		m.Step()
		c := core(m.Positions())
		if c[0] != c0[0] {
			return c0, 0, false // left wheel moved (double step): outside the Bombe's model
		}
		if c[1] != c0[1] {
			if c[1] != (c0[1]+1)%26 {
				return c0, 0, false
			}
			if turn == 0 {
				turn = s
			}
		}
	}
	if turn == 1 { // identical to "no movement" from the next middle position
		c0[1] = (c0[1] + 1) % 26
		turn = 0
	}
	return c0, turn, true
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
		span := m.Edges[len(m.Edges)-1].Offset - m.Start + 1
		core, turn, ok := trueState(k, m.Start, span)
		if !ok {
			continue
		}
		res, err := Run(m, Config{Orders: [][3]string{k.Rotors}, Turnover: true, MaxStops: 10000000})
		if err != nil {
			t.Fatal(err)
		}
		found := false
		for _, s := range res.Stops {
			if s.Core == core && s.Turnover == turn && s.Stecker == k.Plugboard[m.TestLetter] {
				found = true
			}
		}
		if !found {
			t.Fatalf("trial %d: true stop missing (core %v turn %d key %s)", trial, core, turn, k)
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
	span := m.Edges[len(m.Edges)-1].Offset - m.Start + 1
	core, turn, ok := trueState(k, m.Start, span)
	if !ok {
		t.Skip("double step in window")
	}
	with, _ := Run(m, Config{Orders: [][3]string{k.Rotors}, Turnover: true})
	without, err := Run(m, Config{Orders: [][3]string{k.Rotors}, Turnover: true, NoDiagonal: true, MaxStops: 5000000})
	t.Logf("with %d raw, without %d raw, err %v", with.RawStops, without.RawStops, err)
	if without.RawStops < with.RawStops {
		t.Fatalf("diagonal board should not increase stops: %d vs %d", with.RawStops, without.RawStops)
	}
	found := false
	for _, s := range without.Stops {
		if s.Core == core && s.Turnover == turn {
			found = true
		}
	}
	if !found {
		t.Fatal("no-diagonal run missed the true position")
	}
}
