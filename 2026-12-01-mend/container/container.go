// Package container defines the on-disk shard format and the encode / scan / repair / decode
// workflow built on package shard.
//
// Each shard is a file "<base>.NNN.mend": a 64-byte header (magic, version, mode, k, m, index,
// shard size, file size, SHA-256 of the original file, payload CRC32, header CRC32) + payload.
package container

import (
	"bytes"
	"crypto/sha256"
	"encoding/binary"
	"errors"
	"fmt"
	"hash/crc32"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"

	"mend/shard"
)

const (
	HeaderSize = 64
	Version    = 1

	ModeCauchy = 0 // matrix erasure coding; CRC32 locates damaged shards
	ModeColumn = 1 // Reed-Solomon across shards per byte column; also corrects unlocated errors
)

var magic = [4]byte{'M', 'E', 'N', 'D'}

// Header is the decoded shard header.
type Header struct {
	Mode       byte
	K, M       int
	Index      int
	ShardSize  int
	FileSize   int64
	SHA256     [32]byte
	PayloadCRC uint32
}

func (h Header) marshal() []byte {
	b := make([]byte, HeaderSize)
	copy(b, magic[:])
	b[4] = Version
	b[5] = h.Mode
	binary.BigEndian.PutUint16(b[6:], uint16(h.K))
	binary.BigEndian.PutUint16(b[8:], uint16(h.M))
	binary.BigEndian.PutUint16(b[10:], uint16(h.Index))
	binary.BigEndian.PutUint32(b[12:], uint32(h.ShardSize))
	binary.BigEndian.PutUint64(b[16:], uint64(h.FileSize))
	copy(b[24:56], h.SHA256[:])
	binary.BigEndian.PutUint32(b[56:], h.PayloadCRC)
	binary.BigEndian.PutUint32(b[60:], crc32.ChecksumIEEE(b[:60]))
	return b
}

func parseHeader(b []byte) (Header, error) {
	var h Header
	if len(b) < HeaderSize {
		return h, errors.New("truncated header")
	}
	if !bytes.Equal(b[:4], magic[:]) {
		return h, errors.New("bad magic")
	}
	if crc32.ChecksumIEEE(b[:60]) != binary.BigEndian.Uint32(b[60:]) {
		return h, errors.New("header checksum mismatch")
	}
	if b[4] != Version {
		return h, fmt.Errorf("unsupported version %d", b[4])
	}
	h.Mode = b[5]
	h.K = int(binary.BigEndian.Uint16(b[6:]))
	h.M = int(binary.BigEndian.Uint16(b[8:]))
	h.Index = int(binary.BigEndian.Uint16(b[10:]))
	h.ShardSize = int(binary.BigEndian.Uint32(b[12:]))
	h.FileSize = int64(binary.BigEndian.Uint64(b[16:]))
	copy(h.SHA256[:], b[24:56])
	h.PayloadCRC = binary.BigEndian.Uint32(b[56:])
	if h.K < 1 || h.M < 1 || h.K+h.M > 256 || h.Index >= h.K+h.M || h.ShardSize < 1 || h.FileSize < 0 ||
		h.FileSize > int64(h.K)*int64(h.ShardSize) {
		return h, errors.New("implausible header fields")
	}
	return h, nil
}

// ShardPath returns the file name for shard index i of base.
func ShardPath(base string, i int) string { return fmt.Sprintf("%s.%03d.mend", base, i) }

func writeAtomic(path string, parts ...[]byte) error {
	tmp := path + ".tmp"
	f, err := os.Create(tmp)
	if err != nil {
		return err
	}
	for _, p := range parts {
		if _, err := f.Write(p); err != nil {
			f.Close()
			os.Remove(tmp)
			return err
		}
	}
	if err := f.Close(); err != nil {
		os.Remove(tmp)
		return err
	}
	return os.Rename(tmp, path)
}

// Encode splits the file at src into k data + m parity shards written next to outBase
// (shard names are outBase + ".NNN.mend"). It returns the shard paths.
//
// If shards for outBase already exist it refuses unless force is set; with force the old set
// (including stale shards of a larger previous set) is removed first.
func Encode(src, outBase string, k, m int, mode byte, force bool) ([]string, error) {
	existing := existingShardFiles(outBase)
	if len(existing) > 0 && !force {
		return nil, fmt.Errorf("%d shard file(s) already exist for %q (use -f to replace them)", len(existing), outBase)
	}
	data, err := os.ReadFile(src)
	if err != nil {
		return nil, err
	}
	hdr, payloads, err := split(data, k, m, mode)
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(filepath.Dir(outBase), 0o755); err != nil {
		return nil, err
	}
	for _, f := range existing {
		if err := os.Remove(f); err != nil {
			return nil, err
		}
	}
	var paths []string
	for i, p := range payloads {
		h := hdr
		h.Index = i
		h.PayloadCRC = crc32.ChecksumIEEE(p)
		path := ShardPath(outBase, i)
		if err := writeAtomic(path, h.marshal(), p); err != nil {
			return nil, err
		}
		paths = append(paths, path)
	}
	return paths, nil
}

