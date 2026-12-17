package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"bombe/enigma"
)

func run(t *testing.T, f func([]string, *bytes.Buffer) error, args ...string) (string, error) {
	t.Helper()
	var b bytes.Buffer
	err := f(args, &b)
	return b.String(), err
}

var (
	enc   = func(a []string, b *bytes.Buffer) error { return cmdEncrypt(a, b) }
	drag  = func(a []string, b *bytes.Buffer) error { return cmdDrag(a, b) }
	menuC = func(a []string, b *bytes.Buffer) error { return cmdMenu(a, b) }
	runC  = func(a []string, b *bytes.Buffer) error { return cmdRun(a, b) }
	brk   = func(a []string, b *bytes.Buffer) error { return cmdBreak(a, b) }
	expC  = func(a []string, b *bytes.Buffer) error { return cmdExperiment(a, b) }
)

func TestCLIEncryptAndFlagsAnywhere(t *testing.T) {
	out, err := run(t, enc, "--raw", "AAAAA")
	if err != nil || strings.TrimSpace(out) != "BDZGO" {
		t.Fatalf("%q %v", out, err)
	}
	a, _ := run(t, enc, "--rotors", "II-IV-V", "--raw", "hello world")
	b, _ := run(t, enc, "hello", "world", "--rotors", "II-IV-V", "--raw")
	if a != b || len(strings.TrimSpace(a)) != 10 {
		t.Fatalf("flag order changed the result: %q vs %q", a, b)
	}
	for _, bad := range [][]string{
		{"--rotors", "I-II-IX", "X"}, {"--plug", "AB AC", "X"}, {"--rotors", "I-II-III-IV", "X"}, {"123"},
	} {
		if _, err := run(t, enc, bad...); err == nil {
			t.Errorf("expected error for %v", bad)
		}
	}
}

const demoPlain = "WEATHERREPORTFORTHENORTHSEAWINDFROMTHESOUTHWESTFORCEFIVEVISIBILITYGOODSEASTATEMODERATENOTHINGFURTHERTOREPORT"

func demoCipher(t *testing.T) (string, enigma.Key) {
	k, err := enigma.ParseKey("B", "II-V-III", "DRJ", "MEU", "AQ BW CE DR FT GZ HU IJ KO LP")
	if err != nil {
		t.Fatal(err)
	}
	return enigma.MustNew(k).Encrypt(demoPlain), k
}

func TestCLIDragMenuRunBreak(t *testing.T) {
	ct, k := demoCipher(t)
	out, err := run(t, drag, "--crib", "WEATHERREPORTFORTHE", ct)
	if err != nil || !strings.Contains(out, "positions survive") {
		t.Fatalf("%q %v", out, err)
	}
	out, err = run(t, menuC, "--crib", "WEATHERREPORTFORTHE", "--at", "0", ct)
	if err != nil || !strings.Contains(out, "test letter") {
		t.Fatalf("%q %v", out, err)
	}
	out, err = run(t, runC, "--quiet", "--crib", "WEATHERREPORTFORTHE", "--at", "0", "--orders", "II-V-III,III-V-II", ct)
	if err != nil || !strings.Contains(out, "II-V-III") {
		t.Fatalf("%q %v", out, err)
	}
	out, err = run(t, brk, "--quiet", "--crib", "WEATHERREPORTFORTHE", "--at", "0", "--orders", "II-V-III,III-V-II,I-II-III", ct)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(out, "KEY RECOVERED") || !strings.Contains(out, k.Plugboard.String()) || !strings.Contains(out, "readable English") {
		t.Fatalf("break output:\n%s", out)
	}
	// errors
	if _, err := run(t, brk, "--crib", "X", "--at", "-5", ct); err == nil {
		t.Error("--at -5 accepted")
	}
	if _, err := run(t, brk, "--crib", "AB", "--menu-len", "40", ct); err == nil {
		t.Error("--menu-len 40 accepted")
	}
	if _, err := run(t, brk, "--crib", "WEATHER", "--orders", "I-I-II", ct); err == nil {
		t.Error("repeated wheel accepted")
	}
}

func TestCLIExperiment(t *testing.T) {
	out, err := run(t, expC, "--trials", "2", "--orders", "1")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(out, "fewer") || strings.Count(out, "yes") != 2 {
		t.Fatalf("experiment output:\n%s", out)
	}
}

// ---- HTTP API ----------------------------------------------------------------

func post(t *testing.T, srv *httptest.Server, path string, body any) (int, map[string]any) {
	t.Helper()
	b, _ := json.Marshal(body)
	r, err := http.Post(srv.URL+path, "application/json", bytes.NewReader(b))
	if err != nil {
		t.Fatal(err)
	}
	defer r.Body.Close()
	var m map[string]any
	json.NewDecoder(r.Body).Decode(&m)
	return r.StatusCode, m
}

