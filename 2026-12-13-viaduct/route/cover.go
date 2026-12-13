package route

// cover is, per location, the multiset of nets whose copper is close enough
// to conflict with a feature placed there. It is updated incrementally when
// nets are added or ripped up.
type nc struct{ net, cnt int32 }

type cover [][]nc

func newCover(n int) cover { return make(cover, n) }

func (cv cover) add(i int, net int32) {
	l := cv[i]
	for k := range l {
		if l[k].net == net {
			l[k].cnt++
			return
		}
	}
	cv[i] = append(l, nc{net, 1})
}

func (cv cover) remove(i int, net int32) {
	l := cv[i]
	for k := range l {
		if l[k].net == net {
			l[k].cnt--
			if l[k].cnt == 0 {
				l[k] = l[len(l)-1]
				cv[i] = l[:len(l)-1]
			}
			return
		}
	}
	panic("cover: removing a net that is not present")
}

// others counts distinct nets other than self across the given lists.
func others(self int32, lists ...[]nc) int {
	var seen [16]int32
	ns := 0
	extra := map[int32]bool(nil)
	for _, l := range lists {
		for _, e := range l {
			if e.net == self {
				continue
			}
			dup := false
			for k := 0; k < ns; k++ {
				if seen[k] == e.net {
					dup = true
					break
				}
			}
			if dup || extra[e.net] {
				continue
			}
			if ns < len(seen) {
				seen[ns] = e.net
				ns++
			} else {
				if extra == nil {
					extra = map[int32]bool{}
				}
				extra[e.net] = true
			}
		}
	}
	return ns + len(extra)
}

// otherNets appends the distinct nets other than self across the lists.
func otherNets(self int32, dst map[int32]bool, lists ...[]nc) {
	for _, l := range lists {
		for _, e := range l {
			if e.net != self {
				dst[e.net] = true
			}
		}
	}
}
