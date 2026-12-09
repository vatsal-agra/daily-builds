package main

import (
	"fmt"
	"io"
	"math"

	"warble/channel"
	"warble/dsp"
)

func cmdSim(args []string, stdout, stderr io.Writer) error {
	fs := newFlags("sim", stderr, "[flags] <in.wav> <out.wav>")
	snr := fs.Float64("snr", math.Inf(1), "in-band SNR in dB (default: no noise)")
	echoes := fs.String("echo", "", "multipath taps as delayMs:gain,... e.g. 1.2:0.4,3.1:-0.25")
	tones := fs.String("tone", "", "interfering tones as hz:dB,... (dB relative to signal)")
	dc := fs.Float64("dc", 0, "DC offset to add")
	wobble := fs.Float64("wobble-db", 0, "slow amplitude modulation depth ±dB")
	wobbleHz := fs.Float64("wobble-hz", 0.5, "amplitude modulation rate (Hz)")
	room := fs.String("room", "", "preset echo set: none|room|hall|harsh (overrides -echo)")
	ppm := fs.Float64("ppm", 0, "receiver sample-clock error in ppm")
	gain := fs.Float64("gain", 1, "linear gain (negative inverts polarity)")
	clip := fs.Float64("clip", 0, "clip level after gain (0 = off)")
	lead := fs.Float64("lead", 0, "seconds of silence to prepend")
	tail := fs.Float64("tail", 0, "seconds of silence to append")
	bursts := fs.Int("bursts", 0, "number of noise bursts")
	burstMs := fs.Float64("burst-ms", 20, "burst duration in ms")
	burstDB := fs.Float64("burst-db", 6, "burst power relative to signal (dB)")
	hum := fs.Float64("hum-db", 0, "mains hum power relative to signal (dB; 0 = off)")
	rate := fs.Int("rate", 0, "resample output to this rate (e.g. 44100; 0 = keep)")
	seed := fs.Int64("seed", 1, "random seed")
	pos, err := parse(fs, args)
	if err != nil {
		return err
	}
	if len(pos) != 2 {
		return usageErr("need <in.wav> <out.wav>")
	}
	ech, err := channel.ParseEchoes(*echoes)
	if err != nil {
		return usageErr("%v", err)
	}
	tn, err := channel.ParseTones(*tones)
	if err != nil {
		return usageErr("%v", err)
	}
	if *room != "" {
		e, ok := channel.Rooms[*room]
		if !ok {
			return usageErr("unknown -room %q (none|room|hall|harsh)", *room)
		}
		ech = e
	}
	if math.IsNaN(*snr) || math.IsNaN(*ppm) || math.IsNaN(*gain) || *gain == 0 || math.IsInf(*gain, 0) || *clip < 0 || *lead < 0 || *tail < 0 || *lead > 600 || *tail > 600 {
		return usageErr("invalid numeric flag (gain ≠ 0, clip/lead/tail ≥ 0)")
	}
	if math.Abs(*ppm) > 10000 {
		return usageErr("-ppm must be within ±10000")
	}
	if *bursts < 0 || *burstMs < 0 {
		return usageErr("-bursts and -burst-ms must be ≥ 0")
	}
	if *rate != 0 && (*rate < 8000 || *rate > 384000) {
		return usageErr("-rate must be 8000..384000")
	}
	a, err := dsp.ReadWAV(pos[0])
	if err != nil {
		return err
	}
	cfg := channel.Config{Rate: a.Rate, Noise: !math.IsInf(*snr, 1), SNRdB: *snr, Echoes: ech, PPM: *ppm, Gain: *gain,
		ClipLevel: *clip, LeadSec: *lead, TailSec: *tail, Bursts: *bursts, BurstMs: *burstMs, BurstDB: *burstDB, HumDB: *hum, Tones: tn, DC: *dc, WobbleDB: *wobble, WobbleHz: *wobbleHz, Seed: *seed}
	y, st, err := channel.Apply(a.Samples, cfg)
	if err != nil {
		return err
	}
	outRate := a.Rate
	if *rate != 0 && *rate != a.Rate {
		y = dsp.Resample(y, float64(a.Rate)/float64(*rate), 24)
		outRate = *rate
	}
	if err := dsp.WriteWAV(pos[1], &dsp.Audio{Rate: outRate, Samples: y}); err != nil {
		return err
	}
	desc := "no noise"
	if cfg.Noise {
		desc = fmt.Sprintf("SNR %.1f dB", *snr)
	}
	fmt.Fprintf(stdout, "%s → %s: %s, %d echo tap(s), %+.0f ppm, gain %.2f, %d clipped, %d Hz\n",
		pos[0], pos[1], desc, len(ech), *ppm, *gain, st.Clipped, outRate)
	return nil
}
