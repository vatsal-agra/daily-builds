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

func TestSolveScratch(t *testing.T) {
	rng := rand.New(rand.NewSource(1))
	for trial := 0; trial < 3; trial++ {
		plain := passage(t, rng, 500)
		perm := rng.Perm(5)
		k := enigma.Key{Reflector: "B", Plugboard: enigma.IdentityPlugboard()}
		for i := 0; i < 3; i++ {
			k.Rotors[i] = enigma.StandardRotors[perm[i]]
			k.Rings[i], k.Positions[i] = rng.Intn(26), rng.Intn(26)
		}
		l := rng.Perm(26)
		for i := 0; i < 6; i++ {
			k.Plugboard[l[2*i]], k.Plugboard[l[2*i+1]] = l[2*i+1], l[2*i]
		}
		ct := enigma.MustNew(k).Encrypt(plain)
		res, err := Solve(ct, Options{})
		t.Logf("trial %d %v err %v\n true %s\n got  %s score %.2f\n %s", trial, res.Elapsed, err, k, res.Key, res.Score, res.Plaintext[:80])
	}
}
