package server

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"viaduct"
)

func post(t *testing.T, h http.Handler, path string, body string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, path, strings.NewReader(body))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func reqJSON(text string, extra map[string]any) string {
	m := map[string]any{"text": text}
	for k, v := range extra {
		m[k] = v
	}
	b, _ := json.Marshal(m)
	return string(b)
}

func blinky(t *testing.T) string {
	for _, e := range viaduct.Examples() {
		if e.Name == "blinky" {
			return e.Text
		}
	}
	t.Fatal("blinky example missing")
	return ""
}

func TestIndexAndExamples(t *testing.T) {
	h := New(1, 10*time.Second).Handler()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/", nil))
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), "Viaduct studio") {
		t.Fatalf("index: %d", rec.Code)
	}
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/nope", nil))
	if rec.Code != 404 {
		t.Fatalf("unknown path: %d", rec.Code)
	}
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/examples", nil))
	var ex []viaduct.Example
	json.Unmarshal(rec.Body.Bytes(), &ex)
	if len(ex) < 4 {
		t.Fatalf("expected the bundled examples, got %d", len(ex))
	}
}

func TestRouteOK(t *testing.T) {
	h := New(1, 20*time.Second).Handler()
	rec := post(t, h, "/api/route", reqJSON(blinky(t), map[string]any{"place": true}))
	if rec.Code != 200 {
		t.Fatalf("status %d: %s", rec.Code, rec.Body.String())
	}
	var r RouteResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &r); err != nil {
		t.Fatal(err)
	}
	if r.Routed != 7 || len(r.Failed) != 0 || r.DRC.Errors != 0 || len(r.Tracks) == 0 || r.Placement == nil {
		t.Fatalf("unexpected result: routed %d failed %v drc %d", r.Routed, r.Failed, r.DRC.Errors)
	}
	if r.DRC.Violations == nil || !strings.Contains(rec.Body.String(), `"violations":[]`) {
		t.Fatal("a clean DRC must serialise violations as [] (the UI iterates it)")
	}
	if !strings.Contains(r.RoutedVd, "track 0") {
		t.Fatal("routed .vd missing")
	}
}

func TestRouteErrors(t *testing.T) {
	h := New(1, 10*time.Second).Handler()
	cases := []struct {
		name, body string
		code       int
	}{
		{"bad json", "{", 400},
		{"empty", reqJSON("   ", nil), 400},
		{"parse error", reqJSON("board 10 10\npart U1 NOPE at 1 1\n", nil), 422},
		{"bad iters", reqJSON("board 10 10\n", map[string]any{"iters": 100000}), 400},
		{"too big", reqJSON(strings.Repeat("#", 2<<20), nil), 413},
	}
	for _, c := range cases {
		rec := post(t, h, "/api/route", c.body)
		if rec.Code != c.code {
			t.Errorf("%s: status %d, want %d (%s)", c.name, rec.Code, c.code, rec.Body.String())
		}
		var r RouteResponse
		if json.Unmarshal(rec.Body.Bytes(), &r) != nil || r.Error == "" {
			t.Errorf("%s: expected a JSON error message", c.name)
		}
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/route", nil))
	if rec.Code != 405 {
		t.Errorf("GET /api/route: %d", rec.Code)
	}
}

func TestGerberZip(t *testing.T) {
	h := New(1, 20*time.Second).Handler()
	rec := post(t, h, "/api/gerber", reqJSON(blinky(t), nil))
	if rec.Code != 200 || rec.Header().Get("Content-Type") != "application/zip" {
		t.Fatalf("status %d", rec.Code)
	}
	zr, err := zip.NewReader(bytes.NewReader(rec.Body.Bytes()), int64(rec.Body.Len()))
	if err != nil {
		t.Fatal(err)
	}
	names := map[string]bool{}
	for _, f := range zr.File {
		names[f.Name] = true
		rc, _ := f.Open()
		data, _ := io.ReadAll(rc)
		rc.Close()
		if len(data) == 0 {
			t.Errorf("%s is empty", f.Name)
		}
	}
	for _, want := range []string{"board.gtl", "board.gbl", "board.gko", "board.drl"} {
		if !names[want] {
			t.Errorf("zip lacks %s (has %v)", want, names)
		}
	}
}

func TestBusyServerAnswers503(t *testing.T) {
	s := New(1, 50*time.Millisecond)
	s.slots <- struct{}{} // occupy the only slot
	rec := post(t, s.Handler(), "/api/route", reqJSON(blinky(t), nil))
	if rec.Code != 503 {
		t.Fatalf("status %d", rec.Code)
	}
}
