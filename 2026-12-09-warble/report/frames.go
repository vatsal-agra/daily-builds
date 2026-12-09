package report

import (
	"fmt"
	"math"
	"math/cmplx"
	"strings"

	"warble/modem"
	"warble/ofdm"
)

// Frames renders link diagnostics for every frame of a decoded recording.
func Frames(m *ofdm.Modem, res *modem.Result, source string) string {
	var b strings.Builder
	ok, hdr := 0, 0
	for _, fr := range res.Frames {
		if fr.PayloadOK {
			ok++
		}
		if fr.HeaderOK {
			hdr++
		}
	}
	files := 0
	for _, t := range res.Transfers {
		if t.Complete {
			files++
		}
	}
	b.WriteString(`<div class="tiles">`)
	b.WriteString(tile(fmt.Sprintf("%.1f s", res.Seconds), fmt.Sprintf("audio at %d Hz", res.InputRate)))
	b.WriteString(tile(fmt.Sprintf("%d / %d", ok, len(res.Frames)), "frames decoded / detected"))
	b.WriteString(tile(fmt.Sprintf("%d", files), "complete files"))
	if len(res.Frames) > 0 {
		mean := 0.0
		for _, fr := range res.Frames {
			mean += fr.SNRdB
		}
		b.WriteString(tile(fmt.Sprintf("%.1f dB", mean/float64(len(res.Frames))), "mean measured SNR"))
	}
	b.WriteString(`</div>`)

	if len(res.Transfers) > 0 {
		b.WriteString(`<div class="card"><h2>Files</h2><div class="tablewrap"><table><tr><th>name</th><th>bytes</th><th>frames</th><th>profile</th><th>status</th></tr>`)
		for _, t := range res.Transfers {
			st := `<span class="ok">✓ complete</span>`
			if !t.Complete {
				st = fmt.Sprintf(`<span class="fail">✗ missing %v</span>`, t.Missing())
			}
			fmt.Fprintf(&b, `<tr><td>%s</td><td>%d</td><td>%d</td><td>%s</td><td>%s</td></tr>`, esc(t.Name), t.Total, t.Count, esc(t.Profile.Name), st)
		}
		b.WriteString(`</table></div></div>`)
	}

	b.WriteString(`<div class="card"><h2>Frames</h2><p class="sub">Each preamble the dual detector found, in order. Hover a row's metrics in the charts below for detail.</p><div class="tablewrap"><table><tr><th>#</th><th>time</th><th>file · frame</th><th>profile</th><th>sync ρ</th><th>SNR</th><th>EVM-SNR</th><th>raw BER</th><th>drift</th><th>bursts</th><th>jammed</th><th>result</th></tr>`)
	for i, fr := range res.Frames {
		t := float64(fr.Pos) / float64(m.P.Rate)
		name, prof := "—", "—"
		if fr.HeaderOK {
			p, _ := modem.ProfileByID(fr.Header.Profile)
			name = fmt.Sprintf("%s · %d/%d", fr.Header.Name, fr.Header.Seq+1, fr.Header.Count)
			prof = p.Name
		}
		resStr := `<span class="ok">✓</span>`
		if !fr.PayloadOK {
			resStr = `<span class="fail">✗ ` + esc(fr.Err) + `</span>`
		}
		fmt.Fprintf(&b, `<tr><td>%d</td><td>%.2f s</td><td>%s</td><td>%s</td><td>%.2f</td><td>%.1f dB</td><td>%.1f dB</td><td>%.1e</td><td>%.1f smp</td><td>%d</td><td>%d</td><td>%s</td></tr>`,
			i, t, esc(name), esc(prof), fr.Detection.Corr, fr.SNRdB, fr.EVMSNRdB, fr.PreFECBER, fr.DriftSamp, fr.BadSymbols, fr.Jammed, resStr)
	}
	b.WriteString(`</table></div></div>`)

	for i, fr := range res.Frames {
		if !fr.HeaderOK {
			continue
		}
		p, _ := modem.ProfileByID(fr.Header.Profile)
		fmt.Fprintf(&b, `<div class="card"><h2>Frame %d — %s</h2><p class="sub">%s, frame %d of %d, %d bytes. Delay spread: %s.</p><div class="grid2"><div>`,
			i, esc(p.Name), esc(fr.Header.Name), fr.Header.Seq+1, fr.Header.Count, fr.Header.Len, esc(delaySummary(m, fr.Channel)))
		b.WriteString(`<h2>Constellation</h2><p class="sub">Equalised payload points (erased carriers excluded) over the ideal grid.</p>`)
		b.WriteString(constellation(fr.Points, p.Mod))
		b.WriteString(`</div><div><h2>Channel</h2><p class="sub">Estimated |H| per carrier (dB, relative to its mean) — dips are multipath notches.</p>`)
		b.WriteString(channelChart(m, fr))
		b.WriteString(`</div></div><h2 style="margin-top:14px">Per-carrier SNR</h2><p class="sub">From training + CRC-verified header symbols. Tinted columns marked ✕ are carriers erased as narrowband-jammed; red bars are below 0 dB.</p>`)
		b.WriteString(snrBars(m, fr))
		b.WriteString(`</div>`)
	}
	return page("Warble link report", source, b.String())
}

