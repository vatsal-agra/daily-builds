package modem

import (
	"bytes"
	"math/rand"
	"testing"

	"warble/channel"
	"warble/ofdm"
)

func TestQuickImpaired(t *testing.T) {
	m := ofdm.New(ofdm.Default)
	data := make([]byte, 9000)
	rand.New(rand.NewSource(2)).Read(data)
	for _, tc := range []struct {
		prof string
		snr  float64
	}{{"robust", 10}} { // phase-2 gate: 10 dB, 3-tap harsh multipath, clock skew
		for _, ppm := range []float64{0, 200, -300} {
			p, _ := ProfileByName(tc.prof)
			s, _ := Encode(m, "x.bin", data, DefaultTx(p))
			y, _, err := channel.Apply(s, channel.Config{Rate: 48000, Noise: true, SNRdB: tc.snr, PPM: ppm,
				Echoes: []channel.Echo{{0.8, 0.5}, {2.1, -0.35}, {4.0, 0.2}}, Gain: 0.3, LeadSec: 0.7, TailSec: 0.3, Seed: 7})
			if err != nil {
				t.Fatal(err)
			}
			res, _ := Decode(m, y, 48000)
			ok := len(res.Transfers) == 1 && res.Transfers[0].Complete && bytes.Equal(res.Transfers[0].Data, data)
			for _, fr := range res.Frames {
				t.Logf("%s snr=%v ppm=%v: hdr=%v pay=%v snr=%.1f evm=%.1f ber=%.4f shifts=%d drift=%.1f err=%s", tc.prof, tc.snr, ppm, fr.HeaderOK, fr.PayloadOK, fr.SNRdB, fr.EVMSNRdB, fr.PreFECBER, fr.Shifts, fr.DriftSamp, fr.Err)
			}
			if !ok {
				t.Errorf("%s snr=%v ppm=%v FAILED", tc.prof, tc.snr, ppm)
			}
		}
	}
}
