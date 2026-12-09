package modem

import (
	"bytes"
	"math/rand"
	"testing"

	"warble/ofdm"
)

func TestQuickClean(t *testing.T) {
	m := ofdm.New(ofdm.Default)
	data := make([]byte, 3000)
	rand.New(rand.NewSource(1)).Read(data)
	for _, p := range Profiles {
		s, err := Encode(m, "x.bin", data, DefaultTx(p))
		if err != nil {
			t.Fatal(err)
		}
		res, err := Decode(m, s, 48000)
		if err != nil {
			t.Fatal(err)
		}
		if len(res.Transfers) != 1 || !bytes.Equal(res.Transfers[0].Data, data) {
			t.Fatalf("%s: frames=%d %+v", p.Name, len(res.Frames), res.Frames)
		}
		fr := res.Frames[0]
		t.Logf("%s ok: snr=%.1f evm=%.1f ber=%.4g pos=%d", p.Name, fr.SNRdB, fr.EVMSNRdB, fr.PreFECBER, fr.Pos)
	}
}
