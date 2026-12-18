package server

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"gridwright/data"
	"gridwright/wordlist"
)

var (
	once sync.Once
	srv  *Server
)

func setup(t *testing.T) *httptest.Server {
	once.Do(func() {
		wl, err := wordlist.Load(strings.NewReader(data.Words))
		if err != nil {
			panic(err)
		}
		srv = New(wl, "test")
	})
	ts := httptest.NewServer(srv)
	t.Cleanup(ts.Close)
	return ts
}

func post(t *testing.T, ts *httptest.Server, path, body string) (int, map[string]any, []byte) {
	t.Helper()
	res, err := http.Post(ts.URL+path, "application/json", strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(res.Body)
	var m map[string]any
	json.Unmarshal(raw, &m)
	return res.StatusCode, m, raw
}

const mini = `"#....\n.....\n.....\n.....\n....#"`

func TestStaticAndInfo(t *testing.T) {
	ts := setup(t)
	res, _ := http.Get(ts.URL + "/")
	b, _ := io.ReadAll(res.Body)
	if res.StatusCode != 200 || !bytes.Contains(b, []byte("Gridwright")) {
		t.Fatal("index not served")
	}
	res, _ = http.Get(ts.URL + "/api/info")
	var info map[string]any
	json.NewDecoder(res.Body).Decode(&info)
	if info["words"].(float64) < 100000 {
		t.Fatalf("info %v", info)
	}
	res, _ = http.Get(ts.URL + "/api/match?pattern=c%3Fo%3Fs&limit=5")
	var m map[string]any
	json.NewDecoder(res.Body).Decode(&m)
	if m["total"].(float64) < 5 || len(m["words"].([]any)) != 5 {
		t.Fatalf("match %v", m)
	}
	res, _ = http.Get(ts.URL + "/api/match?pattern=c%21t")
	if res.StatusCode != 400 {
		t.Fatal("bad pattern accepted")
	}
}

func TestCheckCandidatesFill(t *testing.T) {
	ts := setup(t)
	code, m, _ := post(t, ts, "/api/check", `{"grid":`+mini+`}`)
	if code != 200 || len(m["slots"].([]any)) != 10 || len(m["report"].(map[string]any)["issues"].([]any)) != 0 {
		t.Fatalf("check %d %v", code, m)
	}
	code, m, _ = post(t, ts, "/api/candidates", `{"grid":`+mini+`,"slot":0,"limit":5,"minScore":30}`)
	if code != 200 || len(m["candidates"].([]any)) != 5 || m["viableN"].(float64) == 0 {
		t.Fatalf("candidates %d %v", code, m)
	}
	code, m, _ = post(t, ts, "/api/fill", `{"grid":`+mini+`,"minScore":30}`)
	if code != 200 || m["result"].(map[string]any)["status"] != "filled" || strings.Contains(m["layout"].(map[string]any)["grid"].(string), ".") {
		t.Fatalf("fill %d %v", code, m)
	}
}

func TestBadRequests(t *testing.T) {
	ts := setup(t)
	for _, c := range []struct{ path, body, want string }{
		{"/api/check", `{`, "bad JSON"},
		{"/api/check", ``, "empty request body"},
		{"/api/check", `{"grid":"...","bogus":1}`, "unknown field"},
		{"/api/check", `{"grid":"..\n..."}`, "row has"},
		{"/api/fill", `{"grid":` + mini + `,"minScore":101}`, "minScore"},
		{"/api/fill", `{"grid":` + mini + `,"only":[99]}`, "out of range"},
		{"/api/candidates", `{"grid":` + mini + `,"slot":-1}`, "out of range"},
		{"/api/generate", `{"width":2}`, "out of range"},
		{"/api/export?format=puz", `{"grid":` + mini + `}`, "empty"},
		{"/api/export?format=pdf", `{"grid":"#SOFT\nHYDRO\nARDEN\nRILEY\nDAYS#"}`, "unknown format"},
		{"/api/import?name=x.puz", `garbage`, "not a .puz"},
	} {
		code, m, raw := post(t, ts, c.path, c.body)
		if code != 400 || !strings.Contains(strings.ToLower(m["error"].(string)), strings.ToLower(c.want)) {
			t.Errorf("%s %q: %d %s", c.path, c.body, code, raw)
		}
	}
	big := `{"grid":"` + strings.Repeat("x", 2<<20) + `"}`
	if code, _, _ := post(t, ts, "/api/check", big); code != 413 {
		t.Errorf("huge body: %d", code)
	}
}

func TestBusy(t *testing.T) {
	ts := setup(t)
	for i := 0; i < cap(srv.slots); i++ {
		srv.slots <- struct{}{}
	}
	defer func() {
		for i := 0; i < cap(srv.slots); i++ {
			<-srv.slots
		}
	}()
	if code, m, _ := post(t, ts, "/api/fill", `{"grid":`+mini+`}`); code != 503 {
		t.Fatalf("expected 503, got %d %v", code, m)
	}
}

func TestGenerateAnalyzeExportImport(t *testing.T) {
	ts := setup(t)
	code, m, _ := post(t, ts, "/api/generate", `{"width":9,"seed":4,"minScore":30}`)
	if code != 200 || m["fillable"] != true {
		t.Fatalf("generate %d %v", code, m)
	}
	solved := "#SOFT\nHYDRO\nARDEN\nRILEY\nDAYS#"
	gj, _ := json.Marshal(solved)
	code, m, _ = post(t, ts, "/api/analyze", `{"grid":`+string(gj)+`}`)
	if code != 200 || m["entries"].(float64) != 10 {
		t.Fatalf("analyze %d %v", code, m)
	}
	clues := make([]string, 10)
	for i := range clues {
		clues[i] = "clue " + string(rune('a'+i))
	}
	body, _ := json.Marshal(map[string]any{"grid": solved, "clues": clues, "title": "T", "author": "A"})
	for _, f := range []string{"puz", "ipuz"} {
		res, _ := http.Post(ts.URL+"/api/export?format="+f, "application/json", bytes.NewReader(body))
		file, _ := io.ReadAll(res.Body)
		if res.StatusCode != 200 {
			t.Fatalf("export %s: %s", f, file)
		}
		res, _ = http.Post(ts.URL+"/api/import?name=x."+f, "application/octet-stream", bytes.NewReader(file))
		var back map[string]any
		json.NewDecoder(res.Body).Decode(&back)
		if back["grid"] != solved+"\n" || back["title"] != "T" || back["clues"].([]any)[9] != "clue j" {
			t.Fatalf("%s round trip: %v", f, back)
		}
	}
	res, _ := http.Post(ts.URL+"/api/import?name=g.txt", "text/plain", strings.NewReader("#..\n...\n..#"))
	var back map[string]any
	json.NewDecoder(res.Body).Decode(&back)
	if back["grid"] != "#..\n...\n..#\n" {
		t.Fatalf("txt import %v", back)
	}
}
