package fec

import (
	"bytes"
	"math/rand"
	"testing"
)

func hardLLR(bits []byte) []float64 {
	l := make([]float64, len(bits))
	for i, b := range bits {
		if b == 0 {
			l[i] = 1
		} else {
			l[i] = -1
		}
	}
	return l
}

func TestEncodeDecodeAllRates(t *testing.T) {
	rng := rand.New(rand.NewSource(1))
	data := make([]byte, 500)
	for i := range data {
		data[i] = byte(rng.Intn(2))
	}
	for _, r := range []Rate{Rate12, Rate23, Rate34} {
		mother := Encode(data)
		tx := Puncture(mother, r)
		if len(tx) != PuncturedLen(len(data), r) {
			t.Fatalf("%s: PuncturedLen mismatch", r.Name)
		}
		llr, err := Depuncture(hardLLR(tx), r, len(mother))
		if err != nil {
			t.Fatal(err)
		}
		got, err := Viterbi(llr)
		if err != nil || !bytes.Equal(got, data) {
			t.Fatalf("%s: clean decode failed", r.Name)
		}
	}
}

func TestViterbiCorrectsErrors(t *testing.T) {
	rng := rand.New(rand.NewSource(2))
	data := make([]byte, 2000)
	for i := range data {
		data[i] = byte(rng.Intn(2))
	}
	tx := Encode(data)
	// 3% random hard errors at rate 1/2: well inside the code's capability
	rx := append([]byte(nil), tx...)
	flips := 0
	for i := range rx {
		if rng.Float64() < 0.03 {
			rx[i] ^= 1
			flips++
		}
	}
	got, _ := Viterbi(hardLLR(rx))
	if !bytes.Equal(got, data) {
		errs := 0
		for i := range got {
			if got[i] != data[i] {
				errs++
			}
		}
		t.Fatalf("%d channel flips left %d errors", flips, errs)
	}
	// free distance 10: any 4 errors spread out are corrected
	rx = append([]byte(nil), tx...)
	for _, i := range []int{10, 300, 900, 2500} {
		rx[i] ^= 1
	}
	if got, _ := Viterbi(hardLLR(rx)); !bytes.Equal(got, data) {
		t.Fatal("isolated errors not corrected")
	}
}

func TestViterbiInputValidation(t *testing.T) {
	if _, err := Viterbi(make([]float64, 3)); err == nil {
		t.Fatal("odd length must error")
	}
	if _, err := Depuncture(make([]float64, 2), Rate34, 100); err == nil {
		t.Fatal("short LLR stream must error")
	}
	if _, err := RateByName("5/6"); err == nil {
		t.Fatal("unknown rate must error")
	}
}

func TestInterleaveScrambleBits(t *testing.T) {
	rng := rand.New(rand.NewSource(3))
	b := make([]byte, 1000)
	for i := range b {
		b[i] = byte(rng.Intn(2))
	}
	il := Interleave(b, 77)
	soft := make([]float64, len(il))
	for i, v := range il {
		soft[i] = float64(v)
	}
	back := Deinterleave(soft, 77)
	for i := range b {
		if byte(back[i]) != b[i] {
			t.Fatal("deinterleave mismatch")
		}
	}
	// adjacent input bits end up far apart (burst spreading)
	p := permutation(1000, 77)
	near := 0
	for i := 1; i < len(p); i++ {
		if d := p[i] - p[i-1]; d > -5 && d < 5 {
			near++
		}
	}
	if near > 30 {
		t.Fatalf("interleaver keeps %d neighbours together", near)
	}
	if !bytes.Equal(Scramble(Scramble(b, 9), 9), b) {
		t.Fatal("scrambler not self-inverse")
	}
	zeros := Scramble(make([]byte, 127), 0)
	ones := 0
	for _, v := range zeros {
		ones += int(v)
	}
	if ones != 64 { // maximal-length 7-bit LFSR: 64 ones per period
		t.Fatalf("scrambler period weight %d", ones)
	}
	by := []byte{0xA5, 0x0F}
	if !bytes.Equal(BitsToBytes(BytesToBits(by)), by) {
		t.Fatal("bit packing")
	}
}
