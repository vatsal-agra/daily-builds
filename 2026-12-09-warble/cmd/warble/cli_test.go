package main

import (
	"bytes"
	"math/rand"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func cli(t *testing.T, args ...string) (int, string, string) {
	t.Helper()
	var out, errb bytes.Buffer
	code := run(args, strings.NewReader("piped input"), &out, &errb)
	return code, out.String(), errb.String()
}

func TestCLIEndToEnd(t *testing.T) {
	dir := t.TempDir()
	in := filepath.Join(dir, "doc.bin")
	data := make([]byte, 5000)
	rand.New(rand.NewSource(1)).Read(data)
	os.WriteFile(in, data, 0o644)
	tx, rx, out := filepath.Join(dir, "tx.wav"), filepath.Join(dir, "rx.wav"), filepath.Join(dir, "out")

	if c, o, e := cli(t, "send", "-profile", "auto", "-snr", "15", in, tx); c != 0 || !strings.Contains(o, "2 frame(s)") || !strings.Contains(e, "profile fast") {
		t.Fatalf("send: %d %s %s", c, o, e)
	}
	if c, _, e := cli(t, "sim", tx, rx, "-snr", "16", "-room", "room", "-ppm", "120", "-rate", "44100", "-lead", "0.5", "-tone", "4000:-6", "-gain", "-0.5"); c != 0 {
		t.Fatalf("sim: %s", e)
	}
	rep := filepath.Join(dir, "r.html")
	c, o, e := cli(t, "recv", "-v", "-report", rep, "-o", out, rx)
	if c != 0 {
		t.Fatalf("recv: %s %s", o, e)
	}
	got, _ := os.ReadFile(filepath.Join(out, "doc.bin"))
	if !bytes.Equal(got, data) {
		t.Fatal("decoded file differs")
	}
	if fi, err := os.Stat(rep); err != nil || fi.Size() < 10000 {
		t.Fatal("report missing")
	}
	// second recv does not overwrite: writes doc.1.bin
	if c, o, _ := cli(t, "recv", "-o", out, rx); c != 0 || !strings.Contains(o, "doc.1.bin") {
		t.Fatalf("no-clobber: %s", o)
	}
	// JSON summary
	if c, o, _ := cli(t, "recv", "-json", rx); c != 0 || !strings.Contains(o, `"complete": true`) {
		t.Fatalf("json: %s", o)
	}
	// stdin → stdout
	pipe := filepath.Join(dir, "p.wav")
	if c, _, e := cli(t, "send", "-", pipe); c != 0 {
		t.Fatal(e)
	}
	if c, o, _ := cli(t, "recv", "-stdout", pipe); c != 0 || o != "piped input" {
		t.Fatalf("stdout: %q", o)
	}
	// probe
	pr, prx := filepath.Join(dir, "probe.wav"), filepath.Join(dir, "probe_rx.wav")
	cli(t, "probe", "-gen", pr)
	cli(t, "sim", pr, prx, "-snr", "12", "-room", "hall")
	if c, o, e := cli(t, "probe", prx); c != 0 || !strings.Contains(o, "recommended:") || !strings.Contains(o, "multipath") {
		t.Fatalf("probe: %s %s", o, e)
	}
	// sweep (tiny)
	sw := filepath.Join(dir, "s.html")
	if c, o, e := cli(t, "sweep", "-profiles", "ultra,robust", "-snr", "0:10:10", "-trials", "2", "-payload", "64", "-o", sw, "-json", filepath.Join(dir, "s.json")); c != 0 || !strings.Contains(o, "robust") {
		t.Fatalf("sweep: %s %s", o, e)
	}
	if c, o, _ := cli(t, "profiles"); c != 0 || !strings.Contains(o, "turbo") {
		t.Fatal("profiles")
	}
}

func TestCLIErrors(t *testing.T) {
	dir := t.TempDir()
	noise := filepath.Join(dir, "silence.wav")
	cli(t, "sim", "/nonexistent.wav", noise)
	cases := []struct {
		args []string
		code int
		msg  string
	}{
		{nil, 2, "usage"},
		{[]string{"nope"}, 2, "unknown command"},
		{[]string{"send", "only-one"}, 2, "need"},
		{[]string{"send", "x", "y", "-frame-size", "0"}, 2, "frame-size"},
		{[]string{"send", "x", "y", "-profile", "auto"}, 2, "needs -snr"},
		{[]string{"recv", "/nonexistent.wav"}, 1, "no such file"},
		{[]string{"sim", "a", "b", "-echo", "x"}, 2, "delayMs:gain"},
		{[]string{"sim", "a", "b", "-gain", "0"}, 2, "gain"},
		{[]string{"sweep", "-snr", "5:1:1"}, 2, "start ≤ stop"},
		{[]string{"probe"}, 2, "need"},
	}
	for _, c := range cases {
		code, _, e := cli(t, c.args...)
		if code != c.code || !strings.Contains(e, c.msg) {
			t.Errorf("%v: code %d stderr %q", c.args, code, e)
		}
	}
	// a WAV with no Warble signal: exit 1 with an explanation
	empty := filepath.Join(dir, "empty.wav")
	in := filepath.Join(dir, "z")
	os.WriteFile(in, nil, 0o644)
	cli(t, "send", in, empty)
	quiet := filepath.Join(dir, "q.wav")
	cli(t, "sim", empty, quiet, "-gain", "0.0000001")
	if code, _, e := cli(t, "recv", quiet); code != 1 || !strings.Contains(e, "no file decoded") {
		t.Errorf("silent recording: %d %q", code, e)
	}
}
