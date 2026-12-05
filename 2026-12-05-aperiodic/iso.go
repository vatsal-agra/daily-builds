package main

import (
	"fmt"
	"sort"
	"strings"
)

// Local-isomorphism machinery. For Z5-keyed tilings (Penrose) the neighbourhood of an interior
// vertex is encoded *exactly*: every tile as the sorted list of its corners relative to the centre
// vertex, in Z[ζ5] integer coordinates, then minimised over the ten rotations by ζ10^r. Two vertices
// have identical neighbourhoods iff their (rotation-canonical) strings are equal.

// Neighborhoods returns the multiset of canonical neighbourhood strings of radius `depth` tile
// rings (1 = the star of the vertex, 2 = plus all tiles touching the star's vertices). Only vertices
// whose whole neighbourhood is complete are included.
func Neighborhoods(t *Tiling, depth int) (map[string]int, error) {
	if t.Ring != "Z5" {
		return nil, fmt.Errorf("exact neighbourhoods need a Z[ζ5]-keyed tiling (got %q)", t.Ring)
	}
	if depth < 1 || depth > 3 {
		return nil, fmt.Errorf("depth must be 1..3")
	}
	inc := t.incidence()
	inter := t.interiorFlags()
	out := map[string]int{}
	rot := make([]Z5, 10)
	for r := range rot {
		rot[r] = z5Zeta10.Pow(r)
	}
	for v := range t.Verts {
		if !inter[v] {
			continue
		}
		// BFS over tile rings; every vertex whose star we expand must be interior.
		tiles := map[int]bool{}
		frontier := []int{v}
		seenV := map[int]bool{v: true}
		ok := true
		for d := 0; d < depth && ok; d++ {
			var next []int
			for _, u := range frontier {
				if !inter[u] {
					ok = false
					break
				}
				for _, in := range inc[u] {
					if !tiles[in.tile] {
						tiles[in.tile] = true
						for _, w := range t.Tiles[in.tile].V {
							if !seenV[w] {
								seenV[w] = true
								next = append(next, w)
							}
						}
					}
				}
			}
			frontier = next
		}
		if !ok {
			continue
		}
		c0 := z5FromSlice(t.Verts[v].K)
		best := ""
		for r := 0; r < 10; r++ {
			var ts []string
			for ti := range tiles {
				var cs []string
				for _, w := range t.Tiles[ti].V {
					p := z5FromSlice(t.Verts[w].K).Sub(c0).Mul(rot[r])
					cs = append(cs, fmt.Sprint(p))
				}
				sort.Strings(cs)
				ts = append(ts, strings.Join(cs, ";"))
			}
			sort.Strings(ts)
			s := strings.Join(ts, "|")
			if best == "" || s < best {
				best = s
			}
		}
		out[best]++
	}
	return out, nil
}

// IsoResult compares two neighbourhood multisets.
type IsoResult struct {
	A, B         int // distinct classes
	Common       int
	OnlyA, OnlyB int
	InstancesA   int // vertices in A
	CoveredA     int // vertices of A whose class also occurs in B
}

func CompareNeighborhoods(a, b map[string]int) IsoResult {
	r := IsoResult{A: len(a), B: len(b)}
	for k, n := range a {
		r.InstancesA += n
		if _, ok := b[k]; ok {
			r.Common++
			r.CoveredA += n
		} else {
			r.OnlyA++
		}
	}
	for k := range b {
		if _, ok := a[k]; !ok {
			r.OnlyB++
		}
	}
	return r
}

// UnionNeighborhoods merges several multisets.
func UnionNeighborhoods(ms ...map[string]int) map[string]int {
	out := map[string]int{}
	for _, m := range ms {
		for k, n := range m {
			out[k] += n
		}
	}
	return out
}
