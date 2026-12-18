package fill

import (
	"os"
	"strings"
	"testing"
	"time"

	"gridwright/data"
	"gridwright/grid"
	"gridwright/wordlist"
)

func TestQuick(t *testing.T) {
	wl, _ := wordlist.Load(strings.NewReader(data.Words))
	b, _ := os.ReadFile("/tmp/claude-0/t/g15.txt")
	g, _ := grid.Parse(string(b))
	for _, ms := range []int{40, 50} {
		for _, q := range []float64{2} {
			r, err := Fill(g, wl, Options{MinScore: ms, Quality: q, Timeout: 20 * time.Second})
			if err != nil {
				t.Fatal(err)
			}
			t.Logf("ms=%d q=%v %s %s avg=%.1f min=%d %vms\n%s%v", ms, q, r.Status, r.Message, r.AvgScore, r.MinScore, r.Elapsed, r.Grid, r.Dead)
		}
	}
}
