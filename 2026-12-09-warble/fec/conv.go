// Package fec implements Warble's forward-error-correction chain: a K=7
// rate-1/2 convolutional code (generators 171/133 octal, as in 802.11a/g and
// DVB), puncturing to higher rates, a soft-decision Viterbi decoder, a
// whole-codeword pseudo-random interleaver and an additive scrambler.
//
// LLR convention everywhere: L = log P(bit=0)/P(bit=1); positive favours 0.
package fec

import (
	"errors"
	"fmt"
	"math/bits"
)

const (
	K      = 7
	States = 1 << (K - 1)
	G1     = 0o171
	G2     = 0o133
	Tail   = K - 1
)

// Rate is a puncturing pattern applied to the mother rate-1/2 stream
// (a0 b0 a1 b1 …). Pattern entries are 1 = transmit, 0 = puncture.
type Rate struct {
	Name    string
	Num     int // information bits per period
	Den     int // coded bits per period
	Pattern []byte
}

var (
	Rate12 = Rate{"1/2", 1, 2, []byte{1, 1}}
	Rate23 = Rate{"2/3", 2, 3, []byte{1, 1, 1, 0}}
	Rate34 = Rate{"3/4", 3, 4, []byte{1, 1, 1, 0, 0, 1}}
)

// RateByName returns the puncturing pattern for "1/2", "2/3" or "3/4".
func RateByName(s string) (Rate, error) {
	for _, r := range []Rate{Rate12, Rate23, Rate34} {
		if r.Name == s {
			return r, nil
		}
	}
	return Rate{}, fmt.Errorf("fec: unknown code rate %q", s)
}

func parity(x uint) byte { return byte(bits.OnesCount(x) & 1) }

// Encode convolutionally encodes data bits (0/1 values) and appends Tail zero
// bits so the trellis terminates in state 0. Output is the mother rate-1/2
// stream of length 2*(len(data)+Tail).
func Encode(data []byte) []byte {
	out := make([]byte, 0, 2*(len(data)+Tail))
	state := uint(0)
	emit := func(b byte) {
		reg := uint(b)<<6 | state
		out = append(out, parity(reg&G1), parity(reg&G2))
		state = reg >> 1
	}
	for _, b := range data {
		emit(b & 1)
	}
	for i := 0; i < Tail; i++ {
		emit(0)
	}
	return out
}

// Puncture removes the bits the pattern marks as 0.
func Puncture(mother []byte, r Rate) []byte {
	out := make([]byte, 0, len(mother))
	for i, b := range mother {
		if r.Pattern[i%len(r.Pattern)] == 1 {
			out = append(out, b)
		}
	}
	return out
}

// PuncturedLen is the length of Puncture(Encode(n bits), r).
func PuncturedLen(n int, r Rate) int {
	m := 2 * (n + Tail)
	kept := 0
	for i := 0; i < m; i++ {
		if r.Pattern[i%len(r.Pattern)] == 1 {
			kept++
		}
	}
	return kept
}

// Depuncture expands received LLRs back to mother length, inserting 0
// (no information) at punctured positions.
func Depuncture(llr []float64, r Rate, motherLen int) ([]float64, error) {
	out := make([]float64, motherLen)
	j := 0
	for i := 0; i < motherLen; i++ {
		if r.Pattern[i%len(r.Pattern)] == 1 {
			if j >= len(llr) {
				return nil, errors.New("fec: too few LLRs to depuncture")
			}
			out[i] = llr[j]
			j++
		}
	}
	return out, nil
}

var branchOut [States][2][2]byte

func init() {
	for s := 0; s < States; s++ {
		for b := 0; b < 2; b++ {
			reg := uint(b)<<6 | uint(s)
			branchOut[s][b] = [2]byte{parity(reg & G1), parity(reg & G2)}
		}
	}
}

// Viterbi decodes a terminated mother-rate stream of LLRs (length must be
// even and ≥ 2*Tail) and returns the information bits (tail stripped).
func Viterbi(llr []float64) ([]byte, error) {
	if len(llr)%2 != 0 || len(llr) < 2*Tail {
		return nil, fmt.Errorf("fec: bad LLR stream length %d", len(llr))
	}
	steps := len(llr) / 2
	const neg = -1e300
	metric := make([]float64, States)
	next := make([]float64, States)
	for i := range metric {
		metric[i] = neg
	}
	metric[0] = 0
	decisions := make([]uint64, steps)
	for t := 0; t < steps; t++ {
		la, lb := llr[2*t], llr[2*t+1]
		var dec uint64
		for ns := 0; ns < States; ns++ {
			b := ns >> 5
			base := (ns & 31) << 1
			best, bestX := neg, 0
			for x := 0; x < 2; x++ {
				s := base | x
				if metric[s] == neg {
					continue
				}
				o := branchOut[s][b]
				m := metric[s]
				if o[0] == 0 {
					m += la
				} else {
					m -= la
				}
				if o[1] == 0 {
					m += lb
				} else {
					m -= lb
				}
				if m > best {
					best, bestX = m, x
				}
			}
			next[ns] = best
			if bestX == 1 {
				dec |= 1 << uint(ns)
			}
		}
		decisions[t] = dec
		metric, next = next, metric
	}
	// traceback from state 0 (terminated trellis)
	out := make([]byte, steps)
	s := 0
	for t := steps - 1; t >= 0; t-- {
		out[t] = byte(s >> 5)
		x := int(decisions[t]>>uint(s)) & 1
		s = ((s & 31) << 1) | x
	}
	return out[:steps-Tail], nil
}
