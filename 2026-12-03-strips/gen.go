package main

import (
	"fmt"
	"math/rand"
	"strings"
)

// Generate emits a random problem for one of the bundled domains.
func Generate(kind string, n int, seed int64) (string, error) {
	r := rand.New(rand.NewSource(seed))
	var sb strings.Builder
	switch kind {
	case "blocks":
		if n < 2 {
			return "", fmt.Errorf("blocks needs n >= 2")
		}
		names := make([]string, n)
		for i := range names {
			names[i] = fmt.Sprintf("b%d", i+1)
		}
		towers := func() [][]string {
			perm := r.Perm(n)
			var ts [][]string
			for _, i := range perm {
				if len(ts) == 0 || r.Intn(3) == 0 {
					ts = append(ts, nil)
				}
				ts[len(ts)-1] = append(ts[len(ts)-1], names[i])
			}
			return ts
		}
		fmt.Fprintf(&sb, "(define (problem blocks-%d-s%d) (:domain blocksworld)\n  (:objects %s)\n  (:init (handempty)", n, seed, strings.Join(names, " "))
		for _, t := range towers() {
			fmt.Fprintf(&sb, " (ontable %s)", t[0])
			for i := 1; i < len(t); i++ {
				fmt.Fprintf(&sb, " (on %s %s)", t[i], t[i-1])
			}
			fmt.Fprintf(&sb, " (clear %s)", t[len(t)-1])
		}
		sb.WriteString(")\n  (:goal (and")
		for _, t := range towers() {
			for i := 1; i < len(t); i++ {
				fmt.Fprintf(&sb, " (on %s %s)", t[i], t[i-1])
			}
		}
		sb.WriteString(")))\n")
	case "gripper":
		fmt.Fprintf(&sb, "(define (problem gripper-%d) (:domain gripper)\n  (:objects rooma roomb - room left right - gripper", n)
		for i := 1; i <= n; i++ {
			fmt.Fprintf(&sb, " ball%d - ball", i)
		}
		sb.WriteString(")\n  (:init (at-robby rooma) (free left) (free right)")
		for i := 1; i <= n; i++ {
			fmt.Fprintf(&sb, " (at ball%d rooma)", i)
		}
		sb.WriteString(")\n  (:goal (and")
		for i := 1; i <= n; i++ {
			fmt.Fprintf(&sb, " (at ball%d roomb)", i)
		}
		sb.WriteString(")))\n")
	case "hanoi":
		if n < 1 {
			return "", fmt.Errorf("hanoi needs n >= 1")
		}
		var objs, init []string
		objs = append(objs, "peg1", "peg2", "peg3")
		for i := 1; i <= n; i++ {
			objs = append(objs, fmt.Sprintf("d%d", i))
			for p := 1; p <= 3; p++ {
				init = append(init, fmt.Sprintf("(smaller peg%d d%d)", p, i))
			}
			for j := i + 1; j <= n; j++ {
				init = append(init, fmt.Sprintf("(smaller d%d d%d)", j, i))
			}
		}
		init = append(init, "(clear peg2)", "(clear peg3)", "(clear d1)", fmt.Sprintf("(on d%d peg1)", n))
		var goal []string
		goal = append(goal, fmt.Sprintf("(on d%d peg3)", n))
		for i := 1; i < n; i++ {
			init = append(init, fmt.Sprintf("(on d%d d%d)", i, i+1))
			goal = append(goal, fmt.Sprintf("(on d%d d%d)", i, i+1))
		}
		fmt.Fprintf(&sb, "(define (problem hanoi-%d) (:domain hanoi)\n  (:objects %s)\n  (:init %s)\n  (:goal (and %s)))\n",
			n, strings.Join(objs, " "), strings.Join(init, " "), strings.Join(goal, " "))
	case "logistics":
		if n < 2 {
			return "", fmt.Errorf("logistics needs n >= 2 cities")
		}
		npk := n + 1
		sb.WriteString("(define (problem logistics-gen) (:domain logistics)\n  (:objects")
		for i := 1; i <= n; i++ {
			fmt.Fprintf(&sb, " c%d", i)
		}
		sb.WriteString(" - city")
		for i := 1; i <= n; i++ {
			fmt.Fprintf(&sb, " a%d", i)
		}
		sb.WriteString(" - airport")
		for i := 1; i <= n; i++ {
			fmt.Fprintf(&sb, " l%d", i)
		}
		sb.WriteString(" - location")
		for i := 1; i <= n; i++ {
			fmt.Fprintf(&sb, " t%d", i)
		}
		sb.WriteString(" - truck plane1 - airplane")
		for i := 1; i <= npk; i++ {
			fmt.Fprintf(&sb, " p%d", i)
		}
		sb.WriteString(" - package)\n  (:init")
		for i := 1; i <= n; i++ {
			fmt.Fprintf(&sb, " (in-city a%d c%d) (in-city l%d c%d) (at t%d a%d)", i, i, i, i, i, i)
		}
		sb.WriteString(" (at plane1 a1)")
		place := func(c int) string {
			if r.Intn(2) == 0 {
				return fmt.Sprintf("a%d", c)
			}
			return fmt.Sprintf("l%d", c)
		}
		var goal []string
		for i := 1; i <= npk; i++ {
			c1, c2 := 1+r.Intn(n), 1+r.Intn(n)
			fmt.Fprintf(&sb, " (at p%d %s)", i, place(c1))
			goal = append(goal, fmt.Sprintf("(at p%d %s)", i, place(c2)))
		}
		fmt.Fprintf(&sb, ")\n  (:goal (and %s)))\n", strings.Join(goal, " "))
	default:
		return "", fmt.Errorf("unknown generator %q (blocks, gripper, hanoi, logistics)", kind)
	}
	return sb.String(), nil
}