func get(t *testing.T, srv *httptest.Server, path string) (int, map[string]any) {
	r, err := http.Get(srv.URL + path)
	if err != nil {
		t.Fatal(err)
	}
	defer r.Body.Close()
	var m map[string]any
	json.NewDecoder(r.Body).Decode(&m)
	return r.StatusCode, m
}

func TestAPI(t *testing.T) {
	srv := httptest.NewServer(newServer())
	defer srv.Close()
	// static UI
	r, err := http.Get(srv.URL + "/")
	if err != nil || r.StatusCode != 200 {
		t.Fatal("index not served")
	}
	r.Body.Close()
	// encrypt
	code, m := post(t, srv, "/api/encrypt", map[string]any{"key": map[string]string{"reflector": "B", "rotors": "I-II-III"}, "text": "aaaaa"})
	if code != 200 || m["output"] != "BDZGO" || m["final"] != "AAF" {
		t.Fatalf("encrypt: %d %v", code, m)
	}
	code, m = post(t, srv, "/api/encrypt", map[string]any{"key": map[string]string{"reflector": "B", "rotors": "I-II-III", "plug": "AB AC"}, "text": "x"})
	if code != 400 || !strings.Contains(m["error"].(string), "reused") {
		t.Fatalf("bad plug: %d %v", code, m)
	}
	// bad JSON / method
	resp, _ := http.Post(srv.URL+"/api/encrypt", "application/json", strings.NewReader("{"))
	if resp.StatusCode != 400 {
		t.Fatal("bad JSON accepted")
	}
	if c, _ := get(t, srv, "/api/encrypt"); c != 405 {
		t.Fatal("GET on encrypt allowed")
	}
	// drag
	ct, k := demoCipher(t)
	code, m = post(t, srv, "/api/drag", map[string]any{"cipher": ct, "crib": "WEATHERREPORT"})
	if code != 200 || len(m["positions"].([]any)) == 0 {
		t.Fatalf("drag: %d %v", code, m)
	}
	// random
	if c, m := get(t, srv, "/api/random"); c != 200 || m["cipher"] == "" {
		t.Fatal("random failed")
	}
	if c, m := get(t, srv, "/api/random?long=1"); c != 200 || len(m["cipher"].(string)) < 400 {
		t.Fatal("long random failed")
	}
	// solve too short
	if c, _ := post(t, srv, "/api/solve", map[string]any{"cipher": "ABC"}); c != 400 {
		t.Fatal("short solve accepted")
	}
	// break job, then a concurrent job must be refused
	code, m = post(t, srv, "/api/break", map[string]any{"cipher": ct, "crib": "WEATHERREPORTFORTHE", "cribPos": 0, "orders": "II-V-III,I-II-III"})
	if code != 202 {
		t.Fatalf("break: %d %v", code, m)
	}
	id := int(m["id"].(float64))
	if c, _ := post(t, srv, "/api/break", map[string]any{"cipher": ct, "crib": "WEATHER"}); c != 409 {
		t.Fatal("concurrent job not refused")
	}
	var job map[string]any
	for start := time.Now(); time.Since(start) < 2*time.Minute; time.Sleep(200 * time.Millisecond) {
		_, job = get(t, srv, "/api/jobs/"+itoa(id))
		if job["finished"] == true {
			break
		}
	}
	if job["finished"] != true || job["error"] != "" {
		t.Fatalf("job: %v", job)
	}
	sols := job["result"].(map[string]any)["solutions"].([]any)
	best := sols[0].(map[string]any)
	if best["plaintext"] != demoPlain || best["key"].(map[string]any)["plug"] != k.Plugboard.String() || best["confident"] != true {
		t.Fatalf("best: %v", best)
	}
	if c, _ := get(t, srv, "/api/jobs/9999"); c != 404 {
		t.Fatal("missing job not 404")
	}
	// cancellation
	code, m = post(t, srv, "/api/break", map[string]any{"cipher": ct, "crib": "WEATHERREPORTFORTHE", "cribPos": 0})
	if code != 202 {
		t.Fatalf("second break: %d %v", code, m)
	}
	id = int(m["id"].(float64))
	req, _ := http.NewRequest(http.MethodDelete, srv.URL+"/api/jobs/"+itoa(id), nil)
	http.DefaultClient.Do(req)
	for start := time.Now(); time.Since(start) < time.Minute; time.Sleep(100 * time.Millisecond) {
		_, job = get(t, srv, "/api/jobs/"+itoa(id))
		if job["finished"] == true {
			break
		}
	}
	if job["finished"] != true {
		t.Fatal("cancelled job did not finish promptly")
	}
}

func itoa(i int) string {
	b, _ := json.Marshal(i)
	return string(b)
}