func constellation(pts []complex128, mod ofdm.Modulation) string {
	const w, pad = 300.0, 18.0
	lim := 1.6
	sc := func(v float64) float64 { return w/2 + v/lim*(w/2-pad) }
	var b strings.Builder
	fmt.Fprintf(&b, `<svg viewBox="0 0 %.0f %.0f" style="max-width:340px;margin:auto" role="img" aria-label="constellation">`, w, w)
	fmt.Fprintf(&b, `<line class="ax" x1="%.0f" x2="%.0f" y1="%.0f" y2="%.0f"/><line class="ax" y1="%.0f" y2="%.0f" x1="%.0f" x2="%.0f"/>`, pad, w-pad, w/2, w/2, pad, w-pad, w/2, w/2)
	for _, z := range pts {
		x, y := real(z), imag(z)
		if math.Abs(x) > lim || math.Abs(y) > lim || math.IsNaN(x) || math.IsNaN(y) {
			continue
		}
		fmt.Fprintf(&b, `<circle cx="%.1f" cy="%.1f" r="1.4" fill="var(--s1)" opacity=".55"/>`, sc(x), sc(-y))
	}
	for _, p := range mod.Points() {
		fmt.Fprintf(&b, `<circle cx="%.1f" cy="%.1f" r="4.5" fill="none" stroke="var(--ink)" stroke-width="1.5" data-tip="ideal %+.3f%+.3fi"/>`, sc(real(p)), sc(-imag(p)), real(p), imag(p))
	}
	b.WriteString(`</svg>`)
	return b.String()
}

func channelChart(m *ofdm.Modem, fr modem.FrameResult) string {
	mean := 0.0
	for _, h := range fr.Channel {
		mean += real(h)*real(h) + imag(h)*imag(h)
	}
	mean /= float64(len(fr.Channel))
	s := Series{Name: "|H|", Color: "--s1"}
	lo, hi := 0.0, 0.0
	for i, h := range fr.Channel {
		k := m.Carriers[i]
		f := float64(k) * float64(m.P.Rate) / float64(m.P.N) / 1000
		db := 10 * math.Log10((real(h)*real(h)+imag(h)*imag(h))/mean+1e-12)
		s.X = append(s.X, f)
		s.Y = append(s.Y, db)
		s.Tips = append(s.Tips, fmt.Sprintf("%.3f kHz\n|H| %+.1f dB\nphase %+.0f°", f, db, cmplx.Phase(h)*180/math.Pi))
		lo, hi = math.Min(lo, db), math.Max(hi, db)
	}
	lo = math.Floor(lo/5)*5 - 0
	hi = math.Ceil(hi/5) * 5
	if hi-lo < 10 {
		hi = lo + 10
	}
	return LineChart([]Series{s}, "frequency (kHz)", "|H| (dB)", s.X[0], s.X[len(s.X)-1], lo, hi, false, func(v float64) string { return fmtNum(v) })
}

