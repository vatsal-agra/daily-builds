package enigma

import (
	"encoding/json"
	"math/rand"
	"os"
	"strings"
	"testing"
)

func TestKnownVectors(t *testing.T) {
	k, _ := ParseKey("B", "I-II-III", "AAA", "AAA", "")
	if got := MustNew(k).Encrypt("AAAAA"); got != "BDZGO" {
		t.Fatalf("I-II-III AAA/AAA: AAAAA -> %s, want BDZGO", got)
	}
}

func TestDoubleStep(t *testing.T) {
	// Classic demonstration: I-II-III from ADU steps ADV, AEW, BFX, BFY.
	k, _ := ParseKey("B", "I-II-III", "AAA", "ADU", "")
	m := MustNew(k)
	want := []string{"ADV", "AEW", "BFX", "BFY"}
	for _, w := range want {
		m.Step()
		p := m.Positions()
		got := string([]byte{byte('A' + p[0]), byte('A' + p[1]), byte('A' + p[2])})
		if got != w {
			t.Fatalf("got %s want %s", got, w)
		}
	}
}

func TestPyEnigmaOracle(t *testing.T) {
	data, err := os.ReadFile("../tests/testdata/pyenigma_vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var vs []struct {
		Reflector, Rotors, Display, Plug, Plain, Cipher string
		Rings                                           []int
	}
	if err := json.Unmarshal(data, &vs); err != nil {
		t.Fatal(err)
	}
	for i, v := range vs {
		rings := ""
		for _, r := range v.Rings {
			rings += string(rune('A' + r))
		}
		k, err := ParseKey(v.Reflector, v.Rotors, rings, v.Display, v.Plug)
		if err != nil {
			t.Fatalf("vector %d: %v", i, err)
		}
		if got := MustNew(k).Encrypt(v.Plain); got != v.Cipher {
			t.Fatalf("vector %d (%s %s): mismatch vs py-enigma", i, v.Rotors, v.Reflector)
		}
	}
	if len(vs) < 300 {
		t.Fatal("expected 300 oracle vectors")
	}
}

func TestReciprocalAndNoSelfEncipherment(t *testing.T) {
	rng := rand.New(rand.NewSource(5))
	for i := 0; i < 200; i++ {
		k := RandomKey(rng, i%2 == 0, rng.Intn(14))
		var b strings.Builder
		for j := 0; j < 300; j++ {
			b.WriteByte(byte('A' + rng.Intn(26)))
		}
		p := b.String()
		c := MustNew(k).Encrypt(p)
		if MustNew(k).Encrypt(c) != p {
			t.Fatal("not reciprocal")
		}
		for j := range p {
			if p[j] == c[j] {
				t.Fatal("a letter enciphered to itself")
			}
		}
	}
}

func TestPrevPositionsInvertsStep(t *testing.T) {
	for _, o := range WheelOrders(NavalRotors)[:40] {
		mn, rn := NotchMask(o[1]), NotchMask(o[2])
		for l := 0; l < 26; l += 5 {
			for m := 0; m < 26; m++ {
				for r := 0; r < 26; r++ {
					p := [3]int{l, m, r}
					n := StepPositions(mn, rn, p)
					found := false
					for _, q := range PrevPositions(mn, rn, n) {
						if StepPositions(mn, rn, q) != n {
							t.Fatal("bad predecessor")
						}
						if q == p {
							found = true
						}
					}
					if !found {
						t.Fatalf("%v: %v not among predecessors of %v", o, p, n)
					}
				}
			}
		}
	}
}

func TestScramblerTableMatchesMachine(t *testing.T) {
	rng := rand.New(rand.NewSource(9))
	for i := 0; i < 20; i++ {
		k := RandomKey(rng, i%2 == 1, 0)
		k.Rings = [3]int{}
		refl, err := ReflectorWiring(k.Reflector, k.Greek, k.GreekPos-k.GreekRing+26)
		if err != nil {
			t.Fatal(err)
		}
		tab, _ := ScramblerTable(k.Rotors, refl)
		m := MustNew(k)
		for j := 0; j < 50; j++ {
			p := [3]int{rng.Intn(26), rng.Intn(26), rng.Intn(26)}
			m.SetPositions(p)
			for c := 0; c < 26; c++ {
				if int(tab[((p[0]*26+p[1])*26+p[2])*26+c]) != m.Scramble(c) {
					t.Fatal("scrambler table disagrees with machine")
				}
			}
		}
	}
}

func TestParseErrors(t *testing.T) {
	bad := []struct{ refl, rot, rings, pos, plug string }{
		{"B", "I-II", "", "", ""},
		{"B", "I-I-II", "", "", ""},
		{"B", "I-II-IX", "", "", ""},
		{"Q", "I-II-III", "", "", ""},
		{"B", "I-II-III", "AA", "", ""},
		{"B", "I-II-III", "", "A1A", ""},
		{"B", "I-II-III", "", "", "AB AC"},
		{"B", "I-II-III", "", "", "AA"},
		{"B", "I-II-III", "", "", "A"},
		{"B-THIN", "I-II-III", "", "", ""},
		{"B", "BETA-I-II-III", "", "", ""},
		{"B-THIN", "I-BETA-II-III", "", "", ""},
		{"B", "I-II-III", "27-01-01", "", ""},
	}
	for _, b := range bad {
		if _, err := ParseKey(b.refl, b.rot, b.rings, b.pos, b.plug); err == nil {
			t.Errorf("expected error for %+v", b)
		}
	}
	if _, err := ParseKey("b", "ii-iv-v", "02-21-12", "bla", "av bs cg"); err != nil {
		t.Fatal(err)
	}
}

// Historical compatibility: an M4 with the Greek wheel Beta at A (ring A)
// and the thin B reflector behaves exactly like an M3 with UKW-B — which let
// the M4 talk to three-wheel shore stations.
func TestM4BetaThinBEqualsM3B(t *testing.T) {
	rng := rand.New(rand.NewSource(44))
	for i := 0; i < 100; i++ {
		k := RandomKey(rng, false, rng.Intn(11))
		k.Reflector = "B"
		m4 := k
		m4.Reflector, m4.Greek, m4.GreekRing, m4.GreekPos = "B-THIN", "BETA", 0, 0
		var b strings.Builder
		for j := 0; j < 200; j++ {
			b.WriteByte(byte('A' + rng.Intn(26)))
		}
		if MustNew(k).Encrypt(b.String()) != MustNew(m4).Encrypt(b.String()) {
			t.Fatal("M4 Beta-A/thin-B differs from M3/B")
		}
	}
}
