package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

var bin string

func TestMain(m *testing.M) {
	dir, _ := os.MkdirTemp("", "viaduct-cli")
	bin = filepath.Join(dir, "viaduct")
	if out, err := exec.Command("go", "build", "-o", bin, ".").CombinedOutput(); err != nil {
		panic(string(out))
	}
	code := m.Run()
	os.RemoveAll(dir)
	os.Exit(code)
}

func run(t *testing.T, args ...string) (string, int) {
	t.Helper()
	cmd := exec.Command(bin, args...)
	out, err := cmd.CombinedOutput()
	code := 0
	if ee, ok := err.(*exec.ExitError); ok {
		code = ee.ExitCode()
	} else if err != nil {
		t.Fatal(err)
	}
	return string(out), code
}

func TestCLIEndToEnd(t *testing.T) {
	dir := t.TempDir()
	ex := "../../examples/blinky.vd"
	steps := []struct {
		args []string
		code int
		want string
	}{
		{[]string{"check", ex}, 0, "OK"},
		{[]string{"route", ex, "-o", dir, "-quiet"}, 0, "routed 7/7"},
		{[]string{"drc", filepath.Join(dir, "blinky.routed.vd"), "-svg", filepath.Join(dir, "d.svg")}, 0, "0 errors"},
		{[]string{"gerber", filepath.Join(dir, "blinky.routed.vd"), "-o", filepath.Join(dir, "g")}, 0, "blinky.drl"},
		{[]string{"lvs", filepath.Join(dir, "blinky.routed.vd"), "-d", filepath.Join(dir, "g")}, 0, "LVS MATCH"},
		{[]string{"place", ex, "-o", filepath.Join(dir, "p.vd")}, 0, "HPWL"},
		{[]string{"render", ex, "-o", filepath.Join(dir, "r.svg")}, 0, ""},
		{[]string{"gen", "-seed", "3"}, 0, "net N1"},
		{[]string{"bench", "-n", "1"}, 0, "| pathfinder |"},
		{[]string{"footprints"}, 0, "QFP"},
		{[]string{"route", ex, "-o", dir, "-quiet", "-sequential", "-no-refine"}, 0, "one pass"},
	}
	for _, s := range steps {
		out, code := run(t, s.args...)
		if code != s.code || !strings.Contains(out, s.want) {
			t.Fatalf("viaduct %v: exit %d (want %d), output:\n%s", s.args, code, s.code, out)
		}
	}
	for _, f := range []string{"blinky.svg", "d.svg", "r.svg", "p.vd", "g/blinky.gtl", "g/blinky.gko"} {
		if st, err := os.Stat(filepath.Join(dir, f)); err != nil || st.Size() == 0 {
			t.Errorf("%s missing or empty", f)
		}
	}
	if svg, _ := os.ReadFile(filepath.Join(dir, "blinky.svg")); !strings.HasPrefix(string(svg), "<svg") {
		t.Error("SVG output malformed")
	}
}

func TestCLIErrors(t *testing.T) {
	dir := t.TempDir()
	bad := filepath.Join(dir, "bad.vd")
	os.WriteFile(bad, []byte("board 10 10\nfoo\n"), 0o644)
	broken := filepath.Join(dir, "broken.vd")
	os.WriteFile(broken, []byte("board 30 20\npart R1 R0805 at 5 5\npart R2 R0805 at 25 5\nnet A R1.1 R2.1\ntrack 0 1 10 29 10 0.25 A\n"), 0o644)
	cases := []struct {
		args []string
		code int
		want string
	}{
		{nil, 2, "usage"},
		{[]string{"frobnicate"}, 2, "unknown command"},
		{[]string{"check"}, 2, "exactly one board file"},
		{[]string{"check", filepath.Join(dir, "missing.vd")}, 1, "no such file"},
		{[]string{"check", bad}, 1, "line 2: unknown keyword"},
		{[]string{"route", bad, "-iters", "0"}, 2, "-iters"},
		{[]string{"drc", broken}, 3, "open"},
		{[]string{"lvs", broken, "-d", filepath.Join(dir, "nogerbers")}, 1, "no such file"},
		{[]string{"render", broken}, 2, "-o"},
		{[]string{"bench", "-n", "0"}, 2, "-n"},
		{[]string{"place", broken, "-effort", "-1"}, 2, "-effort"},
	}
	for _, c := range cases {
		out, code := run(t, c.args...)
		if code != c.code || !strings.Contains(out, c.want) {
			t.Errorf("viaduct %v: exit %d (want %d), output:\n%s", c.args, code, c.code, out)
		}
	}
}
