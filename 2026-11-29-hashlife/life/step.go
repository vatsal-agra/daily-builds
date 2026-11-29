package life

// result returns the centre half (level-1) of n after 2^k generations,
// valid for 0 <= k <= n.level-2. Results are memoized on the node, which is
// what turns an exponential simulation into one proportional to the pattern's
// structural redundancy.
func (u *Universe) result(n *Node, k int) *Node {
	if n.pop == 0 {
		return u.empty(n.level - 1)
	}
	if r := n.res[k]; r != nil {
		return r
	}
	var r *Node
	if n.level == 2 {
		r = u.base(n)
	} else {
		a, b, c, d := n.nw, n.ne, n.sw, n.se
		s := [3][3]*Node{
			{a, u.join(a.ne, b.nw, a.se, b.sw), b},
			{u.join(a.sw, a.se, c.nw, c.ne), u.join(a.se, b.sw, c.ne, d.nw), u.join(b.sw, b.se, d.nw, d.ne)},
			{c, u.join(c.ne, d.nw, c.se, d.sw), d},
		}
		full := k == n.level-2
		var t [3][3]*Node
		for i := 0; i < 3; i++ {
			for j := 0; j < 3; j++ {
				if full {
					t[i][j] = u.result(s[i][j], k-1) // advance 2^(L-3)
				} else {
					t[i][j] = u.centre(s[i][j]) // no time passes
				}
			}
		}
		k2 := k
		if full {
			k2 = k - 1
		}
		q := func(i, j int) *Node {
			return u.result(u.join(t[i][j], t[i][j+1], t[i+1][j], t[i+1][j+1]), k2)
		}
		r = u.join(q(0, 0), q(0, 1), q(1, 0), q(1, 1))
	}
	n.res[k] = r
	return r
}

// base advances a 4x4 node one generation under the rule, returning the
// central 2x2 as a level-1 node.
func (u *Universe) base(n *Node) *Node {
	var g [4][4]int
	set := func(y, x int, c *Node) { g[y][x] = int(c.pop) }
	set(0, 0, n.nw.nw)
	set(0, 1, n.nw.ne)
	set(0, 2, n.ne.nw)
	set(0, 3, n.ne.ne)
	set(1, 0, n.nw.sw)
	set(1, 1, n.nw.se)
	set(1, 2, n.ne.sw)
	set(1, 3, n.ne.se)
	set(2, 0, n.sw.nw)
	set(2, 1, n.sw.ne)
	set(2, 2, n.se.nw)
	set(2, 3, n.se.ne)
	set(3, 0, n.sw.sw)
	set(3, 1, n.sw.se)
	set(3, 2, n.se.sw)
	set(3, 3, n.se.se)
	cell := func(y, x int) *Node {
		cnt := 0
		for dy := -1; dy <= 1; dy++ {
			for dx := -1; dx <= 1; dx++ {
				if dy != 0 || dx != 0 {
					cnt += g[y+dy][x+dx]
				}
			}
		}
		return u.leaf[b2i(u.rule.next(g[y][x] == 1, cnt))]
	}
	return u.join(cell(1, 1), cell(1, 2), cell(2, 1), cell(2, 2))
}

func b2i(b bool) int {
	if b {
		return 1
	}
	return 0
}
