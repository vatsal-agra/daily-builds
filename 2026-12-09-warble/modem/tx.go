package modem

import (
	"errors"
	"fmt"
	"hash/crc32"
	"math"

	"warble/fec"
	"warble/ofdm"
)

const (
	// MaxFramePayload bounds a single frame (also validated on receive).
	MaxFramePayload = 65535
	// DefaultFramePayload keeps frames ~8 s long at the robust profile.
	DefaultFramePayload = 4096
	headerSalt          = 0x4844
	headerSeed          = 0x5D
	fadeLen             = 32
)

// TxOptions configures transmission.
type TxOptions struct {
	Profile      Profile
	FramePayload int     // bytes per frame (default 4096)
	LeadIn       float64 // seconds of silence before the first frame
	Gap          float64 // seconds between frames
	TailOut      float64 // seconds after the last frame
}

// DefaultTx returns sensible options for profile p.
func DefaultTx(p Profile) TxOptions {
	return TxOptions{Profile: p, FramePayload: DefaultFramePayload, LeadIn: 0.25, Gap: 0.15, TailOut: 0.25}
}

// HeaderSymbols is the number of OFDM symbols the BPSK header occupies.
func HeaderSymbols(m *ofdm.Modem) int {
	coded := fec.PuncturedLen(headerBytes*8, fec.Rate12)
	return ceilDiv(coded, len(m.Data))
}

// PayloadSymbols is the number of OFDM symbols for n payload bytes.
func PayloadSymbols(m *ofdm.Modem, p Profile, n int) int {
	coded := fec.PuncturedLen(n*8, p.Rate)
	return ceilDiv(coded, len(m.Data)*p.Mod.BPS)
}

// FrameSamples is the total length of a frame carrying n payload bytes.
func FrameSamples(m *ofdm.Modem, p Profile, n int) int {
	return (3+HeaderSymbols(m)+PayloadSymbols(m, p, n))*m.SymLen() + 2*fadeLen
}

func ceilDiv(a, b int) int { return (a + b - 1) / b }

// codeBlock runs scramble → encode → puncture → pad → interleave.
func codeBlock(data []byte, rate fec.Rate, seed byte, salt uint64, bitsPerSym int) []byte {
	bits := fec.Scramble(fec.BytesToBits(data), seed)
	coded := fec.Puncture(fec.Encode(bits), rate)
	total := ceilDiv(len(coded), bitsPerSym) * bitsPerSym
	padded := make([]byte, total)
	copy(padded, coded)
	// pad with alternating bits rather than zeros (no all-zero carriers)
	for i := len(coded); i < total; i++ {
		padded[i] = byte(i & 1)
	}
	return fec.Interleave(padded, salt)
}

func payloadSeed(seq uint16) byte   { return byte(0x11 + seq*37) }
func payloadSalt(seq uint16) uint64 { return 0x5041 + uint64(seq)*0x10001 }

// modulate turns coded bits into consecutive data symbols starting at
// symbol index s0.
func modulate(m *ofdm.Modem, bits []byte, mod ofdm.Modulation, s0 int, out []float64) []float64 {
	per := len(m.Data) * mod.BPS
	pts := make([]complex128, len(m.Data))
	for s := 0; s*per < len(bits); s++ {
		chunk := bits[s*per : (s+1)*per]
		for i := range pts {
			pts[i] = mod.Map(chunk[i*mod.BPS : (i+1)*mod.BPS])
		}
		out = append(out, m.DataSymbol(pts, s0+s)...)
	}
	return out
}

// EncodeFrame produces the samples of one frame.
func EncodeFrame(m *ofdm.Modem, h Header, payload []byte) ([]float64, error) {
	p, ok := ProfileByID(h.Profile)
	if !ok {
		return nil, errors.New("unknown profile")
	}
	if len(payload) > MaxFramePayload {
		return nil, fmt.Errorf("frame payload %d exceeds %d", len(payload), MaxFramePayload)
	}
	h.Len = uint32(len(payload))
	h.PayloadCRC = crc32.ChecksumIEEE(payload)
	out := make([]float64, 0, FrameSamples(m, p, len(payload)))
	out = append(out, m.Symbol(m.PreambleF)...)
	train := m.Symbol(m.TrainF)
	out = append(out, train...)
	out = append(out, train...)
	hb := codeBlock(h.Marshal(), fec.Rate12, headerSeed, headerSalt, len(m.Data))
	out = modulate(m, hb, ofdm.BPSK, 0, out)
	pb := codeBlock(payload, p.Rate, payloadSeed(h.Seq), payloadSalt(h.Seq), len(m.Data)*p.Mod.BPS)
	out = modulate(m, pb, p.Mod, HeaderSymbols(m), out)
	// Raised-cosine fades so playback doesn't click. They are applied to
	// cyclic extensions added before the first CP and after the last body,
	// so no sample the receiver demodulates is attenuated.
	n := m.P.N
	first := out[:m.SymLen()] // preamble: CP + body
	pre := append([]float64(nil), first[m.P.CP+n-m.P.CP-fadeLen:m.P.CP+n-m.P.CP]...)
	last := out[len(out)-n:] // body of the final symbol
	post := append([]float64(nil), last[:fadeLen]...)
	for i := 0; i < fadeLen; i++ {
		w := 0.5 - 0.5*math.Cos(math.Pi*float64(i)/fadeLen)
		pre[i] *= w
		post[fadeLen-1-i] *= w
	}
	out = append(pre, out...)
	out = append(out, post...)
	return out, nil
}

// Encode turns a whole file into audio samples (possibly many frames).
func Encode(m *ofdm.Modem, name string, data []byte, o TxOptions) ([]float64, error) {
	if o.FramePayload <= 0 {
		o.FramePayload = DefaultFramePayload
	}
	if o.FramePayload > MaxFramePayload {
		return nil, fmt.Errorf("frame size %d exceeds maximum %d", o.FramePayload, MaxFramePayload)
	}
	if uint64(len(data)) > math.MaxUint32 {
		return nil, errors.New("file too large")
	}
	count := ceilDiv(len(data), o.FramePayload)
	if count == 0 {
		count = 1 // empty files are still one (empty) frame
	}
	if count > math.MaxUint16 {
		return nil, fmt.Errorf("file needs %d frames (max %d): increase --frame-size", count, math.MaxUint16)
	}
	rate := float64(m.P.Rate)
	out := make([]float64, int(o.LeadIn*rate))
	fid := crc32.ChecksumIEEE(data) ^ uint32(len(data))*0x9E3779B1
	for s := 0; s < count; s++ {
		lo := s * o.FramePayload
		hi := lo + o.FramePayload
		if hi > len(data) {
			hi = len(data)
		}
		h := Header{Profile: o.Profile.ID, FileID: fid, Seq: uint16(s), Count: uint16(count),
			Total: uint32(len(data)), Offset: uint32(lo), Name: name}
		f, err := EncodeFrame(m, h, data[lo:hi])
		if err != nil {
			return nil, err
		}
		out = append(out, f...)
		if s+1 < count {
			out = append(out, make([]float64, int(o.Gap*rate))...)
		}
	}
	return append(out, make([]float64, int(o.TailOut*rate))...), nil
}
