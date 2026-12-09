package main

import (
	"fmt"
	"io"
	"math"
	"os"
	"path/filepath"

	"warble/dsp"
	"warble/modem"
	"warble/ofdm"
)

func cmdSend(args []string, stdin io.Reader, stdout, stderr io.Writer) error {
	fs := newFlags("send", stderr, "[flags] <file|-> <out.wav>")
	profile := fs.String("profile", "robust", "ultra|robust|standard|fast|turbo|auto")
	snr := fs.Float64("snr", math.NaN(), "measured link SNR in dB (needed by -profile auto; see 'warble recv -v')")
	margin := fs.Float64("margin", 3, "safety margin in dB for -profile auto")
	frame := fs.Int("frame-size", modem.DefaultFramePayload, "payload bytes per frame (1..65535)")
	name := fs.String("name", "", "file name to embed (default: input base name)")
	lead := fs.Float64("lead", 0.25, "seconds of silence before the first frame")
	gap := fs.Float64("gap", 0.15, "seconds of silence between frames")
	pos, err := parse(fs, args)
	if err != nil {
		return err
	}
	if len(pos) != 2 {
		return usageErr("need <file|-> <out.wav>")
	}
	if *frame < 1 || *frame > modem.MaxFramePayload {
		return usageErr("-frame-size must be 1..%d", modem.MaxFramePayload)
	}
	if *lead < 0 || *gap < 0 || *lead > 60 || *gap > 60 || math.IsNaN(*lead) || math.IsNaN(*gap) {
		return usageErr("-lead and -gap must be between 0 and 60 seconds")
	}
	m := ofdm.New(ofdm.Default)
	var p modem.Profile
	if *profile == "auto" {
		if math.IsNaN(*snr) {
			return usageErr("-profile auto needs -snr (measure it with 'warble recv -v' on a test recording)")
		}
		var ok bool
		p, ok = modem.Recommend(*snr, *margin)
		if !ok {
			fmt.Fprintf(stderr, "warning: %.1f dB is below every profile's requirement (+%.1f dB margin); using %s anyway\n", *snr, *margin, p.Name)
		}
		fmt.Fprintf(stderr, "auto: SNR %.1f dB, margin %.1f dB → profile %s\n", *snr, *margin, p.Name)
	} else if p, err = modem.ProfileByName(*profile); err != nil {
		return usageErr("%v", err)
	}

	var data []byte
	src := pos[0]
	if src == "-" {
		data, err = io.ReadAll(stdin)
	} else {
		var st os.FileInfo
		if st, err = os.Stat(src); err == nil && st.IsDir() {
			return fmt.Errorf("%s is a directory", src)
		}
		data, err = os.ReadFile(src)
	}
	if err != nil {
		return err
	}
	nm := *name
	if nm == "" && src != "-" {
		nm = filepath.Base(src)
	}
	if len(nm) > 32 {
		fmt.Fprintf(stderr, "warning: name %q is longer than 32 bytes and will be truncated\n", nm)
	}
	o := modem.DefaultTx(p)
	o.FramePayload, o.LeadIn, o.Gap = *frame, *lead, *gap
	samples, err := modem.Encode(m, nm, data, o)
	if err != nil {
		return err
	}
	if err := dsp.WriteWAV(pos[1], &dsp.Audio{Rate: m.P.Rate, Samples: samples}); err != nil {
		return err
	}
	secs := float64(len(samples)) / float64(m.P.Rate)
	frames := (len(data) + *frame - 1) / *frame
	if frames == 0 {
		frames = 1
	}
	fmt.Fprintf(stdout, "%s: %d bytes → %s (%d frame(s), profile %s, %.1f s, %.0f bit/s net)\n",
		displayName(nm), len(data), pos[1], frames, p.Name, secs, float64(8*len(data))/math.Max(secs, 1e-9))
	return nil
}

func displayName(s string) string {
	if s == "" {
		return "(stdin)"
	}
	return s
}

func cmdProfiles(stdout io.Writer) error {
	m := ofdm.New(ofdm.Default)
	fmt.Fprintf(stdout, "%-9s %-6s %-5s %9s %9s\n", "profile", "mod", "rate", "net bit/s", "min SNR")
	for _, p := range modem.Profiles {
		fmt.Fprintf(stdout, "%-9s %-6s %-5s %9.0f %7.0f dB\n", p.Name, p.Mod.Name, p.Rate.Name, p.Bitrate(m), p.MinSNR)
	}
	fmt.Fprintf(stdout, "\nOFDM: %d Hz, %d-pt FFT, CP %d (%.1f ms), carriers %.0f–%.0f Hz (%d data + %d pilots)\n",
		m.P.Rate, m.P.N, m.P.CP, 1000*float64(m.P.CP)/float64(m.P.Rate),
		float64(m.P.First)*float64(m.P.Rate)/float64(m.P.N), float64(m.P.Last)*float64(m.P.Rate)/float64(m.P.N),
		len(m.Data), len(m.Pilots))
	return nil
}
