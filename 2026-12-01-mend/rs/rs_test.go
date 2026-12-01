package rs

import (
	"bytes"
	"math/rand"
	"testing"
)

func TestEncodeIsCodeword(t *testing.T) {
	c, _ := New(255, 223)
	r := rand.New(rand.NewSource(1))
	msg := make([]byte, 223)
	r.Read(msg)
	cw, _ := c.Encode(msg)
	if !bytes.Equal(cw[:223], msg) {
		t.Fatal("not systematic")
	}
	for _, s := range c.Syndromes(cw) {
		if s != 0 {
			t.Fatal("nonzero syndrome")
		}
	}
}

func TestRandomErrataWithinBound(t *testing.T) {
	r := rand.New(rand.NewSource(2))
	for trial := 0; trial < 3000; trial++ {
		n := 10 + r.Intn(246)
		np := 2 + r.Intn(min(n-1, 40))
		k := n - np
		if k < 1 {
			continue
		}
		c, err := New(n, k)
		if err != nil {
			t.Fatal(err)
		}
		msg := make([]byte, k)
		r.Read(msg)
		cw, _ := c.Encode(msg)
		// choose e erasures and v errors with 2v+e <= np
		e := r.Intn(np + 1)
		v := r.Intn((np-e)/2 + 1)
		perm := r.Perm(n)
		bad := append([]byte(nil), cw...)
		var er []int
		for i := 0; i < e; i++ {
			er = append(er, perm[i])
			bad[perm[i]] = byte(r.Intn(256))
		}
		for i := e; i < e+v; i++ {
			bad[perm[i]] ^= byte(1 + r.Intn(255))
		}
		res, err := c.Decode(bad, er)
		if err != nil {
			t.Fatalf("trial %d n=%d k=%d e=%d v=%d: %v", trial, n, k, e, v, err)
		}
		if !bytes.Equal(res.Data, msg) || !bytes.Equal(res.Codeword, cw) {
			t.Fatalf("trial %d wrong decode", trial)
		}
	}
}

func TestBeyondBoundNeverSilentlyWrongForMessage(t *testing.T) {
	// Beyond capacity the decoder must either fail or return a *valid codeword*;
	// it must never return something with nonzero syndromes.
	r := rand.New(rand.NewSource(3))
	c, _ := New(40, 30) // t=5
	fails := 0
	for trial := 0; trial < 2000; trial++ {
		msg := make([]byte, 30)
		r.Read(msg)
		cw, _ := c.Encode(msg)
		bad := append([]byte(nil), cw...)
		for _, p := range r.Perm(40)[:6+r.Intn(10)] {
			bad[p] ^= byte(1 + r.Intn(255))
		}
		res, err := c.Decode(bad, nil)
		if err != nil {
			fails++
			continue
		}
		for _, s := range c.Syndromes(res.Codeword) {
			if s != 0 {
				t.Fatal("returned non-codeword")
			}
		}
	}
	if fails < 1500 {
		t.Fatalf("expected most over-capacity words to be rejected, only %d/2000", fails)
	}
}

func TestInvalidParams(t *testing.T) {
	for _, p := range [][2]int{{10, 10}, {256, 200}, {5, 0}, {3, 5}} {
		if _, err := New(p[0], p[1]); err == nil {
			t.Fatalf("expected error for %v", p)
		}
	}
	c, _ := New(10, 6)
	if _, err := c.Decode(make([]byte, 9), nil); err == nil {
		t.Fatal("bad length accepted")
	}
	if _, err := c.Decode(make([]byte, 10), []int{10}); err == nil {
		t.Fatal("bad erasure accepted")
	}
	if _, err := c.Encode(make([]byte, 5)); err == nil {
		t.Fatal("bad msg length accepted")
	}
}
