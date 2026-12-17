package bombe

import (
	"sync"

	"bombe/enigma"
)

type tableKey struct {
	order     [3]string
	refl      string
	greek     string
	greekCore int
}

var (
	tableMu    sync.Mutex
	tableCache = map[tableKey][]byte{}
)

// scramblerTable returns the (cached) scrambler table for a stop's machine.
// The cache is bounded: it is cleared when it would exceed 128 tables (~58 MB).
func scramblerTable(order [3]string, refl, greek string, greekCore int) ([]byte, error) {
	k := tableKey{order, refl, greek, greekCore}
	tableMu.Lock()
	t, ok := tableCache[k]
	tableMu.Unlock()
	if ok {
		return t, nil
	}
	w, err := enigma.ReflectorWiring(refl, greek, greekCore)
	if err != nil {
		return nil, err
	}
	t, err = enigma.ScramblerTable(order, w)
	if err != nil {
		return nil, err
	}
	tableMu.Lock()
	if len(tableCache) >= 128 {
		tableCache = map[tableKey][]byte{}
	}
	tableCache[k] = t
	tableMu.Unlock()
	return t, nil
}