func existingShardFiles(base string) []string {
	files, _ := filepath.Glob(escapeGlob(base) + ".*.mend")
	var r []string
	for _, f := range files {
		if m := nameRe.FindStringSubmatch(f); m != nil && f == base+m[0] {
			r = append(r, f)
		}
	}
	return r
}

func split(data []byte, k, m int, mode byte) (Header, [][]byte, error) {
	if k < 1 || m < 1 || k+m > 256 || (mode == ModeColumn && k+m > 255) {
		return Header{}, nil, fmt.Errorf("invalid parameters k=%d m=%d (need k>=1, m>=1, k+m<=256; column mode k+m<=255)", k, m)
	}
	if mode != ModeCauchy && mode != ModeColumn {
		return Header{}, nil, fmt.Errorf("unknown mode %d", mode)
	}
	size := (len(data) + k - 1) / k
	if size < 1 {
		size = 1
	}
	if int64(size) > 1<<31 {
		return Header{}, nil, errors.New("file too large for this k")
	}
	shards := make([][]byte, k)
	for i := range shards {
		shards[i] = make([]byte, size)
		lo := i * size
		if lo < len(data) {
			copy(shards[i], data[lo:])
		}
	}
	parity, err := encodeParity(mode, shards, k, m)
	if err != nil {
		return Header{}, nil, err
	}
	h := Header{Mode: mode, K: k, M: m, ShardSize: size, FileSize: int64(len(data)), SHA256: sha256.Sum256(data)}
	return h, append(shards, parity...), nil
}

// Status of one shard slot.
type Status int

const (
	OK Status = iota
	Missing
	Corrupt // unreadable header, payload CRC failure, truncated, or wrong index
	Foreign // valid shard of a different file/parameter set
)

func (s Status) String() string { return [...]string{"ok", "missing", "corrupt", "foreign"}[s] }

// ShardInfo describes one slot of the set.
type ShardInfo struct {
	Index  int
	Path   string
	Status Status
	Detail string
	Data   []byte // payload when Status==OK, or when ModeColumn and payload is present but CRC-bad
	raw    []byte
}

// Report is the result of scanning a shard set.
type Report struct {
	Base   string
	Header Header // consensus header (Index/PayloadCRC meaningless)
	Shards []ShardInfo
	Strays []string // files that look like shards but have an out-of-range index
}

// Good counts OK shards.
func (r *Report) Good() int {
	n := 0
	for _, s := range r.Shards {
		if s.Status == OK {
			n++
		}
	}
	return n
}

// Recoverable reports whether enough shards survive.
func (r *Report) Recoverable() bool { return r.Good() >= r.Header.K }

// Healthy reports whether every slot is OK.
func (r *Report) Healthy() bool { return r.Good() == len(r.Shards) }

var nameRe = regexp.MustCompile(`\.(\d{3,})\.mend$`)

type cand struct {
	idx  int
	path string
	hdr  Header
	err  error
	raw  []byte
}

