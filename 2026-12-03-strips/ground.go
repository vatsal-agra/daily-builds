package main

import (
	"fmt"
	"sort"
	"strings"
)

// Op is a ground STRIPS operator. After grounding the task is pure positive STRIPS:
// negative preconditions/goals were compiled into complement facts "(not (p ...))".
type Op struct {
	Name   string // "(move a b)"
	Action string
	Args   []string
	Pre    []int
	Add    []int
	Del    []int
	Cost   int
}

type Task struct {
	Facts      []string
	Ops        []*Op
	Init       []int
	Goal       []int
	Unsolvable string // non-empty: grounding proved the goal unreachable
	UseCosts   bool
	Stats      GroundStats
}

type GroundStats struct {
	Objects, Fluents, StaticAtoms, Complements, AlwaysTrue, Ops, Rounds, LiftedInstancesTried int
}

type grounder struct {
	d      *Domain
	p      *Problem
	objs   []Param
	objID  map[string]int
	byType map[string][]int
	fluent map[string]bool // predicate is modified by some action
	init   map[string]bool
	initBy map[string][][]int
	reach  map[string]bool
	reachB map[string][][]int
}

func atomKey(pred string, ids []int) string {
	var sb strings.Builder
	sb.WriteString(pred)
	for _, i := range ids {
		sb.WriteByte(' ')
		fmt.Fprint(&sb, i)
	}
	return sb.String()
}

func (g *grounder) atomName(key string) string {
	f := strings.Fields(key)
	s := "(" + f[0]
	for _, x := range f[1:] {
		var i int
		fmt.Sscan(x, &i)
		s += " " + g.objs[i].Name
	}
	return s + ")"
}

