// Package modem turns files into Warble audio and back: framing, the
// protected header, the payload FEC chain, multi-frame transfer and the
// receive pipeline built on package ofdm.
package modem

import (
	"fmt"
	"strings"

	"warble/fec"
	"warble/ofdm"
)

// Profile is a modulation + code-rate pair.
type Profile struct {
	ID   byte
	Name string
	Mod  ofdm.Modulation
	Rate fec.Rate
	// MinSNR is the lowest in-band SNR (dB, 1 dB grid) from which upward a
	// sweep decoded every one of 20 random 1 KiB frames through the "room"
	// multipath preset with a 100 ppm clock error (TestCalibrate /
	// `warble sweep`, see REVIEW.md). It drives `--profile auto`.
	MinSNR float64
}

// Profiles, slowest/most robust first. Measurement showed QPSK r3/4 needs
// more SNR than 16-QAM r1/2 on multipath while carrying less, so the
// "standard" rung is QPSK r2/3 (see REVIEW.md, finding 12).
var Profiles = []Profile{
	{0, "ultra", ofdm.BPSK, fec.Rate12, 3},
	{1, "robust", ofdm.QPSK, fec.Rate12, 6},
	{2, "standard", ofdm.QPSK, fec.Rate23, 9},
	{3, "fast", ofdm.QAM16, fec.Rate12, 11},
	{4, "turbo", ofdm.QAM16, fec.Rate34, 17},
}

// ProfileByName finds a profile by name (case-insensitive).
func ProfileByName(s string) (Profile, error) {
	for _, p := range Profiles {
		if strings.EqualFold(p.Name, s) {
			return p, nil
		}
	}
	names := make([]string, len(Profiles))
	for i, p := range Profiles {
		names[i] = p.Name
	}
	return Profile{}, fmt.Errorf("unknown profile %q (choose: %s, auto)", s, strings.Join(names, ", "))
}

// ProfileByID finds a profile by its header ID.
func ProfileByID(id byte) (Profile, bool) {
	if int(id) < len(Profiles) {
		return Profiles[id], true
	}
	return Profile{}, false
}

// BitsPerSymbol is the number of information bits one OFDM symbol carries.
func (p Profile) BitsPerSymbol(m *ofdm.Modem) float64 {
	return float64(len(m.Data)*p.Mod.BPS) * float64(p.Rate.Num) / float64(p.Rate.Den)
}

// Bitrate is the net information rate in bits/s (excluding frame overhead).
func (p Profile) Bitrate(m *ofdm.Modem) float64 {
	return p.BitsPerSymbol(m) * float64(m.P.Rate) / float64(m.SymLen())
}

// Recommend returns the fastest profile whose MinSNR + margin ≤ snr; the
// most robust profile if none qualifies (ok=false).
func Recommend(snrDB, marginDB float64) (Profile, bool) {
	best, ok := Profiles[0], false
	for _, p := range Profiles {
		if p.MinSNR+marginDB <= snrDB {
			best, ok = p, true
		}
	}
	return best, ok
}