func snrBars(m *ofdm.Modem, fr modem.FrameResult) string {
	f := frame{w: 1000, h: 220, l: 52, r: 10, t: 10, b: 38}
	f.x0 = float64(m.Carriers[0]) - 0.5
	f.x1 = float64(m.Carriers[len(m.Carriers)-1]) + 0.5
	maxdb := 10.0
	for _, s := range fr.CarrierSNR {
		maxdb = math.Max(maxdb, 10*math.Log10(s+1e-12))
	}
	f.y0, f.y1 = 0, math.Ceil(maxdb/10)*10
	var b strings.Builder
	fmt.Fprintf(&b, `<svg viewBox="0 0 %.0f %.0f" role="img" aria-label="per-carrier SNR">`, f.w, f.h)
	var xt []float64
	for _, k := range []float64{1, 2, 3, 4, 5, 6, 7} {
		xt = append(xt, k*1000*float64(m.P.N)/float64(m.P.Rate))
	}
	f.axes(&b, "frequency (kHz)", "SNR (dB)", nil, niceTicks(f.y0, f.y1, 4), fmtNum)
	for _, x := range xt {
		fmt.Fprintf(&b, `<text x="%.1f" y="%.1f" text-anchor="middle">%s</text>`, f.px(x), f.h-f.b+16, fmtNum(x*float64(m.P.Rate)/float64(m.P.N)/1000))
	}
	bw := (f.w - f.l - f.r) / float64(len(m.Carriers))
	pilot := map[int]bool{}
	for _, k := range m.Pilots {
		pilot[k] = true
	}
	for i, s := range fr.CarrierSNR {
		k := m.Carriers[i]
		db := 10 * math.Log10(s+1e-12)
		col := "--s1"
		jam := i < len(fr.JamMask) && fr.JamMask[i]
		if db < 0 {
			col = "--bad"
		}
		if jam {
			fmt.Fprintf(&b, `<rect x="%.1f" y="%.0f" width="%.1f" height="%.0f" fill="var(--bad)" opacity=".18"/>`, f.px(float64(k))-bw/2, f.t, bw, f.h-f.b-f.t)
			fmt.Fprintf(&b, `<text x="%.1f" y="%.0f" text-anchor="middle" style="fill:var(--bad)">✕</text>`, f.px(float64(k)), f.t+10)
		}
		top := f.py(math.Max(db, 0.3))
		x := f.px(float64(k)) - bw/2 + 1
		hgt := f.h - f.b - top
		kind := "data"
		if pilot[k] {
			kind = "pilot"
		}
		if jam {
			kind += ", erased: narrowband interference"
		}
		fmt.Fprintf(&b, `<rect x="%.1f" y="%.1f" width="%.1f" height="%.1f" rx="2" fill="var(%s)"/>`, x, top, math.Max(bw-2, 1), hgt, col)
		fmt.Fprintf(&b, `<rect x="%.1f" y="%.0f" width="%.1f" height="%.0f" fill="transparent" data-tip="carrier %d (%s, %.0f Hz)&#10;SNR %.1f dB"/>`,
			x-1, f.t, bw, f.h-f.b-f.t, k, kind, float64(k)*float64(m.P.Rate)/float64(m.P.N), db)
	}
	b.WriteString(`</svg>`)
	return b.String()
}

// delaySummary describes the multipath delay profile estimated from the
// channel response.
func delaySummary(m *ofdm.Modem, ch []complex128) string {
	taps := modem.DelayProfile(m, ch)
	if len(taps) == 0 {
		return "n/a"
	}
	var parts []string
	for i, t := range taps {
		if i >= 4 {
			break
		}
		parts = append(parts, fmt.Sprintf("%.2f ms (%+.0f dB)", t.DelayMs, t.RelDB))
	}
	return fmt.Sprintf("strongest paths %s; CP covers %.1f ms", strings.Join(parts, ", "), 1000*float64(m.P.CP)/float64(m.P.Rate))
}
