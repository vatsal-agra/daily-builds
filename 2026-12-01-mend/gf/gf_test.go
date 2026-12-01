package gf

import "testing"

func TestFieldAxioms(t *testing.T) {
	for a := 0; a < 256; a++ {
		if Mul(byte(a), 1) != byte(a) || Mul(byte(a), 0) != 0 {
			t.Fatal("identity")
		}
		if a != 0 && Mul(byte(a), Inv(byte(a))) != 1 {
			t.Fatalf("inverse of %d", a)
		}
		for b := 0; b < 256; b++ {
			if Mul(byte(a), byte(b)) != Mul(byte(b), byte(a)) {
				t.Fatal("commutativity")
			}
			if b != 0 && Div(Mul(byte(a), byte(b)), byte(b)) != byte(a) {
				t.Fatal("div")
			}
		}
	}
	for a := 1; a < 256; a += 7 {
		for b := 0; b < 256; b += 5 {
			for c := 0; c < 256; c += 11 {
				x, y, z := byte(a), byte(b), byte(c)
				if Mul(x, Add(y, z)) != Add(Mul(x, y), Mul(x, z)) {
					t.Fatal("distributivity")
				}
				if Mul(Mul(x, y), z) != Mul(x, Mul(y, z)) {
					t.Fatal("associativity")
				}
			}
		}
	}
}

func TestGeneratorOrderAndSlowMul(t *testing.T) {
	seen := map[byte]bool{}
	for i := 0; i < 255; i++ {
		seen[Exp(i)] = true
	}
	if len(seen) != 255 {
		t.Fatal("alpha not primitive")
	}
	slow := func(a, b int) byte { // carry-less multiply then reduce
		r := 0
		for i := 0; i < 8; i++ {
			if b&(1<<i) != 0 {
				r ^= a << i
			}
		}
		for i := 15; i >= 8; i-- {
			if r&(1<<i) != 0 {
				r ^= Poly << (i - 8)
			}
		}
		return byte(r)
	}
	for a := 0; a < 256; a++ {
		for b := 0; b < 256; b++ {
			if Mul(byte(a), byte(b)) != slow(a, b) {
				t.Fatalf("mul %d*%d", a, b)
			}
		}
	}
	if Pow(3, 0) != 1 || Pow(0, 5) != 0 || Pow(2, 8) != 0x1d {
		t.Fatal("pow")
	}
}

func TestPoly(t *testing.T) {
	p := []byte{3, 0, 7}
	q := []byte{1, 5}
	pq := PolyMul(p, q)
	for x := 0; x < 256; x++ {
		if PolyEval(pq, byte(x)) != Mul(PolyEval(p, byte(x)), PolyEval(q, byte(x))) {
			t.Fatal("eval of product")
		}
	}
	d := PolyDeriv([]byte{1, 2, 3, 4}) // 2 + 4x^2
	if d[0] != 2 || d[1] != 0 || d[2] != 4 {
		t.Fatalf("deriv %v", d)
	}
	if len(PolyTrim([]byte{1, 0, 0})) != 1 {
		t.Fatal("trim")
	}
}
