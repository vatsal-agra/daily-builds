package container

import (
	"fmt"

	"mend/shard"
)

// encodeParity builds parity shards for the chosen mode.
func encodeParity(mode byte, data [][]byte, k, m int) ([][]byte, error) {
	if mode != ModeCauchy {
		return nil, fmt.Errorf("mode %d is not supported yet", mode)
	}
	c, err := shard.New(k, m)
	if err != nil {
		return nil, err
	}
	return c.Encode(data)
}
