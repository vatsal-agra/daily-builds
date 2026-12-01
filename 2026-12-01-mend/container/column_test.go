package container

import (
	"bytes"
	"math/rand"
	"os"
	"path/filepath"
	"testing"
)

func setupMode(t *testing.T, size, k, m int, mode byte) (string, string, []byte) {
	t.Helper()
	dir := t.TempDir()
	r := rand.New(rand.NewSource(int64(size + 17*k + m)))
	orig := make([]byte, size)
	r.Read(orig)
	src := filepath.Join(dir, "f.bin")
	os.WriteFile(src, orig, 0o644)
	base := filepath.Join(dir, "o", "f.bin")
	if _, err := Encode(src, base, k, m, mode, false); err != nil {
		t.Fatal(err)
	}
	return dir, base, orig
}

func TestColumnRoundTripAndErasures(t *testing.T) {
	for _, sz := range []int{0, 1, 7, 1000, 12345} {
		_, base, orig := setupMode(t, sz, 5, 3, ModeColumn)
		rep, err := Scan(base)
		if err != nil || !rep.Healthy() || Audit(rep) != "" {
			t.Fatalf("size %d unhealthy: %v", sz, err)
		}
		os.Remove(ShardPath(base, 0))
		os.Remove(ShardPath(base, 6))
		os.Remove(ShardPath(base, 7))
		decodeOK(t, base, orig)
	}
}

func TestColumnLocatesSilentCorruption(t *testing.T) {
	r := rand.New(rand.NewSource(3))
	for trial := 0; trial < 40; trial++ {
		k, m := 3+r.Intn(6), 2+r.Intn(5)
		_, base, orig := setupMode(t, 500+r.Intn(3000), k, m, ModeColumn)
		// choose e CRC-visible losses and t silent shards with 2t+e <= m, corrupting EVERY byte of silent shards
		e := r.Intn(m + 1)
		tt := r.Intn((m-e)/2 + 1)
		perm := r.Perm(k + m)
		for _, i := range perm[:e] {
			os.Remove(ShardPath(base, i))
		}
		var silent []int
		for _, i := range perm[e : e+tt] {
			rep, _ := Scan(base)
			if err := SilentCorrupt(base, i, rep.Header.ShardSize, r); err != nil {
				t.Fatal(err)
			}
			silent = append(silent, i)
		}
		decodeOK(t, base, orig)
		res, err := Repair(base)
		if err != nil {
			t.Fatalf("trial %d (k=%d m=%d e=%d t=%d): %v", trial, k, m, e, tt, err)
		}
		if len(res.Silent) != tt {
			t.Fatalf("trial %d: located %v, injected %v", trial, res.Silent, silent)
		}
		rep, _ := Scan(base)
		if !rep.Healthy() || Audit(rep) != "" {
			t.Fatalf("trial %d unhealthy after repair", trial)
		}
	}
}

func TestColumnBeyondCapacityRefusedNotWrong(t *testing.T) {
	r := rand.New(rand.NewSource(4))
	_, base, orig := setupMode(t, 2000, 6, 4, ModeColumn)
	rep, _ := Scan(base)
	for _, i := range []int{0, 1, 2} { // 3 fully silent shards: 2*3 > 4
		SilentCorrupt(base, i, rep.Header.ShardSize, r)
	}
	out := filepath.Join(filepath.Dir(base), "o.out")
	_, err := Decode(base, out)
	if err == nil {
		got, _ := os.ReadFile(out)
		if !bytes.Equal(got, orig) {
			t.Fatal("returned wrong data without error")
		}
		t.Fatal("beyond-capacity decode unexpectedly succeeded")
	}
	if _, serr := os.Stat(out); serr == nil {
		t.Fatal("output left behind")
	}
}

func TestCauchyCannotLocateButColumnCan(t *testing.T) {
	// Same silent corruption: cauchy flags INCONSISTENT but cannot repair; column repairs it.
	r := rand.New(rand.NewSource(5))
	_, cb, _ := setupMode(t, 1500, 4, 2, ModeCauchy)
	SilentCorrupt(cb, 1, 20, r)
	rep, _ := Scan(cb)
	if Audit(rep) == "" {
		t.Fatal("cauchy audit missed it")
	}
	if _, err := Repair(cb); err == nil {
		t.Fatal("cauchy repair should refuse")
	}
	_, kb, orig := setupMode(t, 1500, 4, 2, ModeColumn)
	SilentCorrupt(kb, 1, 20, r)
	if _, err := Repair(kb); err != nil {
		t.Fatal(err)
	}
	decodeOK(t, kb, orig)
}

func TestColumnParamLimit(t *testing.T) {
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, "f"), []byte("hello"), 0o644)
	if _, err := Encode(filepath.Join(dir, "f"), filepath.Join(dir, "o", "f"), 200, 56, ModeColumn, false); err == nil {
		t.Fatal("k+m=256 must be rejected in column mode")
	}
	if _, err := Encode(filepath.Join(dir, "f"), filepath.Join(dir, "o", "f"), 200, 55, ModeColumn, true); err != nil {
		t.Fatal(err)
	}
	if _, err := Encode(filepath.Join(dir, "f"), filepath.Join(dir, "o2", "f"), 2, 1, 9, false); err == nil {
		t.Fatal("unknown mode accepted")
	}
}
