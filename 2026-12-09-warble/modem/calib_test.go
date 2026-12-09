package modem

import (
	"os"
	"testing"

	"warble/channel"
	"warble/ofdm"
)

func TestCalibrate(t *testing.T) {
	if os.Getenv("WARBLE_CALIB") == "" {
		t.Skip("set WARBLE_CALIB=1")
	}
	m := ofdm.New(ofdm.Default)
	var snrs []float64
	for s := 0.0; s <= 24; s += 1 {
		snrs = append(snrs, s)
	}
	pts := Sweep(m, SweepConfig{Profiles: Profiles, SNRs: snrs, Trials: 20, Payload: 1024,
		Channel: channel.Config{Echoes: channel.Rooms["room"], PPM: 100}, Seed: 1})
	for _, p := range pts {
		t.Logf("%-8s %4.0f dB  FER %.2f  BER %.2e  raw %.3f  meas %.1f", p.Profile, p.SNRdB, p.FER, p.BER, p.PreFECBER, p.MeasSNRdB)
	}
	for _, p := range Profiles {
		th, ok := Threshold(pts, p.Name, 0.0)
		t.Logf("THRESHOLD %s: %.0f dB (%v)", p.Name, th, ok)
	}
}
