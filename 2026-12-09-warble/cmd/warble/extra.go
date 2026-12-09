package main

import (
	"encoding/json"
	"fmt"
	"io"
	"os"
	"strconv"
	"strings"
	"time"

	"warble/channel"
	"warble/dsp"
	"warble/modem"
	"warble/ofdm"
	"warble/report"
)

func parseRange(s string) ([]float64, error) {
	parts := strings.Split(s, ":")
	if len(parts) != 3 {
		return nil, fmt.Errorf("want start:stop:step, got %q", s)
	}
	var v [3]float64
	for i, p := range parts {
		f, err := strconv.ParseFloat(p, 64)
		if err != nil {
			return nil, fmt.Errorf("bad number %q", p)
		}
		v[i] = f
	}
	if v[2] <= 0 || v[1] < v[0] || (v[1]-v[0])/v[2] > 200 {
		return nil, fmt.Errorf("range %q must satisfy start ≤ stop, step > 0, ≤ 200 points", s)
	}
	var out []float64
	for x := v[0]; x <= v[1]+1e-9; x += v[2] {
		out = append(out, x)
	}
	return out, nil
}

func cmdSweep(args []string, stdout, stderr io.Writer) error {
	fs := newFlags("sweep", stderr, "[flags]")
	profs := fs.String("profiles", "all", "comma-separated profiles, or all")
	snr := fs.String("snr", "0:24:1", "SNR range start:stop:step (dB)")
	trials := fs.Int("trials", 10, "frames per point (1..1000)")
	payload := fs.Int("payload", 1024, "bytes per frame (1..65535)")
	room := fs.String("room", "room", "multipath preset: none|room|hall|harsh")
	ppm := fs.Float64("ppm", 100, "clock error (ppm)")
	seed := fs.Int64("seed", 1, "random seed")
	out := fs.String("o", "sweep.html", "HTML report path (empty to skip)")
	js := fs.String("json", "", "also write points as JSON to this path")
	pos, err := parse(fs, args)
	if err != nil {
		return err
	}
	if len(pos) != 0 {
		return usageErr("sweep takes no positional arguments")
	}
	snrs, err := parseRange(*snr)
	if err != nil {
		return usageErr("-snr: %v", err)
	}
	if *trials < 1 || *trials > 1000 || *payload < 1 || *payload > modem.MaxFramePayload {
		return usageErr("-trials must be 1..1000 and -payload 1..%d", modem.MaxFramePayload)
	}
	ech, ok := channel.Rooms[*room]
	if !ok {
		return usageErr("unknown -room %q", *room)
	}
	var list []modem.Profile
	if *profs == "all" {
		list = modem.Profiles
	} else {
		for _, n := range strings.Split(*profs, ",") {
			p, err := modem.ProfileByName(strings.TrimSpace(n))
			if err != nil {
				return usageErr("%v", err)
			}
			list = append(list, p)
		}
	}
	m := ofdm.New(ofdm.Default)
	t0 := time.Now()
	fmt.Fprintf(stderr, "sweeping %d profile(s) × %d SNR points × %d trials…\n", len(list), len(snrs), *trials)
	pts := modem.Sweep(m, modem.SweepConfig{Profiles: list, SNRs: snrs, Trials: *trials, Payload: *payload,
		Channel: channel.Config{Echoes: ech, PPM: *ppm}, Seed: *seed})
	fmt.Fprintf(stdout, "%-9s %s\n", "profile", "FER by SNR (dB)")
	for _, p := range list {
		var sb strings.Builder
		for _, pt := range pts {
			if pt.Profile == p.Name {
				fmt.Fprintf(&sb, " %g:%.0f%%", pt.SNRdB, 100*pt.FER)
			}
		}
		th, ok := modem.Threshold(pts, p.Name, 0)
		ts := "not reached"
		if ok {
			ts = fmt.Sprintf("%.0f dB", th)
		}
		fmt.Fprintf(stdout, "%-9s 0%% FER from %s |%s\n", p.Name, ts, sb.String())
	}
	fmt.Fprintf(stderr, "done in %s\n", time.Since(t0).Round(time.Millisecond))
	desc := fmt.Sprintf("%s multipath, %+g ppm clock error", *room, *ppm)
	if *out != "" {
		html := report.Sweep(m, pts, report.SweepMeta{Channel: desc, Trials: *trials, Payload: *payload})
		if err := os.WriteFile(*out, []byte(html), 0o644); err != nil {
			return err
		}
		fmt.Fprintf(stdout, "report → %s\n", *out)
	}
	if *js != "" {
		b, _ := json.MarshalIndent(pts, "", "  ")
		if err := os.WriteFile(*js, b, 0o644); err != nil {
			return err
		}
	}
	return nil
}

