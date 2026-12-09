package dsp

import (
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
)

// Audio is mono floating-point audio in [-1, 1].
type Audio struct {
	Rate    int
	Samples []float64
}

// ReadWAV parses a RIFF/WAVE file. It accepts PCM 8/16/24/32-bit and IEEE
// float 32/64-bit, any channel count (channels are averaged to mono), and
// skips unknown chunks (LIST, fact, …). WAVE_FORMAT_EXTENSIBLE is supported.
func ReadWAV(path string) (*Audio, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	return DecodeWAV(data)
}

// DecodeWAV is ReadWAV over an in-memory byte slice.
func DecodeWAV(data []byte) (*Audio, error) {
	if len(data) < 12 || string(data[0:4]) != "RIFF" || string(data[8:12]) != "WAVE" {
		return nil, errors.New("wav: not a RIFF/WAVE file")
	}
	var (
		haveFmt          bool
		format, channels uint16
		rate             uint32
		bitsPer          uint16
		pcm              []byte
		havePCM          bool
	)
	p := 12
	for p+8 <= len(data) {
		id := string(data[p : p+4])
		size := int(binary.LittleEndian.Uint32(data[p+4 : p+8]))
		body := p + 8
		end := body + size
		if size < 0 || end > len(data) {
			if id == "data" { // truncated recordings: take what exists
				end = len(data)
			} else {
				return nil, fmt.Errorf("wav: chunk %q overruns file", id)
			}
		}
		switch id {
		case "fmt ":
			if end-body < 16 {
				return nil, errors.New("wav: fmt chunk too short")
			}
			f := data[body:end]
			format = binary.LittleEndian.Uint16(f[0:2])
			channels = binary.LittleEndian.Uint16(f[2:4])
			rate = binary.LittleEndian.Uint32(f[4:8])
			bitsPer = binary.LittleEndian.Uint16(f[14:16])
			if format == 0xFFFE && len(f) >= 26 {
				format = binary.LittleEndian.Uint16(f[24:26])
			}
			haveFmt = true
		case "data":
			pcm = data[body:end]
			havePCM = true
		}
		p = end
		if size%2 == 1 {
			p++
		}
	}
	if !haveFmt {
		return nil, errors.New("wav: missing fmt chunk")
	}
	if !havePCM {
		return nil, errors.New("wav: missing data chunk")
	}
	if channels == 0 || rate == 0 {
		return nil, errors.New("wav: invalid channel count or sample rate")
	}
	bps := int(bitsPer) / 8
	var conv func([]byte) float64
	switch {
	case format == 1 && bitsPer == 8:
		conv = func(b []byte) float64 { return (float64(b[0]) - 128) / 128 }
	case format == 1 && bitsPer == 16:
		conv = func(b []byte) float64 { return float64(int16(binary.LittleEndian.Uint16(b))) / 32768 }
	case format == 1 && bitsPer == 24:
		conv = func(b []byte) float64 {
			v := int32(uint32(b[0])<<8|uint32(b[1])<<16|uint32(b[2])<<24) >> 8
			return float64(v) / 8388608
		}
	case format == 1 && bitsPer == 32:
		conv = func(b []byte) float64 { return float64(int32(binary.LittleEndian.Uint32(b))) / 2147483648 }
	case format == 3 && bitsPer == 32:
		conv = func(b []byte) float64 { return float64(math.Float32frombits(binary.LittleEndian.Uint32(b))) }
	case format == 3 && bitsPer == 64:
		conv = func(b []byte) float64 { return math.Float64frombits(binary.LittleEndian.Uint64(b)) }
	default:
		return nil, fmt.Errorf("wav: unsupported encoding (format %d, %d bits)", format, bitsPer)
	}
	frame := bps * int(channels)
	n := len(pcm) / frame
	out := make([]float64, n)
	for i := 0; i < n; i++ {
		s := 0.0
		for c := 0; c < int(channels); c++ {
			off := i*frame + c*bps
			v := conv(pcm[off : off+bps])
			if math.IsNaN(v) || math.IsInf(v, 0) {
				v = 0
			}
			s += v
		}
		out[i] = s / float64(channels)
	}
	return &Audio{Rate: int(rate), Samples: out}, nil
}

// EncodeWAV writes mono 16-bit PCM. Samples are clipped to [-1, 1].
func EncodeWAV(w io.Writer, a *Audio) error {
	n := len(a.Samples)
	hdr := make([]byte, 44)
	copy(hdr[0:], "RIFF")
	binary.LittleEndian.PutUint32(hdr[4:], uint32(36+2*n))
	copy(hdr[8:], "WAVEfmt ")
	binary.LittleEndian.PutUint32(hdr[16:], 16)
	binary.LittleEndian.PutUint16(hdr[20:], 1)
	binary.LittleEndian.PutUint16(hdr[22:], 1)
	binary.LittleEndian.PutUint32(hdr[24:], uint32(a.Rate))
	binary.LittleEndian.PutUint32(hdr[28:], uint32(a.Rate*2))
	binary.LittleEndian.PutUint16(hdr[32:], 2)
	binary.LittleEndian.PutUint16(hdr[34:], 16)
	copy(hdr[36:], "data")
	binary.LittleEndian.PutUint32(hdr[40:], uint32(2*n))
	body := make([]byte, 2*n)
	for i, s := range a.Samples {
		if s > 1 {
			s = 1
		} else if s < -1 {
			s = -1
		}
		binary.LittleEndian.PutUint16(body[2*i:], uint16(int16(math.Round(s*32767))))
	}
	if _, err := w.Write(hdr); err != nil {
		return err
	}
	_, err := w.Write(body)
	return err
}

// WriteWAV writes a mono 16-bit PCM file.
func WriteWAV(path string, a *Audio) error {
	f, err := os.Create(path)
	if err != nil {
		return err
	}
	if err := EncodeWAV(f, a); err != nil {
		f.Close()
		return err
	}
	return f.Close()
}
