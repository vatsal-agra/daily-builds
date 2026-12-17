// Package ngram scores candidate plaintexts with English letter statistics.
package ngram

import (
	"bytes"
	"compress/gzip"
	_ "embed"
	"encoding/binary"
	"math"
)

//go:embed english.bin.gz
var englishGz []byte

// Model holds log-probabilities (natural log) for uni-, bi- and trigrams.
type Model struct {
	Uni [26]float64
	Bi  [676]float64
	Tri [17576]float64
}

// English is the model built from the embedded corpus tables.
var English = mustLoad()

func mustLoad() *Model {
	r, err := gzip.NewReader(bytes.NewReader(englishGz))
	if err != nil {
		panic(err)
	}
	var uni [26]uint32
	var bi [676]uint32
	var tri [17576]uint32
	for _, dst := range []any{&uni, &bi, &tri} {
		if err := binary.Read(r, binary.LittleEndian, dst); err != nil {
			panic(err)
		}
	}
	m := &Model{}
	fill := func(counts []uint32, out []float64) {
		var tot float64
		for _, c := range counts {
			tot += float64(c)
		}
		// Unseen n-grams get a floor of 0.01 counts (log-prob ≈ very negative but finite).
		for i, c := range counts {
			v := float64(c)
			if v == 0 {
				v = 0.01
			}
			out[i] = math.Log(v / tot)
		}
	}
	fill(uni[:], m.Uni[:])
	fill(bi[:], m.Bi[:])
	fill(tri[:], m.Tri[:])
	return m
}

// TrigramScore returns the mean trigram log-probability per trigram of a
// letter sequence (values 0..25). Higher is more English-like. Sequences
// shorter than 3 score with bigrams/unigrams.
func (m *Model) TrigramScore(s []byte) float64 {
	if len(s) < 3 {
		return m.BigramScore(s)
	}
	var sum float64
	for i := 2; i < len(s); i++ {
		sum += m.Tri[(int(s[i-2])*26+int(s[i-1]))*26+int(s[i])]
	}
	return sum / float64(len(s)-2)
}

// BigramScore returns the mean bigram log-probability.
func (m *Model) BigramScore(s []byte) float64 {
	if len(s) < 2 {
		if len(s) == 1 {
			return m.Uni[s[0]]
		}
		return math.Inf(-1)
	}
	var sum float64
	for i := 1; i < len(s); i++ {
		sum += m.Bi[int(s[i-1])*26+int(s[i])]
	}
	return sum / float64(len(s)-1)
}

// IoC is the index of coincidence: the probability two letters drawn without
// replacement are equal. English ≈ 0.066, uniform random ≈ 0.0385.
func IoC(s []byte) float64 {
	if len(s) < 2 {
		return 0
	}
	var f [26]int
	for _, c := range s {
		f[c]++
	}
	var num int
	for _, x := range f {
		num += x * (x - 1)
	}
	return float64(num) / float64(len(s)*(len(s)-1))
}

// ToIdx converts A-Z text to 0..25 values (other characters dropped).
func ToIdx(s string) []byte {
	out := make([]byte, 0, len(s))
	for i := 0; i < len(s); i++ {
		c := s[i]
		if c >= 'a' && c <= 'z' {
			c -= 32
		}
		if c >= 'A' && c <= 'Z' {
			out = append(out, c-'A')
		}
	}
	return out
}

// FromIdx converts 0..25 values back to A-Z text.
func FromIdx(s []byte) string {
	b := make([]byte, len(s))
	for i, c := range s {
		b[i] = 'A' + c
	}
	return string(b)
}
