package container

import (
	"bytes"
	"encoding/binary"
	"hash/crc32"
	"math/rand"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func setup(t *testing.T, size, k, m int) (dir, base string, orig []byte) {
	t.Helper()
	dir = t.TempDir()
	r := rand.New(rand.NewSource(int64(size*31 + k*7 + m)))
	orig = make([]byte, size)
	r.Read(orig)
	src := filepath.Join(dir, "f.bin")
	if err := os.WriteFile(src, orig, 0o644); err != nil {
		t.Fatal(err)
	}
	base = filepath.Join(dir, "out", "f.bin")
	if _, err := Encode(src, base, k, m, ModeCauchy, false); err != nil {
		t.Fatal(err)
	}
	return
}

func decodeOK(t *testing.T, base string, want []byte) {
	t.Helper()
	out := filepath.Join(filepath.Dir(base), "dec")
	os.Remove(out)
	if _, err := Decode(base, out); err != nil {
		t.Fatalf("decode: %v", err)
	}
	got, _ := os.ReadFile(out)
	if !bytes.Equal(got, want) {
		t.Fatal("decoded bytes differ")
	}
}

func TestRoundTripSizes(t *testing.T) {
	for _, sz := range []int{0, 1, 2, 9, 10, 11, 4095, 100003} {
		_, base, orig := setup(t, sz, 5, 3)
		rep, err := Scan(base)
		if err != nil || !rep.Healthy() || Audit(rep) != "" {
			t.Fatalf("size %d: %v healthy=%v", sz, err, rep != nil && rep.Healthy())
		}
		decodeOK(t, base, orig)
	}
}

func TestSurvivesAnyMLosses(t *testing.T) {
	r := rand.New(rand.NewSource(11))
	for trial := 0; trial < 60; trial++ {
		k, m := 2+r.Intn(8), 1+r.Intn(5)
		_, base, orig := setup(t, r.Intn(5000), k, m)
		for _, i := range r.Perm(k + m)[:m] {
			p := ShardPath(base, i)
			switch r.Intn(4) {
			case 0:
				os.Remove(p)
			case 1:
				b, _ := os.ReadFile(p)
				b[HeaderSize+r.Intn(len(b)-HeaderSize)] ^= 1 << uint(r.Intn(8))
				os.WriteFile(p, b, 0o644)
			case 2:
				b, _ := os.ReadFile(p)
				os.WriteFile(p, b[:r.Intn(len(b))], 0o644)
			case 3:
				b, _ := os.ReadFile(p)
				b[r.Intn(HeaderSize)] ^= 0x40
				os.WriteFile(p, b, 0o644)
			}
		}
		decodeOK(t, base, orig)
		res, err := Repair(base)
		if err != nil {
			t.Fatalf("trial %d repair: %v", trial, err)
		}
		_ = res
		rep, _ := Scan(base)
		if !rep.Healthy() || Audit(rep) != "" {
			t.Fatalf("trial %d not healthy after repair", trial)
		}
		decodeOK(t, base, orig)
	}
}

func TestTooManyLossesRefused(t *testing.T) {
	_, base, _ := setup(t, 3000, 4, 2)
	for _, i := range []int{0, 2, 5} {
		os.Remove(ShardPath(base, i))
	}
	rep, err := Scan(base)
	if err != nil || rep.Recoverable() {
		t.Fatal("should be unrecoverable")
	}
	out := filepath.Join(filepath.Dir(base), "x")
	if _, err := Decode(base, out); err == nil {
		t.Fatal("decode succeeded")
	}
	if _, err := os.Stat(out); err == nil {
		t.Fatal("partial output left behind")
	}
	if _, err := Repair(base); err == nil {
		t.Fatal("repair succeeded")
	}
}

func TestEncodeRefusesOverwriteAndForceCleansStale(t *testing.T) {
	dir, base, orig := setup(t, 2000, 5, 3)
	src := filepath.Join(dir, "f.bin")
	if _, err := Encode(src, base, 2, 1, ModeCauchy, false); err == nil {
		t.Fatal("overwrite allowed")
	}
	if _, err := Encode(src, base, 2, 1, ModeCauchy, true); err != nil {
		t.Fatal(err)
	}
	files, _ := filepath.Glob(base + ".*.mend")
	if len(files) != 3 {
		t.Fatalf("stale shards left: %v", files)
	}
	rep, _ := Scan(base)
	if !rep.Healthy() || len(rep.Strays) != 0 {
		t.Fatal("not clean")
	}
	decodeOK(t, base, orig)
}

func TestInconsistentButChecksumValidDetected(t *testing.T) {
	_, base, _ := setup(t, 1000, 3, 2)
	p := ShardPath(base, 4)
	b, _ := os.ReadFile(p)
	b[HeaderSize+3] ^= 0x5a
	binary.BigEndian.PutUint32(b[56:], crc32.ChecksumIEEE(b[HeaderSize:]))
	binary.BigEndian.PutUint32(b[60:], crc32.ChecksumIEEE(b[:60]))
	os.WriteFile(p, b, 0o644)
	rep, _ := Scan(base)
	if !rep.Healthy() || Audit(rep) == "" {
		t.Fatal("audit missed forged-checksum shard")
	}
	if _, err := Repair(base); err == nil {
		t.Fatal("repair claimed success on inconsistent set")
	}
}

func TestForeignAndAmbiguous(t *testing.T) {
	dir, base, orig := setup(t, 1500, 3, 2)
	// foreign: shard of another file dropped into slot 1
	other := filepath.Join(dir, "g.bin")
	os.WriteFile(other, bytes.Repeat([]byte("zq"), 900), 0o644)
	ob := filepath.Join(dir, "gout", "f.bin")
	if _, err := Encode(other, ob, 3, 2, ModeCauchy, false); err != nil {
		t.Fatal(err)
	}
	b, _ := os.ReadFile(ShardPath(ob, 1))
	os.WriteFile(ShardPath(base, 1), b, 0o644)
	rep, err := Scan(base)
	if err != nil || rep.Shards[1].Status != Foreign {
		t.Fatalf("foreign not detected: %v", err)
	}
	res, err := Repair(base)
	if err != nil || len(res.Foreign) != 1 {
		t.Fatalf("repair: %v %v", err, res)
	}
	decodeOK(t, base, orig)

	// ambiguous: two different valid sets of equal weight under one base
	d3 := t.TempDir()
	os.WriteFile(filepath.Join(d3, "a"), bytes.Repeat([]byte("A"), 90), 0o644)
	os.WriteFile(filepath.Join(d3, "b"), bytes.Repeat([]byte("B"), 90), 0o644)
	Encode(filepath.Join(d3, "a"), filepath.Join(d3, "A"), 2, 2, ModeCauchy, false)
	Encode(filepath.Join(d3, "b"), filepath.Join(d3, "B"), 2, 2, ModeCauchy, false)
	for i := 0; i < 4; i++ {
		src := "A"
		if i >= 2 {
			src = "B"
		}
		data, _ := os.ReadFile(ShardPath(filepath.Join(d3, src), i))
		os.WriteFile(ShardPath(filepath.Join(d3, "T"), i), data, 0o644)
	}
	if _, err := Scan(filepath.Join(d3, "T")); err == nil || !strings.Contains(err.Error(), "ambiguous") {
		t.Fatalf("expected ambiguity error, got %v", err)
	}
}

func TestHeaderValidation(t *testing.T) {
	h := Header{K: 3, M: 2, Index: 1, ShardSize: 10, FileSize: 30}
	if _, err := parseHeader(h.marshal()); err != nil {
		t.Fatal(err)
	}
	for name, mut := range map[string]func(*Header){
		"filesize>capacity": func(h *Header) { h.FileSize = 31 },
		"index>=n":          func(h *Header) { h.Index = 5 },
		"zero shard":        func(h *Header) { h.ShardSize = 0 },
		"k=0":               func(h *Header) { h.K = 0 },
	} {
		x := h
		mut(&x)
		if _, err := parseHeader(x.marshal()); err == nil {
			t.Fatalf("%s accepted", name)
		}
	}
	if _, err := parseHeader([]byte("short")); err == nil {
		t.Fatal("short accepted")
	}
}

func TestNoShardsAndBadParams(t *testing.T) {
	if _, err := Scan(filepath.Join(t.TempDir(), "nothing")); err == nil {
		t.Fatal("expected error")
	}
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, "f"), []byte("hi"), 0o644)
	for _, p := range [][2]int{{0, 1}, {1, 0}, {200, 57}} {
		if _, err := Encode(filepath.Join(dir, "f"), filepath.Join(dir, "o", "f"), p[0], p[1], ModeCauchy, false); err == nil {
			t.Fatalf("params %v accepted", p)
		}
	}
	if _, err := Encode(filepath.Join(dir, "missing"), filepath.Join(dir, "o", "f"), 2, 1, ModeCauchy, false); err == nil {
		t.Fatal("missing source accepted")
	}
}