// Scan inspects every "<base>.NNN.mend" file and classifies all k+m slots.
func Scan(base string) (*Report, error) {
	files, err := filepath.Glob(escapeGlob(base) + ".*.mend")
	if err != nil {
		return nil, err
	}
	var cands []cand
	var strays []string
	for _, f := range files {
		m := nameRe.FindStringSubmatch(f)
		if m == nil || f != base+m[0] {
			continue
		}
		idx, _ := strconv.Atoi(m[1])
		raw, rerr := os.ReadFile(f)
		c := cand{idx: idx, path: f, raw: raw}
		if rerr != nil {
			c.err = rerr
		} else {
			c.hdr, c.err = parseHeader(raw)
		}
		cands = append(cands, c)
	}
	sort.Slice(cands, func(i, j int) bool { return cands[i].idx < cands[j].idx })
	// Consensus among valid headers (ignoring Index/PayloadCRC).
	type key struct {
		mode     byte
		k, m, ss int
		fs       int64
		sum      [32]byte
	}
	votes := map[key]int{}
	var order []key
	for _, c := range cands {
		if c.err != nil {
			continue
		}
		kk := key{c.hdr.Mode, c.hdr.K, c.hdr.M, c.hdr.ShardSize, c.hdr.FileSize, c.hdr.SHA256}
		if votes[kk] == 0 {
			order = append(order, kk)
		}
		votes[kk]++
	}
	if len(order) == 0 {
		if len(cands) == 0 {
			return nil, fmt.Errorf("no shard files found for %q", base)
		}
		return nil, fmt.Errorf("found %d shard file(s) for %q but none has a readable header", len(cands), base)
	}
	best := order[0]
	for _, kk := range order {
		if votes[kk] > votes[best] {
			best = kk
		}
	}
	for _, kk := range order {
		if kk != best && votes[kk] == votes[best] {
			return nil, fmt.Errorf("ambiguous: %q holds two different shard sets (k=%d m=%d, %d shards; k=%d m=%d, %d shards); move one set elsewhere",
				base, best.k, best.m, votes[best], kk.k, kk.m, votes[kk])
		}
	}
	rep := &Report{Base: base, Header: Header{Mode: best.mode, K: best.k, M: best.m, ShardSize: best.ss, FileSize: best.fs, SHA256: best.sum}}
	n := best.k + best.m
	rep.Shards = make([]ShardInfo, n)
	for i := range rep.Shards {
		rep.Shards[i] = ShardInfo{Index: i, Path: ShardPath(base, i), Status: Missing, Detail: "file not found"}
	}
	for _, c := range cands {
		if c.idx >= n {
			strays = append(strays, c.path)
			continue
		}
		si := &rep.Shards[c.idx]
		si.Path = c.path
		switch {
		case c.err != nil:
			si.Status, si.Detail = Corrupt, "header: "+c.err.Error()
		case key{c.hdr.Mode, c.hdr.K, c.hdr.M, c.hdr.ShardSize, c.hdr.FileSize, c.hdr.SHA256} != best:
			si.Status, si.Detail = Foreign, "belongs to a different file or parameters"
		case c.hdr.Index != c.idx:
			si.Status, si.Detail = Corrupt, fmt.Sprintf("header says index %d but file name says %d", c.hdr.Index, c.idx)
		case len(c.raw) != HeaderSize+best.ss:
			si.Status, si.Detail = Corrupt, fmt.Sprintf("payload is %d bytes, want %d", len(c.raw)-HeaderSize, best.ss)
			si.raw = c.raw
		case crc32.ChecksumIEEE(c.raw[HeaderSize:]) != c.hdr.PayloadCRC:
			si.Status, si.Detail = Corrupt, "payload checksum mismatch"
			si.raw = c.raw
		default:
			si.Status, si.Detail = OK, ""
			si.Data = c.raw[HeaderSize:]
		}
	}
	rep.Strays = strays
	return rep, nil
}

func escapeGlob(s string) string {
	var b bytes.Buffer
	for _, r := range s {
		switch r {
		case '*', '?', '[', '\\':
			b.WriteByte('\\')
		}
		b.WriteRune(r)
	}
	return b.String()
}

// rebuild returns the full set of k+m payloads using every trustworthy shard.
func rebuild(rep *Report) (all [][]byte, silent []int, err error) {
	k, m := rep.Header.K, rep.Header.M
	if rep.Header.Mode == ModeColumn {
		return columnDecode(rep)
	}
	shards := make([][]byte, k+m)
	for i, s := range rep.Shards {
		if s.Status == OK {
			shards[i] = append([]byte(nil), s.Data...)
		}
	}
	c, err := shard.New(k, m)
	if err != nil {
		return nil, nil, err
	}
	if err := c.Reconstruct(shards); err != nil {
		return nil, nil, fmt.Errorf("unrecoverable: only %d of %d needed shards are intact: %w", rep.Good(), k, err)
	}
	return shards, nil, nil
}

func join(rep *Report, shards [][]byte) ([]byte, error) {
	var out []byte
	for i := 0; i < rep.Header.K; i++ {
		out = append(out, shards[i]...)
	}
	if int64(len(out)) < rep.Header.FileSize {
		return nil, errors.New("internal: joined data shorter than file size")
	}
	out = out[:rep.Header.FileSize]
	if sha256.Sum256(out) != rep.Header.SHA256 {
		return nil, errors.New("SHA-256 of reconstructed data does not match the original; refusing to output it")
	}
	return out, nil
}

