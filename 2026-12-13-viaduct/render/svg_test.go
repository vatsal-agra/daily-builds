package render

import (
	"encoding/xml"
	"io"
	"strings"
	"testing"

	"viaduct/board"
	"viaduct/drc"
)

func TestSVGIsWellFormedAndComplete(t *testing.T) {
	b, err := board.Parse(strings.NewReader("board 20 10\nlayers 2\npart R1 R0805 at 4 5\npart J1 HDR1x2 at 15 5\nnet A R1.2 J1.1\n" +
		"track 0 4.95 5 15 3.73 0.25 A\ntrack 1 2 2 6 2 0.25 A\nvia 6 2 0.6 0.3 A\n"))
	if err != nil {
		t.Fatal(err)
	}
	var sb strings.Builder
	viol := []drc.Violation{{Kind: "short", X: 3, Y: 3, Msg: "a <b> & c"}}
	if err := SVG(&sb, b, Options{Violations: viol, Title: "t & t", Highlight: -1}); err != nil {
		t.Fatal(err)
	}
	s := sb.String()
	dec := xml.NewDecoder(strings.NewReader(s))
	for {
		_, err := dec.Token()
		if err == io.EOF {
			break
		}
		if err != nil {
			t.Fatalf("SVG is not well-formed XML: %v", err)
		}
	}
	for _, want := range []string{`id="layer-0"`, `id="layer-1"`, "<line", "short: a &lt;b&gt; &amp; c", ">R1<", ">J1<"} {
		if !strings.Contains(s, want) {
			t.Errorf("SVG lacks %q", want)
		}
	}
	// Hiding the bottom layer drops its group.
	sb.Reset()
	SVG(&sb, b, Options{Layers: []bool{true, false}, Highlight: -1})
	if strings.Contains(sb.String(), `id="layer-1"`) {
		t.Error("hidden layer still drawn")
	}
}
