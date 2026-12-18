package grid

import (
	"math/rand"
	"testing"
)

func TestGenerate(t *testing.T) {
	for _, n := range []int{5, 9, 15, 21} {
		for seed := int64(0); seed < 5; seed++ {
			g, err := Generate(n, n, GenOptions{}, rand.New(rand.NewSource(seed)))
			if err != nil {
				t.Fatal(n, err)
			}
			r := g.Check(DefaultRules)
			if !r.OK() {
				t.Fatalf("%d/%d: %v\n%s", n, seed, r.Issues, g)
			}
			for _, s := range g.Layout().Slots {
				if s.Len > 10 {
					t.Fatalf("run too long: %v", s)
				}
			}
		}
	}
	if _, err := Generate(2, 2, GenOptions{}, rand.New(rand.NewSource(1))); err == nil {
		t.Error("2x2 should be rejected")
	}
}
