package main

import (
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"unicode"

	"warble/dsp"
	"warble/modem"
	"warble/ofdm"
	"warble/report"
)

func cmdRecv(args []string, stdout, stderr io.Writer) error {
	fs := newFlags("recv", stderr, "[flags] <in.wav>")
	outDir := fs.String("o", ".", "directory to write decoded files into")
	toStdout := fs.Bool("stdout", false, "write the (single) decoded file to stdout instead")
	force := fs.Bool("force", false, "overwrite existing files")
	partial := fs.Bool("partial", false, "also write incomplete transfers (missing frames zero-filled)")
	verbose := fs.Bool("v", false, "print per-frame diagnostics")
	asJSON := fs.Bool("json", false, "print a JSON summary instead of text")
	rep := fs.String("report", "", "write an HTML link report (constellations, channel, SNR) to this path")
	pos, err := parse(fs, args)
	if err != nil {
		return err
	}
	if len(pos) != 1 {
		return usageErr("need exactly one <in.wav>")
	}
	a, err := dsp.ReadWAV(pos[0])
	if err != nil {
		return err
	}
	m := ofdm.New(ofdm.Default)
	res, err := modem.Decode(m, a.Samples, a.Rate)
	if err != nil {
		return err
	}
	info := stdout
	if *toStdout {
		info = stderr
	}
	if *rep != "" {
		if err := os.WriteFile(*rep, []byte(report.Frames(m, res, pos[0])), 0o644); err != nil {
			return err
		}
		fmt.Fprintf(info, "report → %s\n", *rep)
	}
	if *asJSON {
		return writeJSON(info, res)
	}
	if *verbose || len(res.Transfers) == 0 {
		printFrames(info, res)
	}
	if len(res.Transfers) == 0 {
		return fmt.Errorf("no file decoded from %s (%.1f s of audio, %d preamble(s) detected)", pos[0], res.Seconds, len(res.Frames))
	}
	written := 0
	for _, t := range res.Transfers {
		status := "complete"
		if !t.Complete {
			status = fmt.Sprintf("INCOMPLETE: missing frame(s) %v of %d", t.Missing(), t.Count)
		}
		if *toStdout {
			if len(res.Transfers) != 1 {
				return fmt.Errorf("-stdout needs exactly one transfer, found %d", len(res.Transfers))
			}
			if !t.Complete && !*partial {
				return fmt.Errorf("%s is %s (use -partial to emit it anyway)", displayName(t.Name), status)
			}
			if _, err := stdout.Write(t.Data); err != nil {
				return err
			}
			fmt.Fprintf(info, "%s: %d bytes, %s, profile %s\n", displayName(t.Name), t.Total, status, t.Profile.Name)
			written++
			continue
		}
		if !t.Complete && !*partial {
			fmt.Fprintf(info, "%s: %s — not written (use -partial)\n", displayName(t.Name), status)
			continue
		}
		path, err := outputPath(*outDir, t, *force)
		if err != nil {
			return err
		}
		if err := os.WriteFile(path, t.Data, 0o644); err != nil {
			return err
		}
		written++
		fmt.Fprintf(info, "%s: %d bytes → %s (%s, profile %s)\n", displayName(t.Name), t.Total, path, status, t.Profile.Name)
		if !t.Complete {
			gaps := path + ".gaps"
			var sb strings.Builder
			for i, r := range t.MissingRanges() {
				fmt.Fprintf(&sb, "frame %d: bytes %d..%d missing (zero-filled)\n", t.Missing()[i], r[0], r[1]-1)
			}
			if err := os.WriteFile(gaps, []byte(sb.String()), 0o644); err != nil {
				return err
			}
			fmt.Fprintf(info, "  gap map → %s\n", gaps)
		}
	}
	if written == 0 {
		return fmt.Errorf("no complete file decoded")
	}
	return nil
}

// SanitizeName turns an untrusted embedded name into a safe base file name.
func SanitizeName(name string, fileID uint32) string {
	name = strings.ReplaceAll(name, "\\", "/")
	name = filepath.Base(name)
	var b strings.Builder
	for _, r := range name {
		if r == unicode.ReplacementChar || unicode.IsControl(r) || r == '/' || r == ':' || r == 0 {
			continue
		}
		b.WriteRune(r)
	}
	s := strings.TrimSpace(b.String())
	s = strings.TrimLeft(s, ".")
	if s == "" {
		s = fmt.Sprintf("warble-%08x.bin", fileID)
	}
	return s
}