// Ground turns a (domain, problem) pair into a ground task.
func Ground(d *Domain, p *Problem) (*Task, error) {
	if err := CheckProblem(d, p); err != nil {
		return nil, err
	}
	g := &grounder{d: d, p: p, objID: map[string]int{}, byType: map[string][]int{},
		fluent: map[string]bool{}, init: map[string]bool{}, initBy: map[string][][]int{},
		reach: map[string]bool{}, reachB: map[string][][]int{}}
	g.objs = append(append([]Param{}, d.Constants...), p.Objects...)
	for i, o := range g.objs {
		g.objID[o.Name] = i
	}
	types := map[string]bool{"object": true}
	for t := range d.Types {
		types[t] = true
	}
	for t := range types {
		for i, o := range g.objs {
			if d.IsSubtype(o.Type, t) {
				g.byType[t] = append(g.byType[t], i)
			}
		}
	}
	for _, a := range d.Actions {
		for _, e := range a.Eff {
			g.fluent[e.Pred] = true
		}
	}
	t := &Task{UseCosts: d.UsesCosts && p.Metric}
	t.Stats.Objects = len(g.objs)

	for _, l := range p.Init {
		ids := g.ids(l.Args)
		k := atomKey(l.Pred, ids)
		if g.init[k] {
			continue
		}
		g.init[k] = true
		g.initBy[l.Pred] = append(g.initBy[l.Pred], ids)
		if g.fluent[l.Pred] {
			g.reach[k] = true
			g.reachB[l.Pred] = append(g.reachB[l.Pred], ids)
		} else {
			t.Stats.StaticAtoms++
		}
	}

	type inst struct {
		a              *Action
		args           []int
		pre, neg       []string
		add, del       []string
		preIDs, addIDs []int
	}
	var insts []*inst
	seen := map[string]bool{}
	for {
		t.Stats.Rounds++
		changed := false
		for _, a := range d.Actions {
			g.enumerate(a, func(args []int) {
				t.Stats.LiftedInstancesTried++
				key := a.Name + "|" + atomKey("", args)
				if seen[key] {
					return
				}
				seen[key] = true
				in := &inst{a: a, args: append([]int{}, args...)}
				bind := map[string]int{}
				for i, pr := range a.Params {
					bind[pr.Name] = args[i]
				}
				for _, l := range a.Pre {
					if l.Pred == "=" {
						continue
					}
					k := atomKey(l.Pred, g.resolve(l.Args, bind))
					if !g.fluent[l.Pred] {
						continue // static: already verified in enumerate
					}
					if l.Neg {
						in.neg = append(in.neg, k)
					} else {
						in.pre = append(in.pre, k)
					}
				}
				for _, l := range a.Eff {
					k := atomKey(l.Pred, g.resolve(l.Args, bind))
					if l.Neg {
						in.del = append(in.del, k)
					} else {
						in.add = append(in.add, k)
					}
				}
				insts = append(insts, in)
				for _, k := range in.add {
					if !g.reach[k] {
						g.reach[k] = true
						changed = true
						f := strings.Fields(k)
						ids := make([]int, len(f)-1)
						for i, x := range f[1:] {
							fmt.Sscan(x, &ids[i])
						}
						g.reachB[f[0]] = append(g.reachB[f[0]], ids)
					}
				}
			})
		}
		if !changed {
			break
		}
	}

	// Goal analysis (static literals are decided now).
	var goalPos, goalNeg []string
	for _, l := range p.Goal {
		if l.Pred == "=" {
			eq := l.Args[0] == l.Args[1]
			if eq == l.Neg {
				t.Unsolvable = fmt.Sprintf("goal %s is constantly false", l)
				return t, nil
			}
			continue
		}
		k := atomKey(l.Pred, g.ids(l.Args))
		switch {
		case !g.fluent[l.Pred]:
			if g.init[k] == l.Neg {
				t.Unsolvable = fmt.Sprintf("static goal %s can never change", l)
				return t, nil
			}
		case !l.Neg:
			if !g.reach[k] {
				t.Unsolvable = fmt.Sprintf("goal atom %s is unreachable even when ignoring delete effects", g.atomName(k))
				return t, nil
			}
			goalPos = append(goalPos, k)
		default:
			if g.reach[k] {
				goalNeg = append(goalNeg, k)
			}
		}
	}

	deleted := map[string]bool{}
	for _, in := range insts {
		for _, k := range in.del {
			deleted[k] = true
		}
	}
	always := map[string]bool{}
	for k := range g.reach {
		if g.init[k] && !deleted[k] {
			always[k] = true
		}
	}
	t.Stats.AlwaysTrue = len(always)
	for _, k := range goalNeg {
		if always[k] {
			t.Unsolvable = fmt.Sprintf("goal (not %s) can never hold: the atom is never deleted", g.atomName(k))
			return t, nil
		}
	}

	// Fact numbering: fluents (excluding always-true), then complements.
	need := map[string]bool{} // atoms needing a complement
	var live []*inst
	for _, in := range insts {
		ok := true
		for _, k := range in.neg {
			if !g.reach[k] {
				continue
			}
			if always[k] {
				ok = false
				break
			}
		}
		if ok {
			live = append(live, in)
			for _, k := range in.neg {
				if g.reach[k] {
					need[k] = true
				}
			}
		}
	}
	for _, k := range goalNeg {
		need[k] = true
	}
	var keys []string
	for k := range g.reach {
		if !always[k] {
			keys = append(keys, k)
		}
	}
	sort.Strings(keys)
	id := map[string]int{}
	for _, k := range keys {
		id[k] = len(t.Facts)
		t.Facts = append(t.Facts, g.atomName(k))
	}
	t.Stats.Fluents = len(t.Facts)
	compl := map[string]int{}
	nk := sortedKeys(need)
	for _, k := range nk {
		compl[k] = len(t.Facts)
		t.Facts = append(t.Facts, "(not "+g.atomName(k)+")")
	}
	t.Stats.Complements = len(nk)

	for _, in := range live {
		op := &Op{Action: in.a.Name, Cost: 1}
		if t.UseCosts {
			op.Cost = in.a.Cost
		}
		op.Name = "(" + in.a.Name
		for _, x := range in.args {
			op.Name += " " + g.objs[x].Name
			op.Args = append(op.Args, g.objs[x].Name)
		}
		op.Name += ")"
		pre := map[int]bool{}
		for _, k := range in.pre {
			if !always[k] {
				pre[id[k]] = true
			}
		}
		for _, k := range in.neg {
			if c, ok := compl[k]; ok {
				pre[c] = true
			}
		}
		add, del := map[int]bool{}, map[int]bool{}
		for _, k := range in.add {
			if always[k] {
				continue
			}
			add[id[k]] = true
			if c, ok := compl[k]; ok {
				del[c] = true
			}
		}
		for _, k := range in.del {
			if !g.reach[k] {
				continue
			}
			del[id[k]] = true
			if c, ok := compl[k]; ok {
				add[c] = true
			}
		}
		// PDDL semantics: delete first, then add => add wins.
		for _, k := range in.add {
			if i, ok := id[k]; ok {
				delete(del, i)
				if c, ok := compl[k]; ok {
					delete(add, c)
					del[c] = true
				}
			}
		}
		op.Pre, op.Add, op.Del = setToSorted(pre), setToSorted(add), setToSorted(del)
		// Drop operators that can never change a state (adds only facts already required, deletes nothing).
		inert := len(op.Del) == 0
		for _, a := range op.Add {
			if !pre[a] {
				inert = false
			}
		}
		if inert {
			continue
		}
		t.Ops = append(t.Ops, op)
	}
	t.Stats.Ops = len(t.Ops)

	initIDs := map[int]bool{}
	for k := range g.reach {
		if g.init[k] {
			if i, ok := id[k]; ok {
				initIDs[i] = true
			}
		}
	}
	for k, c := range compl {
		if !g.init[k] {
			initIDs[c] = true
		}
	}
	t.Init = setToSorted(initIDs)
	gs := map[int]bool{}
	for _, k := range goalPos {
		if !always[k] {
			gs[id[k]] = true
		}
	}
	for _, k := range goalNeg {
		gs[compl[k]] = true
	}
	t.Goal = setToSorted(gs)
	return t, nil
}

