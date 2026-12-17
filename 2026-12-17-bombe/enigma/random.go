package enigma

import "math/rand"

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

