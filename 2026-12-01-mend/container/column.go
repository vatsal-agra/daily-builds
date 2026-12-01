package container

import (
	"fmt"
	"sort"

	"mend/rs"
	"mend/shard"
)

// encodeParity builds parity shards for the chosen mode.
//
// ModeCauchy: matrix erasure coding (fast; relies on CRC32 to find damaged shards).
// ModeColumn: for every byte offset j, byte j of the k data shards is the message of an
// RS(k+m, k) codeword whose parity symbols are byte j of the m parity shards. Besides erasures
// it can locate and fix shards that are silently wrong even though their checksum passes.
func encodeParity(mode byte, data [][]byte, k, m int) ([][]byte, error) {
	switch mode {
	case ModeCauchy:
		c, err := shard.New(k, m)
		if err != nil {
			return nil, err
		}
		return c.Encode(data)
	case ModeColumn:
		c, err := rs.New(k+m, k)
		if err != nil {
			return nil, err
		}
		size := len(data[0])
		parity := make([][]byte, m)
		for i := range parity {
			parity[i] = make([]byte, size)
		}
		msg := make([]byte, k)
		for j := 0; j < size; j++ {
			for i := 0; i < k; i++ {
				msg[i] = data[i][j]
			}
			cw, err := c.Encode(msg)
			if err != nil {
				return nil, err
			}
			for i := 0; i < m; i++ {
				parity[i][j] = cw[k+i]
			}
		}
		return parity, nil
	}
	return nil, fmt.Errorf("unknown mode %d", mode)
}

// columnDecode rebuilds all k+m shards in column mode. Shards whose status is not OK are
// erasures (cost 1 each); any additional OK-by-checksum shard that the algebra proves wrong is
// an unlocated error (cost 2 each). silent lists those shard indices.
func columnDecode(rep *Report) (shards [][]byte, silent []int, err error) {
	k, m := rep.Header.K, rep.Header.M
	n := k + m
	c, err := rs.New(n, k)
	if err != nil {
		return nil, nil, err
	}
	size := rep.Header.ShardSize
	shards = make([][]byte, n)
	var erasures []int
	for i, s := range rep.Shards {
		shards[i] = make([]byte, size)
		if s.Status == OK {
			copy(shards[i], s.Data)
		} else {
			erasures = append(erasures, i)
		}
	}
	if len(erasures) > m {
		return nil, nil, fmt.Errorf("unrecoverable: %d shards are damaged or missing but only %d parity shards exist", len(erasures), m)
	}
	bad := map[int]bool{}
	cw := make([]byte, n)
	for j := 0; j < size; j++ {
		for i := 0; i < n; i++ {
			cw[i] = shards[i][j]
		}
		res, derr := c.Decode(cw, erasures)
		if derr != nil {
			return nil, nil, fmt.Errorf("unrecoverable: byte column %d has more damage than %d parity shards can fix (%d erasures + unknown errors, need 2*errors+erasures <= %d)", j, m, len(erasures), m)
		}
		for _, p := range res.Positions {
			if rep.Shards[p].Status == OK {
				bad[p] = true
			}
			shards[p][j] = res.Codeword[p]
		}
	}
	for p := range bad {
		silent = append(silent, p)
	}
	sort.Ints(silent)
	return shards, silent, nil
}
