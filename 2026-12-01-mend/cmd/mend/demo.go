package main

import (
	"bytes"
	"crypto/sha256"
	"fmt"
	"io"
	"math/rand"
	"os"
	"path/filepath"
)

func cmdDemo(out io.Writer) error {
	dir, err := os.MkdirTemp("", "mend-demo-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(dir)
	r := rand.New(rand.NewSource(42))
	orig := make([]byte, 100_003) // deliberately not a multiple of k
	r.Read(orig)
	src := filepath.Join(dir, "payload.bin")
	if err := os.WriteFile(src, orig, 0o644); err != nil {
		return err
	}
	base := filepath.Join(dir, "shards", "payload.bin")
	step := func(title string, args ...string) error {
		fmt.Fprintf(out, "\n$ mend %s\n", joinArgs(args))
		var code int
		if code = run(args, out, out); code > 2 || (code != 0 && args[0] != "verify") {
			return fmt.Errorf("%s failed (exit %d)", title, code)
		}
		return nil
	}
	steps := [][]string{
		{"encode", "-k", "8", "-m", "4", "-f", "-o", filepath.Join(dir, "shards"), src},
		{"damage", "-delete", "1,9", "-flip", "3", "-truncate", "6", "-n", "20", base},
		{"verify", base},
		{"repair", base},
		{"verify", base},
		{"damage", "-delete", "0,1,2,3,4", base},
		{"verify", base},
	}
	for _, s := range steps {
		if err := step(s[0], s...); err != nil {
			return err
		}
	}
	fmt.Fprintln(out, "\n(5 of 12 shards lost with only m=4 parity: unrecoverable, and mend must say so)")
	if run([]string{"decode", "-o", filepath.Join(dir, "x"), base}, io.Discard, out) == 0 {
		return fmt.Errorf("decode unexpectedly succeeded")
	}
	// bring it back to 4 losses: re-encode
	if err := step("encode", "encode", "-k", "8", "-m", "4", "-f", "-o", filepath.Join(dir, "shards"), src); err != nil {
		return err
	}
	if err := step("damage", "damage", "-delete", "0,5", "-flip", "10,11", "-n", "3", base); err != nil {
		return err
	}
	rec := filepath.Join(dir, "recovered.bin")
	if err := step("decode", "decode", "-o", rec, base); err != nil {
		return err
	}
	got, err := os.ReadFile(rec)
	if err != nil {
		return err
	}
	if !bytes.Equal(got, orig) || sha256.Sum256(got) != sha256.Sum256(orig) {
		return fmt.Errorf("recovered file differs from the original")
	}
	fmt.Fprintln(out, "\n=== column mode: Reed-Solomon across shards finds corruption a checksum cannot see ===")
	cdir := filepath.Join(dir, "col")
	cbase := filepath.Join(cdir, "payload.bin")
	for _, s := range [][]string{
		{"encode", "-mode", "column", "-k", "6", "-m", "4", "-o", cdir, src},
		{"damage", "-silent", "2,7", "-n", "40", cbase},
		{"verify", cbase},
		{"repair", cbase},
		{"verify", cbase},
	} {
		if err := step(s[0], s...); err != nil {
			return err
		}
	}
	fmt.Fprintln(out, "\nDEMO OK: recovered file is byte-identical to the original; silent corruption located and fixed")
	return nil
}

func joinArgs(a []string) string {
	s := ""
	for i, v := range a {
		if i > 0 {
			s += " "
		}
		s += filepath.Base(v)
	}
	return s
}
