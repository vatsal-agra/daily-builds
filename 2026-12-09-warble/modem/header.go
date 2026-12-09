package modem

import (
	"encoding/binary"
	"errors"
	"hash/crc32"
)

// Header is the per-frame metadata, always sent BPSK rate-1/2.
type Header struct {
	Profile    byte
	FileID     uint32 // CRC-32 of the whole file: groups frames of one transfer
	Seq        uint16
	Count      uint16
	Total      uint32 // whole-file length
	Offset     uint32 // byte offset of this frame's payload
	Len        uint32 // payload bytes in this frame
	Name       string // ≤ 32 bytes
	PayloadCRC uint32
}

const (
	headerBytes = 65
	maxName     = 32
	version     = 1
)

var magic = [2]byte{'W', 'B'}

// Marshal serialises the header with a trailing CRC-32.
func (h Header) Marshal() []byte {
	b := make([]byte, headerBytes)
	b[0], b[1], b[2], b[3] = magic[0], magic[1], version, h.Profile
	binary.BigEndian.PutUint32(b[4:], h.FileID)
	binary.BigEndian.PutUint16(b[8:], h.Seq)
	binary.BigEndian.PutUint16(b[10:], h.Count)
	binary.BigEndian.PutUint32(b[12:], h.Total)
	binary.BigEndian.PutUint32(b[16:], h.Offset)
	binary.BigEndian.PutUint32(b[20:], h.Len)
	name := truncName(h.Name)
	b[24] = byte(len(name))
	copy(b[25:25+maxName], name)
	binary.BigEndian.PutUint32(b[57:], h.PayloadCRC)
	binary.BigEndian.PutUint32(b[61:], crc32.ChecksumIEEE(b[:61]))
	return b
}

// truncName limits a name to 32 bytes without splitting a UTF-8 sequence.
func truncName(s string) string {
	if len(s) <= maxName {
		return s
	}
	cut := maxName
	for cut > 0 && s[cut]&0xC0 == 0x80 {
		cut--
	}
	return s[:cut]
}

// UnmarshalHeader parses and validates a header.
func UnmarshalHeader(b []byte) (Header, error) {
	if len(b) < headerBytes {
		return Header{}, errors.New("header: short")
	}
	if crc32.ChecksumIEEE(b[:61]) != binary.BigEndian.Uint32(b[61:]) {
		return Header{}, errors.New("header: CRC mismatch")
	}
	if b[0] != magic[0] || b[1] != magic[1] {
		return Header{}, errors.New("header: bad magic")
	}
	if b[2] != version {
		return Header{}, errors.New("header: unsupported version")
	}
	h := Header{
		Profile:    b[3],
		FileID:     binary.BigEndian.Uint32(b[4:]),
		Seq:        binary.BigEndian.Uint16(b[8:]),
		Count:      binary.BigEndian.Uint16(b[10:]),
		Total:      binary.BigEndian.Uint32(b[12:]),
		Offset:     binary.BigEndian.Uint32(b[16:]),
		Len:        binary.BigEndian.Uint32(b[20:]),
		PayloadCRC: binary.BigEndian.Uint32(b[57:]),
	}
	nl := int(b[24])
	if nl > maxName {
		return Header{}, errors.New("header: bad name length")
	}
	h.Name = string(b[25 : 25+nl])
	if _, ok := ProfileByID(h.Profile); !ok {
		return Header{}, errors.New("header: unknown profile")
	}
	if h.Count == 0 || h.Seq >= h.Count || uint64(h.Offset)+uint64(h.Len) > uint64(h.Total) || h.Len > MaxFramePayload {
		return Header{}, errors.New("header: inconsistent fields")
	}
	return h, nil
}
