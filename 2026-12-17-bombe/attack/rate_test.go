package attack

import (
	"math/rand"
	"os"
	"strconv"
	"testing"

	"bombe/enigma"
)

// TestSuccessRate measures the attack (set BOMBE_RATE=trials).
func TestSuccessRate(t *testing.T) {
	n, _ := strconv.Atoi(os.Getenv("BOMBE_RATE"))
	if n == 0 {
		t.Skip("set BOMBE_RATE")
	}
	length, _ := strconv.Atoi(os.Getenv("BOMBE_LEN"))
	pairs, _ := strconv.Atoi(os.Getenv("BOMBE_PAIRS"))
	rng := rand.New(rand.NewSource(99))
	ok := 0
	for i := 0; i < n; i++ {
		k := enigma.RandomKey(rng, false, pairs)
		k.Reflector = "B"
		plain := passage(t, rng, length)
		res, _ := Solve(enigma.MustNew(k).Encrypt(plain), Options{})
		if res.Plaintext == plain {
			ok++
		}
		d := 0
		for j := range plain {
			if j < len(res.Plaintext) && res.Plaintext[j] != plain[j] {
				d++
			}
		}
		t.Logf("%d: %v %.2f %v diff %d got %s true %s", i, res.Plaintext == plain, res.Score, res.Elapsed, d, res.Key, k)
	}
	t.Logf("SOLVED %d/%d (len %d, %d pairs)", ok, n, length, pairs)
}
