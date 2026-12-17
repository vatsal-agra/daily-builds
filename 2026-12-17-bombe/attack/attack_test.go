package attack

import (
	"math/rand"
	"os"
	"strings"
	"testing"

	"bombe/enigma"
)

func passage(t testing.TB, rng *rand.Rand, n int) string {
	b, err := os.ReadFile("../tests/testdata/heldout.txt")
	if err != nil {
		t.Fatal(err)
	}
	raw := string(b)
	raw = raw[strings.Index(raw, "----")+4:]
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

// Ciphertext only, no crib: 500 letters of held-out English under a random
// key with 6 plugboard cables must come back exactly. (Measured success
// rate in this regime is 7/10 — see README; these seeds are the first two
// of that sample, the wheel order is narrowed to keep the test fast.)
func TestSolveNoCrib(t *testing.T) {
	rng := rand.New(rand.NewSource(99))
	for trial := 0; trial < 2; trial++ {
		k := enigma.RandomKey(rng, false, 6) // Army wheels I–V only
		k.Reflector = "B"
		plain := passage(t, rng, 500)
		ct := enigma.MustNew(k).Encrypt(plain)
		orders := [][3]string{k.Rotors}
		for _, o := range enigma.WheelOrders(enigma.StandardRotors)[:12] {
			if o != k.Rotors {
				orders = append(orders, o)
			}
		}
		res, err := Solve(ct, Options{Orders: orders})
		if err != nil {
			t.Fatal(err)
		}
		if res.Plaintext != plain {
			t.Fatalf("trial %d: got %s (key %s, true %s)", trial, res.Plaintext[:50], res.Key, k)
		}
		if res.Key.Plugboard != k.Plugboard || res.Key.Rotors != k.Rotors {
			t.Fatalf("trial %d: plaintext right but key differs?", trial)
		}
	}
}

func TestSolveRejectsShortText(t *testing.T) {
	if _, err := Solve("ABCDEFGHIJ", Options{}); err == nil {
		t.Fatal("expected an error for a 10-letter ciphertext")
	}
}
