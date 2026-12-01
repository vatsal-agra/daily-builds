// Package shard implements systematic erasure coding across byte shards using a Cauchy matrix
// over GF(256): k data shards + m parity shards, any k of the k+m rebuild everything.
package shard

import (
	"errors"
	"fmt"

	"mend/gf"
)

// ErrTooFewShards means fewer than k shards survive.
var ErrTooFewShards = errors.New("shard: too few shards to reconstruct")

// Coder encodes/reconstructs for fixed (k, m).
type Coder struct {
	K, M int
	enc  [][]byte // (k+m) x k encoding matrix; top k rows identity
}

// New builds a coder; requires k>=1, m>=1, k+m<=256.
func New(k, m int) (*Coder, error) {
	if k < 1 || m < 1 || k+m > 256 {
		return nil, fmt.Errorf("shard: invalid k=%d m=%d (need k,m>=1 and k+m<=256)", k, m)
	}
	enc := make([][]byte, k+m)
	for i := range enc {
		enc[i] = make([]byte, k)
		if i < k {
			enc[i][i] = 1
		} else {
			for j := 0; j < k; j++ {
				// Cauchy: 1/(x_i + y_j) with x_i = i (>=k), y_j = j (<k): disjoint, so never zero.
				enc[i][j] = gf.Inv(byte(i) ^ byte(j))
			}
		}
	}
	return &Coder{K: k, M: m, enc: enc}, nil
}

// Encode computes the m parity shards from k equal-length data shards.
func (c *Coder) Encode(data [][]byte) ([][]byte, error) {
	if len(data) != c.K {
		return nil, fmt.Errorf("shard: got %d data shards, want %d", len(data), c.K)
	}
	size := len(data[0])
	for _, d := range data {
		if len(d) != size {
			return nil, errors.New("shard: data shards differ in length")
		}
	}
	parity := make([][]byte, c.M)
	for i := range parity {
		parity[i] = make([]byte, size)
		for j := 0; j < c.K; j++ {
			gf.MulAddSlice(c.enc[c.K+i][j], data[j], parity[i])
		}
	}
	return parity, nil
}

// Reconstruct fills every nil/empty entry of shards (length k+m, equal sizes for present ones),
// in place, from any k present shards. Present shards are trusted.
func (c *Coder) Reconstruct(shards [][]byte) error {
	if len(shards) != c.K+c.M {
		return fmt.Errorf("shard: got %d shards, want %d", len(shards), c.K+c.M)
	}
	size := -1
	var present []int
	for i, s := range shards {
		if s == nil {
			continue
		}
		if size >= 0 && len(s) != size {
			return errors.New("shard: shards differ in length")
		}
		size = len(s)
		present = append(present, i)
	}
	if len(present) < c.K {
		return ErrTooFewShards
	}
	if len(present) == len(shards) {
		return nil
	}
	rows := present[:c.K]
	sub := make([][]byte, c.K)
	for i, r := range rows {
		sub[i] = append([]byte(nil), c.enc[r]...)
	}
	inv, err := invert(sub)
	if err != nil {
		return err
	}
	// data = inv * (selected shards)
	data := make([][]byte, c.K)
	for i := 0; i < c.K; i++ {
		if shards[i] != nil {
			data[i] = shards[i]
			continue
		}
		data[i] = make([]byte, size)
		for j, r := range rows {
			gf.MulAddSlice(inv[i][j], shards[r], data[i])
		}
	}
	for i := 0; i < c.K; i++ {
		shards[i] = data[i]
	}
	for i := c.K; i < c.K+c.M; i++ {
		if shards[i] != nil {
			continue
		}
		shards[i] = make([]byte, size)
		for j := 0; j < c.K; j++ {
			gf.MulAddSlice(c.enc[i][j], data[j], shards[i])
		}
	}
	return nil
}

// Verify reports whether parity shards are consistent with data shards.
func (c *Coder) Verify(shards [][]byte) (bool, error) {
	if len(shards) != c.K+c.M {
		return false, fmt.Errorf("shard: got %d shards, want %d", len(shards), c.K+c.M)
	}
	for _, s := range shards {
		if s == nil {
			return false, errors.New("shard: missing shard")
		}
	}
	p, err := c.Encode(shards[:c.K])
	if err != nil {
		return false, err
	}
	for i := range p {
		for j := range p[i] {
			if p[i][j] != shards[c.K+i][j] {
				return false, nil
			}
		}
	}
	return true, nil
}

// invert inverts a square matrix over GF(256) by Gauss-Jordan elimination.
func invert(a [][]byte) ([][]byte, error) {
	n := len(a)
	inv := make([][]byte, n)
	for i := range inv {
		inv[i] = make([]byte, n)
		inv[i][i] = 1
	}
	for col := 0; col < n; col++ {
		p := -1
		for r := col; r < n; r++ {
			if a[r][col] != 0 {
				p = r
				break
			}
		}
		if p < 0 {
			return nil, errors.New("shard: singular matrix")
		}
		a[col], a[p] = a[p], a[col]
		inv[col], inv[p] = inv[p], inv[col]
		s := gf.Inv(a[col][col])
		for j := 0; j < n; j++ {
			a[col][j] = gf.Mul(a[col][j], s)
			inv[col][j] = gf.Mul(inv[col][j], s)
		}
		for r := 0; r < n; r++ {
			if r == col || a[r][col] == 0 {
				continue
			}
			f := a[r][col]
			for j := 0; j < n; j++ {
				a[r][j] ^= gf.Mul(f, a[col][j])
				inv[r][j] ^= gf.Mul(f, inv[col][j])
			}
		}
	}
	return inv, nil
}
