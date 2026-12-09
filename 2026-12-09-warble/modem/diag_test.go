package modem

import (
	"math"
	"math/rand"
	"testing"

	"warble/channel"
	"warble/ofdm"
)

func TestDiag(t *testing.T) {
	m := ofdm.New(ofdm.Default)
	data := make([]byte, 4000)
	rand.New(rand.NewSource(2)).Read(data)
	p, _ := ProfileByName("robust")
	s, _ := Encode(m, "x.bin", data, DefaultTx(p))
	cases := []struct {
		name string
		c    channel.Config
	}{
		{"awgn10", channel.Config{Noise: true, SNRdB: 10}},
		{"awgn6", channel.Config{Noise: true, SNRdB: 6}},
		{"echo-nonoise", channel.Config{Echoes: []channel.Echo{{0.8, 0.5}, {2.1, -0.35}, {4.0, 0.2}}}},
		{"ppm-nonoise", channel.Config{PPM: 200}},
		{"echo10", channel.Config{Noise: true, SNRdB: 10, Echoes: []channel.Echo{{0.8, 0.5}, {2.1, -0.35}, {4.0, 0.2}}}},
		{"lead", channel.Config{Noise: true, SNRdB: 10, LeadSec: 0.7}},
	}
	for _, tc := range cases {
		tc.c.Rate = 48000
		tc.c.Seed = 3
		y, _, _ := channel.Apply(s, tc.c)
		res, _ := Decode(m, y, 48000)
		for _, fr := range res.Frames {
			t.Logf("exp=%.4f %s: pos=%d corr=%.2f hdr=%v pay=%v snr=%.1f evm=%.1f ber=%.4f shifts=%d drift=%.1f err=%s", expectedQPSK(fr.CarrierSNR), tc.name, fr.Pos, fr.Detection.Corr, fr.HeaderOK, fr.PayloadOK, fr.SNRdB, fr.EVMSNRdB, fr.PreFECBER, fr.Shifts, fr.DriftSamp, fr.Err)
		}
	}
}

func expectedQPSK(snr []float64) float64 {
	s := 0.0
	for _, v := range snr {
		s += 0.5 * math.Erfc(math.Sqrt(v)/math.Sqrt2)
	}
	return s / float64(len(snr))
}
