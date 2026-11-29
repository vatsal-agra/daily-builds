package main

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func call(t *testing.T, h http.Handler, method, path, body string) (int, string) {
	t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	b, _ := io.ReadAll(rec.Result().Body)
	return rec.Code, string(b)
}

func TestServerFlow(t *testing.T) {
	a, err := newApp()
	if err != nil {
		t.Fatal(err)
	}
	h := a.routes()
	if code, body := call(t, h, "GET", "/", ""); code != 200 || !strings.Contains(body, "hashlife") {
		t.Fatalf("index: %d", code)
	}
	var st stateDTO
	code, body := call(t, h, "GET", "/api/state", "")
	json.Unmarshal([]byte(body), &st)
	if code != 200 || st.Population != "36" || st.Gen != "0" {
		t.Fatalf("state %d %s", code, body)
	}
	code, body = call(t, h, "POST", "/api/step", `{"n":"2^20"}`)
	if code != 200 || !strings.Contains(body, `"population":"`) {
		t.Fatalf("step %d %s", code, body)
	}
	var sr struct{ State stateDTO }
	json.Unmarshal([]byte(body), &sr)
	// 2^20 = 30*34952 + 10 ; population 36+5*34952 plus partial: just require growth and exact gen
	if sr.State.Gen != "1048576" || sr.State.Population == "36" {
		t.Fatalf("bad step state %+v", sr.State)
	}
	if code, body = call(t, h, "GET", "/api/view?x=-20&y=-10&cols=10&rows=10&z=2", ""); code != 200 || !strings.Contains(body, "blocks") {
		t.Fatalf("view %d %s", code, body)
	}
	if code, body = call(t, h, "POST", "/api/load", `{"name":"glider"}`); code != 200 || !strings.Contains(body, `"population":"5"`) {
		t.Fatalf("load %d %s", code, body)
	}
	if code, body = call(t, h, "POST", "/api/toggle", `{"x":50,"y":50}`); code != 200 || !strings.Contains(body, `"population":"6"`) {
		t.Fatalf("toggle %d %s", code, body)
	}
	if _, body = call(t, h, "POST", "/api/toggle", `{"x":50,"y":50}`); !strings.Contains(body, `"population":"5"`) {
		t.Fatalf("toggle back %s", body)
	}
	if code, body = call(t, h, "GET", "/api/export", ""); code != 200 || !strings.Contains(body, "bo$2bo$3o!") {
		t.Fatalf("export %d %s", code, body)
	}
	if code, body = call(t, h, "GET", "/api/detect", ""); code != 200 || !strings.Contains(body, "spaceship") {
		t.Fatalf("detect %d %s", code, body)
	}
	if code, body = call(t, h, "POST", "/api/load", `{"rle":"x = 3, y = 1, rule = B36/S23\n3o!"}`); code != 200 || !strings.Contains(body, "B36/S23") {
		t.Fatalf("rle load %d %s", code, body)
	}
	if code, body = call(t, h, "POST", "/api/load", `{}`); code != 200 || !strings.Contains(body, `"population":"0"`) {
		t.Fatalf("clear %d %s", code, body)
	}
}

func TestServerErrors(t *testing.T) {
	a, _ := newApp()
	h := a.routes()
	bads := []struct{ m, p, b string }{
		{"POST", "/api/step", `{"n":"nope"}`},
		{"POST", "/api/step", `not json`},
		{"GET", "/api/step", ``},
		{"POST", "/api/load", `{"name":"nonexistent"}`},
		{"POST", "/api/load", `{"rle":"x = 1, y = 1\nQ!"}`},
		{"POST", "/api/load", `{"name":"glider","rule":"B0/S"}`},
		{"GET", "/api/view?x=a&y=0&cols=1&rows=1&z=0", ``},
		{"GET", "/api/view?x=0&y=0&cols=99999&rows=1&z=0", ``},
		{"GET", "/api/view?x=0&y=0&cols=5&rows=5&z=70", ``},
		{"POST", "/api/step", `{"n":"2^60"}`},
	}
	for _, b := range bads {
		code, body := call(t, h, b.m, b.p, b.b)
		if code < 400 || !strings.Contains(body, "error") {
			t.Fatalf("%v: expected error, got %d %s", b, code, body)
		}
	}
	// server survives errors
	if code, _ := call(t, h, "GET", "/api/state", ""); code != 200 {
		t.Fatal("state after errors")
	}
}
