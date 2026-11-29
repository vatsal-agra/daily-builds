package main

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func do(t *testing.T, stdin string, args ...string) (string, error) {
	t.Helper()
	var out bytes.Buffer
	err := run(args, strings.NewReader(stdin), &out)
	return out.String(), err
}

func TestParseGens(t *testing.T) {
	for in, want := range map[string]uint64{"0": 0, "1_000": 1000, "2^40": 1 << 40, "1e9": 1e9, "10^3": 1000} {
		if got, err := parseGens(in); err != nil || got != want {
			t.Fatalf("%q: %d %v", in, got, err)
		}
	}
	for _, bad := range []string{"", "-5", "abc", "2^64", "1.5", "1e30", "3^99"} {
		if _, err := parseGens(bad); err == nil {
			t.Fatalf("expected error for %q", bad)
		}
	}
}

func TestCLIRunAndRoundTrip(t *testing.T) {
	dir := t.TempDir()
	f := filepath.Join(dir, "o.rle")
	out, err := do(t, "", "run", "gun", "-n", "300", "-o", f)
	if err != nil || !strings.Contains(out, "population  86") { // 36 + 5*10
		t.Fatalf("%v\n%s", err, out)
	}
	if _, err := os.Stat(f); err != nil {
		t.Fatal(err)
	}
	out, err = do(t, "", "info", f)
	if err != nil || !strings.Contains(out, "population  86") {
		t.Fatalf("%v\n%s", err, out)
	}
	// stdin + flags after positional
	out, err = do(t, "x = 3, y = 1\n3o!", "run", "-", "-n", "1")
	if err != nil || !strings.Contains(out, "population  3") || !strings.Contains(out, "(1 x 3)") {
		t.Fatalf("%v\n%s", err, out)
	}
}

func TestCLIRenderAndErrors(t *testing.T) {
	out, err := do(t, "", "render", "glider", "-n", "4")
	if err != nil || !strings.Contains(out, ".#.\n..#\n###") {
		t.Fatalf("%v\n%s", err, out)
	}
	for _, args := range [][]string{{"run"}, {"run", "nope"}, {"run", "glider", "-n", "x"}, {"bogus"}, {"run", "glider", "-rule", "B0/S"}, {"render", "glider", "-w", "0", "-h", "0", "-x", "0", "-y", "0"}, {"run", "a", "b"}} {
		if _, err := do(t, "", args...); err == nil {
			t.Fatalf("expected error for %v", args)
		}
	}
	if out, _ := do(t, "x = 0, y = 0\n!", "render", "-"); !strings.Contains(out, "empty universe") {
		t.Fatal(out)
	}
}
