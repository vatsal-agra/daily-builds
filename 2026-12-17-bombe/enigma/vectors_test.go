package enigma

import (
	"encoding/json"
	"math/rand"
	"os"
	"strings"
	"testing"
)

// RandomKey draws a uniformly random key (M4 when m4 is true).
func RandomKey(rng *rand.Rand, m4 bool, pairs int) Key {
	set := StandardRotors
	if m4 {
		set = NavalRotors
	}
	perm := rng.Perm(len(set))
	var k Key
	for i := 0; i < 3; i++ {
		k.Rotors[i] = set[perm[i]]
		k.Rings[i] = rng.Intn(26)
		k.Positions[i] = rng.Intn(26)
	}
	if m4 {
		k.Reflector = []string{"B-THIN", "C-THIN"}[rng.Intn(2)]
		k.Greek = []string{"BETA", "GAMMA"}[rng.Intn(2)]
		k.GreekRing, k.GreekPos = rng.Intn(26), rng.Intn(26)
	} else {
		k.Reflector = []string{"B", "C"}[rng.Intn(2)]
	}
	k.Plugboard = IdentityPlugboard()
	letters := rng.Perm(26)
	for i := 0; i < pairs; i++ {
		a, b := letters[2*i], letters[2*i+1]
		k.Plugboard[a], k.Plugboard[b] = b, a
	}
	return k
}

// TestWriteCrossCheckVectors writes random vectors for tests/pyenigma_crosscheck.py
// when BOMBE_VECTORS names an output file.
func TestWriteCrossCheckVectors(t *testing.T) {
	out := os.Getenv("BOMBE_VECTORS")
	if out == "" {
		t.Skip("set BOMBE_VECTORS=path to write cross-check vectors")
	}
	rng := rand.New(rand.NewSource(1941))
	type vec struct {
		Reflector string `json:"reflector"`
		Rotors    string `json:"rotors"`
		Rings     []int  `json:"rings"`
		Display   string `json:"display"`
		Plug      string `json:"plug"`
		Plain     string `json:"plain"`
		Cipher    string `json:"cipher"`
	}
	var vs []vec
	for i := 0; i < 4000; i++ {
		m4 := i%2 == 1
		k := RandomKey(rng, m4, rng.Intn(11)) // py-enigma allows at most 10 cables (historical)
		n := 1 + rng.Intn(700)                // long enough to cross many turnovers + double steps
		var b strings.Builder
		for j := 0; j < n; j++ {
			b.WriteByte(byte('A' + rng.Intn(26)))
		}
		plain := b.String()
		v := vec{Reflector: k.Reflector, Plug: strings.Join(k.Plugboard.Pairs(), " "), Plain: plain}
		rot := strings.Join(k.Rotors[:], " ")
		disp := ""
		if m4 {
			rot = k.Greek + " " + rot
			v.Rings = append(v.Rings, k.GreekRing)
			disp += string(rune('A' + k.GreekPos))
		}
		v.Rotors = rot
		v.Rings = append(v.Rings, k.Rings[:]...)
		for _, p := range k.Positions {
			disp += string(rune('A' + p))
		}
		v.Display = disp
		v.Cipher = MustNew(k).Encrypt(plain)
		vs = append(vs, v)
	}
	data, _ := json.Marshal(vs)
	if err := os.WriteFile(out, data, 0o644); err != nil {
		t.Fatal(err)
	}
}
