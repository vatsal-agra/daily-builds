package report

import (
	"fmt"
	"math"
	"strings"

	"warble/modem"
	"warble/ofdm"
)

// SweepMeta describes how a sweep was run (shown in the report).
type SweepMeta struct {
	Channel string
	Trials  int
	Payload int
}

// Sweep renders FER/BER waterfall curves and the measured thresholds.
func Sweep(m *ofdm.Modem, pts []modem.SweepPoint, meta SweepMeta) string {
	var names []string
	seen := map[string]bool{}
	for _, p := range pts {
		if !seen[p.Profile] {
			seen[p.Profile] = true
			names = append(names, p.Profile)
		}
	}
	x0, x1 := math.Inf(1), math.Inf(-1)
	for _, p := range pts {
		x0, x1 = math.Min(x0, p.SNRdB), math.Max(x1, p.SNRdB)
	}
	if x1 <= x0 {
		x1 = x0 + 1
	}
	var fer, ber []Series
	minBER := 1e-5
	for i, n := range names {
		col := seriesVar[i%len(seriesVar)]
		f := Series{Name: n, Color: col}
		bs := Series{Name: n, Color: col}
		for _, p := range pts {
			if p.Profile != n {
				continue
			}
			tip := fmt.Sprintf("%s @ %.1f dB\nFER %.0f%% (%d/%d ok)\nBER %.2e\nmeasured SNR %.1f dB", n, p.SNRdB, 100*p.FER, p.FramesOK, p.Trials, p.BER, p.MeasSNRdB)
			f.X, f.Y, f.Tips = append(f.X, p.SNRdB), append(f.Y, 100*p.FER), append(f.Tips, tip)
			bs.X, bs.Y, bs.Tips = append(bs.X, p.SNRdB), append(bs.Y, p.BER), append(bs.Tips, tip)
		}
		fer = append(fer, f)
		ber = append(ber, bs)
	}
	var b strings.Builder
	b.WriteString(`<div class="tiles">`)
	for _, n := range names {
		th, ok := modem.Threshold(pts, n, 0)
		val := "—"
		if ok {
			val = fmt.Sprintf("%.0f dB", th)
		}
		p, err := modem.ProfileByName(n)
		rate := ""
		if err == nil {
			rate = fmt.Sprintf(" · %.1f kbit/s", p.Bitrate(m)/1000)
		}
		b.WriteString(tile(val, n+rate+" — error-free from"))
	}
	b.WriteString(`</div>`)
	fmt.Fprintf(&b, `<div class="card"><p class="sub" style="margin:0">Every point transmits %d random %d-byte frames through the channel simulator (%s) and decodes them with the full receiver. Nothing is modelled analytically. BER counts every bit of a frame whose header was lost.</p></div>`,
		meta.Trials, meta.Payload, esc(meta.Channel))
	b.WriteString(`<div class="grid2"><div class="card"><h2>Frame error rate</h2><p class="sub">Share of frames failing CRC or never detected.</p>`)
	b.WriteString(LineChart(fer, "in-band SNR (dB)", "FER (%)", x0, x1, 0, 100, false, func(v float64) string { return fmtNum(v) }))
	b.WriteString(`</div><div class="card"><h2>Bit error rate after FEC</h2><p class="sub">Log scale; points at zero errors are omitted.</p>`)
	for _, s := range ber {
		for _, v := range s.Y {
			if v > 0 && v < minBER {
				minBER = v
			}
		}
	}
	lo := math.Floor(math.Log10(minBER))
	b.WriteString(LineChart(ber, "in-band SNR (dB)", "BER", x0, x1, lo, 0, true, func(v float64) string { return fmt.Sprintf("1e%d", int(v)) }))
	b.WriteString(`</div></div>`)
	b.WriteString(`<div class="card"><h2>Data</h2><details><summary>Show every measured point</summary><div class="tablewrap"><table><tr><th>profile</th><th>SNR</th><th>trials</th><th>headers ok</th><th>frames ok</th><th>FER</th><th>BER</th><th>raw BER</th><th>measured SNR</th></tr>`)
	for _, p := range pts {
		fmt.Fprintf(&b, `<tr><td>%s</td><td>%.1f</td><td>%d</td><td>%d</td><td>%d</td><td>%.1f%%</td><td>%.2e</td><td>%.2e</td><td>%.1f</td></tr>`,
			esc(p.Profile), p.SNRdB, p.Trials, p.HeadersOK, p.FramesOK, 100*p.FER, p.BER, p.PreFECBER, p.MeasSNRdB)
	}
	b.WriteString(`</table></div></details></div>`)
	return page("Warble performance sweep", fmt.Sprintf("%d profiles · %.0f–%.0f dB · %s", len(names), x0, x1, meta.Channel), b.String())
}