func setToSorted(m map[int]bool) []int {
	out := make([]int, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	sort.Ints(out)
	return out
}

func (g *grounder) ids(args []string) []int {
	out := make([]int, len(args))
	for i, a := range args {
		out[i] = g.objID[a]
	}
	return out
}

func (g *grounder) resolve(args []string, bind map[string]int) []int {
	out := make([]int, len(args))
	for i, a := range args {
		if strings.HasPrefix(a, "?") {
			out[i] = bind[a]
		} else {
			out[i] = g.objID[a]
		}
	}
	return out
}

// enumerate calls emit for every parameter binding satisfying the action's static
// preconditions, equality constraints, and whose positive fluent preconditions are
// relaxed-reachable. Joins over positive preconditions drive the search; free parameters
// fall back to type enumeration.
func (g *grounder) enumerate(a *Action, emit func([]int)) {
	pidx := map[string]int{}
	for i, p := range a.Params {
		pidx[p.Name] = i
	}
	args := make([]int, len(a.Params))
	bound := make([]bool, len(a.Params))
	var pos []Lit
	for _, l := range a.Pre {
		if l.Pred != "=" && !l.Neg {
			pos = append(pos, l)
		}
	}
	// static literals first: they have the smallest tuple sets
	sort.SliceStable(pos, func(i, j int) bool { return !g.fluent[pos[i].Pred] && g.fluent[pos[j].Pred] })

	val := func(s string) (int, bool) {
		if strings.HasPrefix(s, "?") {
			i := pidx[s]
			return args[i], bound[i]
		}
		return g.objID[s], true
	}
	final := func() {
		for _, l := range a.Pre {
			if l.Pred == "=" {
				x, _ := val(l.Args[0])
				y, _ := val(l.Args[1])
				if (x == y) == l.Neg {
					return
				}
			} else if l.Neg && !g.fluent[l.Pred] {
				ids := make([]int, len(l.Args))
				for i, s := range l.Args {
					ids[i], _ = val(s)
				}
				if g.init[atomKey(l.Pred, ids)] {
					return
				}
			}
		}
		emit(args)
	}
	var free func(i int)
	free = func(i int) {
		if i == len(a.Params) {
			final()
			return
		}
		if bound[i] {
			free(i + 1)
			return
		}
		bound[i] = true
		for _, o := range g.byType[a.Params[i].Type] {
			args[i] = o
			free(i + 1)
		}
		bound[i] = false
	}
	var join func(k int)
	join = func(k int) {
		if k == len(pos) {
			free(0)
			return
		}
		l := pos[k]
		var tuples [][]int
		if g.fluent[l.Pred] {
			tuples = g.reachB[l.Pred]
		} else {
			tuples = g.initBy[l.Pred]
		}
		n := len(tuples) // tuples may grow during emit; iterate over a snapshot
	next:
		for ti := 0; ti < n; ti++ {
			tup := tuples[ti]
			var newly []int
			for ai, s := range l.Args {
				if strings.HasPrefix(s, "?") {
					pi := pidx[s]
					if bound[pi] {
						if args[pi] != tup[ai] {
							goto fail
						}
						continue
					}
					if !g.d.IsSubtype(g.objs[tup[ai]].Type, a.Params[pi].Type) {
						goto fail
					}
					args[pi], bound[pi] = tup[ai], true
					newly = append(newly, pi)
				} else if g.objID[s] != tup[ai] {
					goto fail
				}
			}
			join(k + 1)
		fail:
			for _, pi := range newly {
				bound[pi] = false
			}
			continue next
		}
	}
	join(0)
}