func cmdProbe(args []string, stdout, stderr io.Writer) error {
	fs := newFlags("probe", stderr, "[flags] <recording.wav>   |   warble probe -gen <probe.wav>")
	gen := fs.String("gen", "", "write the standard probe signal to this WAV and exit")
	margin := fs.Float64("margin", 3, "safety margin (dB) for the recommendation")
	pos, err := parse(fs, args)
	if err != nil {
		return err
	}
	m := ofdm.New(ofdm.Default)
	if *gen != "" {
		if len(pos) != 0 {
			return usageErr("-gen takes no positional arguments")
		}
		s := modem.ProbeSignal(m)
		if err := dsp.WriteWAV(*gen, &dsp.Audio{Rate: m.P.Rate, Samples: s}); err != nil {
			return err
		}
		fmt.Fprintf(stdout, "probe signal → %s (%.1f s). Play it through the link, record it, then run: warble probe <recording.wav>\n", *gen, float64(len(s))/float64(m.P.Rate))
		return nil
	}
	if len(pos) != 1 {
		return usageErr("need <recording.wav> (or -gen <probe.wav>)")
	}
	a, err := dsp.ReadWAV(pos[0])
	if err != nil {
		return err
	}
	res, err := modem.Decode(m, a.Samples, a.Rate)
	if err != nil {
		return err
	}
	q, ok := modem.Assess(m, res, *margin)
	if !ok {
		return fmt.Errorf("no Warble frame header decoded in %s — the link is below the most robust profile, or the recording holds no Warble signal", pos[0])
	}
	fmt.Fprintf(stdout, "frames analysed     %d\n", q.Frames)
	fmt.Fprintf(stdout, "measured SNR        worst %.1f dB, mean %.1f dB\n", q.SNRdB, q.MeanSNRdB)
	if q.Jammed > 0 {
		fmt.Fprintf(stdout, "interference        %d carrier(s) erased as narrowband-jammed\n", q.Jammed)
	}
	var paths []string
	for i, p := range q.Paths {
		if i >= 4 {
			break
		}
		paths = append(paths, fmt.Sprintf("%.2f ms (%+.0f dB)", p.DelayMs, p.RelDB))
	}
	fmt.Fprintf(stdout, "multipath           %s\n", strings.Join(paths, ", "))
	cp := 1000 * float64(m.P.CP) / float64(m.P.Rate)
	if q.MaxDelayMs > cp {
		fmt.Fprintf(stdout, "WARNING             echo at %.1f ms exceeds the %.1f ms cyclic prefix — expect inter-symbol interference\n", q.MaxDelayMs, cp)
	}
	fmt.Fprintf(stdout, "\n%-9s %9s %8s  %s\n", "profile", "bit/s", "needs", "verdict")
	for _, p := range modem.Profiles {
		v := "ok"
		switch {
		case q.SNRdB < p.MinSNR:
			v = "too fast for this link"
		case q.SNRdB < p.MinSNR+*margin:
			v = "marginal"
		}
		mark := " "
		if p.ID == q.Recommended.ID && q.AboveAny {
			mark = "→"
		}
		fmt.Fprintf(stdout, "%s%-8s %9.0f %5.0f dB  %s\n", mark, p.Name, p.Bitrate(m), p.MinSNR, v)
	}
	if q.AboveAny {
		fmt.Fprintf(stdout, "\nrecommended: warble send -profile %s …   (%.0f bit/s with %.0f dB margin)\n", q.Recommended.Name, q.Recommended.Bitrate(m), *margin)
	} else {
		fmt.Fprintf(stdout, "\nno profile has %.0f dB of margin here; ultra is the best chance — reduce distance/noise or raise volume\n", *margin)
	}
	return nil
}
