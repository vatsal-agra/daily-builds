package report

import (
	"strings"
	"testing"

	"warble/channel"
	"warble/modem"
	"warble/ofdm"
)

func TestReportsRenderAndEscape(t *testing.T) {
	m := ofdm.New(ofdm.Default)
	p, _ := modem.ProfileByName("fast")
	s, _ := modem.Encode(m, `<script>alert(1)</script>.txt`, []byte("payload"), modem.DefaultTx(p))
	y, _, _ := channel.Apply(s, channel.Config{Rate: 48000, Noise: true, SNRdB: 20, Tones: []channel.Tone{{Hz: 3000, DB: -5}}, Seed: 1})
	res, _ := modem.Decode(m, y, 48000)
	h := Frames(m, res, "rx.wav")
	if strings.Contains(h, "<script>alert") {
		t.Fatal("file name not escaped")
	}
	for _, want := range []string{"<svg", "Constellation", "Per-carrier SNR", "prefers-color-scheme:dark", `data-theme="dark"`, "data-tip", "✕"} {
		if !strings.Contains(h, want) {
			t.Fatalf("link report missing %q", want)
		}
	}
	if strings.Contains(h, "http://") || strings.Contains(h, "https://") {
		t.Fatal("report must be self-contained")
	}
	pts := modem.Sweep(m, modem.SweepConfig{Profiles: modem.Profiles[:2], SNRs: []float64{0, 8}, Trials: 2, Payload: 100, Seed: 1})
	sw := Sweep(m, pts, SweepMeta{Channel: "test", Trials: 2, Payload: 100})
	for _, want := range []string{"Frame error rate", "Bit error rate", "ultra", "robust", "<table>"} {
		if !strings.Contains(sw, want) {
			t.Fatalf("sweep report missing %q", want)
		}
	}
}