// Decode rebuilds the original file into outPath (only if its SHA-256 verifies).
func Decode(base, outPath string) (*Report, error) {
	rep, err := Scan(base)
	if err != nil {
		return nil, err
	}
	shards, _, err := rebuild(rep)
	if err != nil {
		return rep, err
	}
	data, err := join(rep, shards)
	if err != nil {
		return rep, err
	}
	return rep, writeAtomic(outPath, data)
}

// RepairResult lists what Repair rewrote.
type RepairResult struct {
	Report  *Report
	Rewrote []int
	Foreign []int // rewritten slots that held a shard of a different file
	Silent  []int // shards whose checksum passed but whose content the algebra proved wrong (column mode)
	Strays  []string
}

// Repair rewrites every missing/corrupt/foreign shard from the surviving ones.
func Repair(base string) (*RepairResult, error) {
	rep, err := Scan(base)
	if err != nil {
		return nil, err
	}
	res := &RepairResult{Report: rep, Strays: rep.Strays}
	if rep.Healthy() && rep.Header.Mode == ModeCauchy {
		if msg := Audit(rep); msg != "" {
			return res, fmt.Errorf("set looks intact but is inconsistent: %s (cauchy mode cannot tell which shard is wrong; use -mode column)", msg)
		}
		return res, nil
	}
	shards, silent, err := rebuild(rep)
	if err != nil {
		return res, err
	}
	if _, err := join(rep, shards); err != nil { // verify before touching disk
		return res, err
	}
	res.Silent = silent
	rewrite := map[int]bool{}
	for i, s := range rep.Shards {
		if s.Status != OK {
			rewrite[i] = true
		}
		if s.Status == Foreign {
			res.Foreign = append(res.Foreign, i)
		}
	}
	for _, i := range silent {
		rewrite[i] = true
	}
	for i := range rep.Shards {
		if !rewrite[i] {
			continue
		}
		h := rep.Header
		h.Index = i
		h.PayloadCRC = crc32Of(shards[i])
		if err := writeAtomic(ShardPath(base, i), h.marshal(), shards[i]); err != nil {
			return res, err
		}
		res.Rewrote = append(res.Rewrote, i)
	}
	return res, nil
}

func crc32Of(b []byte) uint32 { return crc32.ChecksumIEEE(b) }

// Audit performs the deep check that CRCs alone cannot. It returns a description of the problem,
// or "" when the set is sound.
//
// Cauchy mode (every shard present): re-derive parity from data and compare, then check SHA-256.
// Column mode (any recoverable set): run the RS decoder over every byte column and report
// shards that pass their checksum yet are algebraically wrong.
func Audit(rep *Report) string {
	k, m := rep.Header.K, rep.Header.M
	if rep.Header.Mode == ModeColumn {
		if !rep.Recoverable() {
			return ""
		}
		_, silent, err := columnDecode(rep)
		if err != nil {
			return err.Error()
		}
		if len(silent) > 0 {
			return fmt.Sprintf("shard(s) %v pass their checksum but are algebraically wrong (silent corruption); `repair` fixes them", silent)
		}
		return ""
	}
	if !rep.Healthy() {
		return ""
	}
	shards := make([][]byte, len(rep.Shards))
	for i, s := range rep.Shards {
		shards[i] = s.Data
	}
	c, err := shard.New(k, m)
	if err != nil {
		return err.Error()
	}
	ok, err := c.Verify(shards)
	if err != nil {
		return err.Error()
	}
	if !ok {
		return "the parity shards do not match the data shards"
	}
	if _, err := join(rep, shards); err != nil {
		return err.Error()
	}
	return ""
}

// SilentCorrupt damages n random payload bytes of shard idx and then re-stamps the payload CRC,
// emulating bit rot that a checksum cannot detect. It exists for tests and demos.
func SilentCorrupt(base string, idx, n int, r interface{ Intn(int) int }) error {
	p := ShardPath(base, idx)
	b, err := os.ReadFile(p)
	if err != nil {
		return err
	}
	h, err := parseHeader(b)
	if err != nil {
		return fmt.Errorf("%s: %w", p, err)
	}
	if len(b) != HeaderSize+h.ShardSize {
		return fmt.Errorf("%s: payload has wrong length", p)
	}
	seen := map[int]bool{}
	for len(seen) < n && len(seen) < h.ShardSize {
		o := r.Intn(h.ShardSize)
		if seen[o] {
			continue
		}
		seen[o] = true
		b[HeaderSize+o] ^= byte(1 + r.Intn(255))
	}
	h.PayloadCRC = crc32Of(b[HeaderSize:])
	copy(b, h.marshal())
	return os.WriteFile(p, b, 0o644)
}
