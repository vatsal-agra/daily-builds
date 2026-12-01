package shard

import (
	"bytes"
	"math/rand"
	"testing"
)

func mk(r *rand.Rand, k, size int) [][]byte {
	d := make([][]byte, k)
	for i := range d {
		d[i] = make([]byte, size)
		r.Read(d[i])
	}
	return d
}

func TestAnyKOfNReconstructs(t *testing.T) {
	r := rand.New(rand.NewSource(5))
	for trial := 0; trial < 300; trial++ {
		k := 1 + r.Intn(12)
		m := 1 + r.Intn(8)
		c, err := New(k, m)
		if err != nil {
			t.Fatal(err)
		}
		data := mk(r, k, 1+r.Intn(64))
		par, _ := c.Encode(data)
		all := append(append([][]byte{}, data...), par...)
		work := make([][]byte, len(all))
		for i := range all {
			work[i] = append([]byte(nil), all[i]...)
		}
		lose := r.Intn(m + 1)
		for _, i := range r.Perm(k + m)[:lose] {
			work[i] = nil
		}
		if err := c.Reconstruct(work); err != nil {
			t.Fatal(err)
		}
		for i := range all {
			if !bytes.Equal(all[i], work[i]) {
				t.Fatalf("trial %d shard %d differs", trial, i)
			}
		}
		if ok, _ := c.Verify(work); !ok {
			t.Fatal("verify false on good set")
		}
	}
}

func TestExhaustiveSubsets(t *testing.T) {
	// For k=4,m=3 every one of the C(7,4)=35 survivor sets must work.
	r := rand.New(rand.NewSource(6))
	c, _ := New(4, 3)
	data := mk(r, 4, 17)
	par, _ := c.Encode(data)
	all := append(append([][]byte{}, data...), par...)
	for mask := 0; mask < 1<<7; mask++ {
		cnt := 0
		for b := 0; b < 7; b++ {
			if mask>>b&1 == 1 {
				cnt++
			}
		}
		work := make([][]byte, 7)
		for b := 0; b < 7; b++ {
			if mask>>b&1 == 1 {
				work[b] = append([]byte(nil), all[b]...)
			}
		}
		err := c.Reconstruct(work)
		if cnt < 4 {
			if err != ErrTooFewShards {
				t.Fatalf("mask %b expected too few", mask)
			}
			continue
		}
		if err != nil {
			t.Fatal(err)
		}
		for i := range all {
			if !bytes.Equal(all[i], work[i]) {
				t.Fatalf("mask %b shard %d", mask, i)
			}
		}
	}
}

func TestVerifyDetectsCorruptionAndBadArgs(t *testing.T) {
	r := rand.New(rand.NewSource(7))
	c, _ := New(3, 2)
	data := mk(r, 3, 10)
	par, _ := c.Encode(data)
	all := append(append([][]byte{}, data...), par...)
	all[1][4] ^= 1
	if ok, _ := c.Verify(all); ok {
		t.Fatal("corruption undetected")
	}
	if _, err := New(0, 1); err == nil {
		t.Fatal("k=0")
	}
	if _, err := New(200, 57); err == nil {
		t.Fatal("k+m>256")
	}
	if _, err := New(200, 56); err != nil {
		t.Fatal(err)
	}
	if _, err := c.Encode(data[:2]); err == nil {
		t.Fatal("wrong count")
	}
	if _, err := c.Encode([][]byte{{1}, {1, 2}, {1}}); err == nil {
		t.Fatal("ragged")
	}
}
