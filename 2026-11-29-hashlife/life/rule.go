package life

import (
	"fmt"
	"strings"
)

// Rule is an outer-totalistic (Life-like) rule: a dead cell with n live
// neighbours is born iff Birth[n]; a live cell survives iff Survive[n].
type Rule struct {
	Birth   [9]bool
	Survive [9]bool
}

// Conway is B3/S23.
var Conway = Rule{
	Birth:   [9]bool{3: true},
	Survive: [9]bool{2: true, 3: true},
}

// String renders the rule in B/S notation, e.g. "B3/S23".
func (r Rule) String() string {
	var b, s strings.Builder
	for i := 0; i < 9; i++ {
		if r.Birth[i] {
			fmt.Fprintf(&b, "%d", i)
		}
		if r.Survive[i] {
			fmt.Fprintf(&s, "%d", i)
		}
	}
	return "B" + b.String() + "/S" + s.String()
}

// ParseRule accepts "B3/S23" (any case, either order of halves) and the legacy
// "23/3" survival/birth form. B0 rules are rejected: a dead universe would
// flip on, which a bounded quadtree cannot represent.
func ParseRule(s string) (Rule, error) {
	s = strings.TrimSpace(s)
	if s == "" {
		return Rule{}, fmt.Errorf("empty rule")
	}
	parts := strings.Split(s, "/")
	if len(parts) != 2 {
		return Rule{}, fmt.Errorf("rule %q: expected two halves separated by '/'", s)
	}
	var r Rule
	bseen, sseen := false, false
	legacy := !strings.ContainsAny(strings.ToLower(s), "bs")
	for i, p := range parts {
		p = strings.TrimSpace(p)
		kind := byte(0)
		if legacy {
			if i == 0 {
				kind = 's'
			} else {
				kind = 'b'
			}
		} else {
			if p == "" {
				return Rule{}, fmt.Errorf("rule %q: empty half", s)
			}
			switch p[0] {
			case 'B', 'b':
				kind = 'b'
			case 'S', 's':
				kind = 's'
			default:
				return Rule{}, fmt.Errorf("rule %q: half %q must start with B or S", s, p)
			}
			p = p[1:]
		}
		if kind == 'b' {
			if bseen {
				return Rule{}, fmt.Errorf("rule %q: duplicate B half", s)
			}
			bseen = true
		} else {
			if sseen {
				return Rule{}, fmt.Errorf("rule %q: duplicate S half", s)
			}
			sseen = true
		}
		for _, c := range p {
			if c < '0' || c > '8' {
				return Rule{}, fmt.Errorf("rule %q: bad digit %q", s, c)
			}
			if kind == 'b' {
				r.Birth[c-'0'] = true
			} else {
				r.Survive[c-'0'] = true
			}
		}
	}
	if r.Birth[0] {
		return Rule{}, fmt.Errorf("rule %q: B0 rules are not supported", s)
	}
	return r, nil
}

func (r Rule) next(alive bool, n int) bool {
	if alive {
		return r.Survive[n]
	}
	return r.Birth[n]
}
