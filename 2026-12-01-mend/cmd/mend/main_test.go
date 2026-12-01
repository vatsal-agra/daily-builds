package main

import (
	"bytes"
	"math/rand"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func mend(t *testing.T, args ...string) (int, string) {
	t.Helper()
	var out, errb bytes.Buffer
	code := run(args, &out, &errb)
	return code, out.String() + errb.String()
}

func TestCLIFullLifecycle(t *testing.T) {
	dir := t.TempDir()
	orig := make([]byte, 54321)
	rand.New(rand.NewSource(1)).Read(orig)
	src := filepath.Join(dir, "doc.bin")
	os.WriteFile(src, orig, 0o644)
	base := filepath.Join(dir, "s", "doc.bin")

	// flags after the positional argument must work
	if c, o := mend(t, "encode", src, "-k", "6", "-m", "3", "-o", filepath.Join(dir, "s")); c != 0 || !strings.Contains(o, "9 shards") {
		t.Fatalf("encode: %d %s", c, o)
	}
	if c, o := mend(t, "encode", src, "-k", "6", "-m", "3", "-o", filepath.Join(dir, "s")); c == 0 || !strings.Contains(o, "-f") {
		t.Fatalf("re-encode should be refused: %d %s", c, o)
	}
	if c, o := mend(t, "verify", base); c != 0 || !strings.Contains(o, "HEALTHY") {
		t.Fatalf("verify healthy: %d %s", c, o)
	}
	mend(t, "damage", "-delete", "1", "-flip", "2", "-truncate", "7", base)
	if c, o := mend(t, "verify", base); c != 1 || !strings.Contains(o, "DEGRADED") || !strings.Contains(o, "missing") || !strings.Contains(o, "corrupt") {
		t.Fatalf("verify degraded: %d %s", c, o)
	}
	rec := filepath.Join(dir, "rec")
	if c, o := mend(t, "decode", base, "-o", rec); c != 0 {
		t.Fatalf("decode: %d %s", c, o)
	}
	if c, _ := mend(t, "decode", base, "-o", rec); c == 0 {
		t.Fatal("decode overwrote existing output")
	}
	if c, o := mend(t, "repair", base); c != 0 || !strings.Contains(o, "repaired shards [1 2 7]") {
		t.Fatalf("repair: %d %s", c, o)
	}
	if c, _ := mend(t, "verify", base); c != 0 {
		t.Fatal("not healthy after repair")
	}
	if c, o := mend(t, "repair", base); c != 0 || !strings.Contains(o, "nothing to repair") {
		t.Fatalf("idempotent repair: %d %s", c, o)
	}
	got, _ := os.ReadFile(rec)
	if !bytes.Equal(got, orig) {
		t.Fatal("recovered differs")
	}
	// beyond capacity: verify exits 2, decode fails
	mend(t, "damage", "-delete", "0,1,2,3", base)
	if c, o := mend(t, "verify", base); c != 2 || !strings.Contains(o, "LOST") {
		t.Fatalf("verify lost: %d %s", c, o)
	}
	if c, _ := mend(t, "decode", base, "-f", "-o", rec); c == 0 {
		t.Fatal("decode should fail")
	}
}

func TestCLIColumnSilent(t *testing.T) {
	dir := t.TempDir()
	orig := bytes.Repeat([]byte("column mode finds liars. "), 400)
	src := filepath.Join(dir, "t.txt")
	os.WriteFile(src, orig, 0o644)
	base := filepath.Join(dir, "t.txt")
	if c, o := mend(t, "encode", "-mode", "column", "-k", "5", "-m", "4", src, "-o", dir); c != 0 {
		t.Fatalf("%d %s", c, o)
	}
	mend(t, "damage", "-silent", "0,3", "-n", "50", base)
	c, o := mend(t, "verify", base)
	if c != 1 || !strings.Contains(o, "INCONSISTENT") || !strings.Contains(o, "[0 3]") {
		t.Fatalf("verify: %d %s", c, o)
	}
	if c, o := mend(t, "repair", base); c != 0 || !strings.Contains(o, "silent corruption in shard(s) [0 3]") {
		t.Fatalf("repair: %d %s", c, o)
	}
	if c, o := mend(t, "verify", base); c != 0 {
		t.Fatalf("after: %d %s", c, o)
	}
}

func TestCLIErrors(t *testing.T) {
	dir := t.TempDir()
	f := filepath.Join(dir, "f")
	os.WriteFile(f, []byte("x"), 0o644)
	cases := [][]string{
		{},
		{"nonsense"},
		{"encode"},
		{"encode", f, f},
		{"encode", dir},
		{"encode", filepath.Join(dir, "none")},
		{"encode", "-k", "0", f},
		{"encode", "-k", "x", f},
		{"encode", "-mode", "wat", f},
		{"verify"},
		{"verify", filepath.Join(dir, "no-shards")},
		{"repair", filepath.Join(dir, "no-shards")},
		{"decode", filepath.Join(dir, "no-shards")},
		{"damage", filepath.Join(dir, "no-shards")},
		{"damage", "-delete", "a", filepath.Join(dir, "x")},
		{"damage", "-delete", "-1", filepath.Join(dir, "x")},
		{"damage", "-flip", "0", "-n", "0", filepath.Join(dir, "x")},
	}
	for _, c := range cases {
		if code, o := mend(t, c...); code == 0 {
			t.Errorf("%v: expected failure, got success: %s", c, o)
		}
	}
	if c, o := mend(t, "help"); c != 0 || !strings.Contains(o, "usage") {
		t.Fatal("help")
	}
}

func TestDemoRuns(t *testing.T) {
	var out bytes.Buffer
	if err := cmdDemo(&out); err != nil {
		t.Fatalf("%v\n%s", err, out.String())
	}
	if !strings.Contains(out.String(), "DEMO OK") {
		t.Fatal("no DEMO OK")
	}
}