func outputPath(dir string, t *modem.Transfer, force bool) (string, error) {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	base := SanitizeName(t.Name, t.FileID)
	path := filepath.Join(dir, base)
	if force {
		return path, nil
	}
	ext := filepath.Ext(base)
	stem := strings.TrimSuffix(base, ext)
	for i := 1; ; i++ {
		if _, err := os.Lstat(path); os.IsNotExist(err) {
			return path, nil
		}
		path = filepath.Join(dir, fmt.Sprintf("%s.%d%s", stem, i, ext))
		if i > 9999 {
			return "", fmt.Errorf("too many existing copies of %s", base)
		}
	}
}

func printFrames(w io.Writer, res *modem.Result) {
	fmt.Fprintf(w, "%.2f s of audio at %d Hz, %d frame(s) detected\n", res.Seconds, res.InputRate, len(res.Frames))
	for i, fr := range res.Frames {
		t := float64(fr.Pos) / float64(ofdm.Default.Rate)
		if !fr.HeaderOK {
			fmt.Fprintf(w, "  #%d @%.2fs  sync %.2f  SNR %.1f dB  header FAILED (%s)\n", i, t, fr.Detection.Corr, fr.SNRdB, fr.Err)
			continue
		}
		p, _ := modem.ProfileByID(fr.Header.Profile)
		st := "ok"
		if !fr.PayloadOK {
			st = "FAILED (" + fr.Err + ")"
		}
		fmt.Fprintf(w, "  #%d @%.2fs  %q frame %d/%d  %s  %d B  sync %.2f  SNR %.1f dB  EVM-SNR %.1f dB  raw BER %.2e  drift %.1f smp  bursts %d  jammed %d  %s\n",
			i, t, fr.Header.Name, fr.Header.Seq+1, fr.Header.Count, p.Name, fr.Header.Len, fr.Detection.Corr,
			fr.SNRdB, fr.EVMSNRdB, fr.PreFECBER, fr.DriftSamp, fr.BadSymbols, fr.Jammed, st)
	}
}

type jsonFrame struct {
	TimeSec    float64 `json:"time_s"`
	Sync       float64 `json:"sync"`
	HeaderOK   bool    `json:"header_ok"`
	PayloadOK  bool    `json:"payload_ok"`
	Name       string  `json:"name,omitempty"`
	Seq        int     `json:"seq"`
	Count      int     `json:"count"`
	Profile    string  `json:"profile,omitempty"`
	Bytes      int     `json:"bytes"`
	SNRdB      float64 `json:"snr_db"`
	EVMSNRdB   float64 `json:"evm_snr_db"`
	PreFECBER  float64 `json:"pre_fec_ber"`
	DriftSamp  float64 `json:"drift_samples"`
	BadSymbols int     `json:"burst_symbols"`
	Jammed     int     `json:"jammed_carriers"`
	Error      string  `json:"error,omitempty"`
}

type jsonTransfer struct {
	Name     string `json:"name"`
	Bytes    int    `json:"bytes"`
	Frames   int    `json:"frames"`
	Missing  []int  `json:"missing"`
	Complete bool   `json:"complete"`
	Profile  string `json:"profile"`
}

func writeJSON(w io.Writer, res *modem.Result) error {
	out := struct {
		Seconds   float64        `json:"seconds"`
		Rate      int            `json:"rate"`
		Frames    []jsonFrame    `json:"frames"`
		Transfers []jsonTransfer `json:"transfers"`
	}{Seconds: res.Seconds, Rate: res.InputRate, Frames: []jsonFrame{}, Transfers: []jsonTransfer{}}
	for _, fr := range res.Frames {
		jf := jsonFrame{TimeSec: float64(fr.Pos) / float64(ofdm.Default.Rate), Sync: fr.Detection.Corr, HeaderOK: fr.HeaderOK, PayloadOK: fr.PayloadOK,
			SNRdB: fr.SNRdB, EVMSNRdB: fr.EVMSNRdB, PreFECBER: fr.PreFECBER, DriftSamp: fr.DriftSamp, BadSymbols: fr.BadSymbols, Jammed: fr.Jammed, Error: fr.Err}
		if fr.HeaderOK {
			p, _ := modem.ProfileByID(fr.Header.Profile)
			jf.Name, jf.Seq, jf.Count, jf.Profile, jf.Bytes = fr.Header.Name, int(fr.Header.Seq), int(fr.Header.Count), p.Name, int(fr.Header.Len)
		}
		out.Frames = append(out.Frames, jf)
	}
	for _, t := range res.Transfers {
		miss := t.Missing()
		if miss == nil {
			miss = []int{}
		}
		out.Transfers = append(out.Transfers, jsonTransfer{t.Name, t.Total, t.Count, miss, t.Complete, t.Profile.Name})
	}
	enc := json.NewEncoder(w)
	enc.SetIndent("", "  ")
	return enc.Encode(out)
}
