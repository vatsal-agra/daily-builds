package enigma

import (
	"encoding/json"
	"math/rand"
	"os"
	"strings"
	"testing"
)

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
