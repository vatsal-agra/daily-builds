package main

import "testing"

func TestSanitizeName(t *testing.T) {
	cases := map[string]string{
		"photo.jpg":        "photo.jpg",
		"../../etc/passwd": "passwd",
		"..\\..\\win.ini":  "win.ini",
		"/abs/path/x.txt":  "x.txt",
		"..":               "warble-0000002a.bin",
		"":                 "warble-0000002a.bin",
		".bashrc":          "bashrc",
		"a\nb\x00c.txt":    "abc.txt",
		"C:evil.txt":       "Cevil.txt",
		"   ":              "warble-0000002a.bin",
		"naïve résumé.pdf": "naïve résumé.pdf",
		"bad\xffutf8.bin":  "badutf8.bin",
	}
	for in, want := range cases {
		if got := SanitizeName(in, 42); got != want {
			t.Errorf("SanitizeName(%q) = %q, want %q", in, got, want)
		}
	}
}
