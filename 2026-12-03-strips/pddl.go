package main

import (
	"fmt"
	"sort"
	"strconv"
	"strings"
)

type Param struct{ Name, Type string }

// Lit is a (possibly negated) atom or equality test over variables/constants.
type Lit struct {
	Pred string // "=" for equality
	Args []string
	Neg  bool
}

func (l Lit) String() string {
	s := "(" + l.Pred
	for _, a := range l.Args {
		s += " " + a
	}
	s += ")"
	if l.Neg {
		return "(not " + s + ")"
	}
	return s
}

type Action struct {
	Name   string
	Params []Param
	Pre    []Lit
	Eff    []Lit
	Cost   int // from (increase (total-cost) N); 1 when domain has no costs
	Line   int
}

type Domain struct {
	Name       string
	Types      map[string]string // type -> parent ("object" is root)
	Constants  []Param
	Predicates map[string][]string // name -> parameter types
	Actions    []*Action
	UsesCosts  bool
}

type Problem struct {
	Name     string
	Domain   string
	Objects  []Param
	Init     []Lit
	Goal     []Lit
	Metric   bool
	InitLine int
}

// IsSubtype reports whether type t is a (reflexive) subtype of anc.
func (d *Domain) IsSubtype(t, anc string) bool {
	if anc == "object" {
		return true
	}
	for steps := 0; t != "" && steps < 1000; steps++ {
		if t == anc {
			return true
		}
		t = d.Types[t]
	}
	return false
}

// parseTyped parses "a b - t c - u d" into params; untyped names get "object".
func parseTyped(items []*SX, what string) ([]Param, error) {
	var out []Param
	var pending []string
	for i := 0; i < len(items); i++ {
		it := items[i]
		if it.IsList {
			return nil, errAt(it.Line, "%s: unexpected list %s (either-types are unsupported)", what, it)
		}
		if it.Atom == "-" {
			if i+1 >= len(items) {
				return nil, errAt(it.Line, "%s: '-' without a type", what)
			}
			ty := items[i+1]
			if ty.IsList {
				return nil, errAt(ty.Line, "%s: 'either' types are not supported", what)
			}
			if len(pending) == 0 {
				return nil, errAt(it.Line, "%s: '-' with no names before it", what)
			}
			for _, p := range pending {
				out = append(out, Param{p, ty.Atom})
			}
			pending = nil
			i++
			continue
		}
		pending = append(pending, it.Atom)
	}
	for _, p := range pending {
		out = append(out, Param{p, "object"})
	}
	return out, nil
}

func parseLits(n *SX, allowNeg, allowEq bool, out *[]Lit, ctx string) error {
	if !n.IsList || len(n.List) == 0 {
		return errAt(n.Line, "%s: expected a formula, got %s", ctx, n)
	}
	switch h := n.Head(); h {
	case "and":
		for _, c := range n.List[1:] {
			if err := parseLits(c, allowNeg, allowEq, out, ctx); err != nil {
				return err
			}
		}
		return nil
	case "not":
		if !allowNeg {
			return errAt(n.Line, "%s: negation is not allowed here", ctx)
		}
		if len(n.List) != 2 || !n.List[1].IsList || n.List[1].Head() == "not" || n.List[1].Head() == "and" {
			return errAt(n.Line, "%s: (not ...) must wrap exactly one atom", ctx)
		}
		var inner []Lit
		if err := parseLits(n.List[1], false, allowEq, &inner, ctx); err != nil {
			return err
		}
		for _, l := range inner {
			l.Neg = true
			*out = append(*out, l)
		}
		return nil
	case "or", "imply", "forall", "exists", "when", "oneof":
		return errAt(n.Line, "%s: '%s' is not supported (STRIPS + negative preconditions + equality only)", ctx, h)
	case "":
		return errAt(n.Line, "%s: malformed formula %s", ctx, n)
	}
	l := Lit{Pred: n.Head()}
	for _, a := range n.List[1:] {
		if a.IsList {
			return errAt(a.Line, "%s: nested list %s in atom (functions/numeric terms unsupported here)", ctx, a)
		}
		l.Args = append(l.Args, a.Atom)
	}
	if l.Pred == "=" {
		if !allowEq {
			return errAt(n.Line, "%s: equality not allowed here", ctx)
		}
		if len(l.Args) != 2 {
			return errAt(n.Line, "%s: '=' takes 2 arguments", ctx)
		}
	}
	*out = append(*out, l)
	return nil
}

func ParseDomain(src string) (*Domain, error) {
	nodes, err := ParseSexprs(src)
	if err != nil {
		return nil, err
	}
	if len(nodes) != 1 || nodes[0].Head() != "define" {
		return nil, errAt(1, "domain file must contain a single (define (domain ...) ...) form")
	}
	d := &Domain{Types: map[string]string{}, Predicates: map[string][]string{}}
	root := nodes[0]
	sawName := false
	for _, sec := range root.List[1:] {
		if !sec.IsList || len(sec.List) == 0 {
			return nil, errAt(sec.Line, "unexpected %s in domain", sec)
		}
		switch sec.Head() {
		case "domain":
			if len(sec.List) != 2 {
				return nil, errAt(sec.Line, "(domain NAME) expected")
			}
			d.Name = sec.List[1].Atom
			sawName = true
		case ":requirements":
			for _, r := range sec.List[1:] {
				switch r.Atom {
				case ":strips", ":typing", ":negative-preconditions", ":equality", ":action-costs", ":adl":
				default:
					return nil, errAt(r.Line, "unsupported requirement %s", r.Atom)
				}
				if r.Atom == ":action-costs" {
					d.UsesCosts = true
				}
			}
		case ":types":
			ps, err := parseTyped(sec.List[1:], "types")
			if err != nil {
				return nil, err
			}
			for _, p := range ps {
				if p.Name == "object" {
					continue
				}
				if old, ok := d.Types[p.Name]; ok && old != p.Type {
					return nil, errAt(sec.Line, "type %s declared with two parents (%s, %s)", p.Name, old, p.Type)
				}
				d.Types[p.Name] = p.Type
			}
			for t, par := range d.Types {
				if par != "object" {
					if _, ok := d.Types[par]; !ok {
						d.Types[par] = "object"
					}
				}
				_ = t
			}
			for t := range d.Types { // cycle check
				seen := map[string]bool{}
				for c := t; c != "object" && c != ""; c = d.Types[c] {
					if seen[c] {
						return nil, errAt(sec.Line, "type hierarchy cycle through %s", c)
					}
					seen[c] = true
				}
			}
		case ":constants":
			ps, err := parseTyped(sec.List[1:], "constants")
			if err != nil {
				return nil, err
			}
			d.Constants = append(d.Constants, ps...)
		case ":predicates":
			for _, pn := range sec.List[1:] {
				if !pn.IsList || len(pn.List) == 0 {
					return nil, errAt(pn.Line, "predicate declaration expected, got %s", pn)
				}
				ps, err := parseTyped(pn.List[1:], "predicate "+pn.Head())
				if err != nil {
					return nil, err
				}
				var tys []string
				for _, p := range ps {
					tys = append(tys, p.Type)
				}
				if _, dup := d.Predicates[pn.Head()]; dup {
					return nil, errAt(pn.Line, "predicate %s declared twice", pn.Head())
				}
				d.Predicates[pn.Head()] = tys
			}
		case ":functions":
			// only (total-cost) is meaningful
		case ":action":
			a, err := parseAction(sec, d)
			if err != nil {
				return nil, err
			}
			for _, o := range d.Actions {
				if o.Name == a.Name {
					return nil, errAt(sec.Line, "action %s defined twice", a.Name)
				}
			}
			d.Actions = append(d.Actions, a)
		default:
			return nil, errAt(sec.Line, "unsupported domain section %s", sec.Head())
		}
	}
	if !sawName {
		return nil, errAt(root.Line, "missing (domain NAME)")
	}
	if err := d.check(); err != nil {
		return nil, err
	}
	return d, nil
}

func parseAction(sec *SX, d *Domain) (*Action, error) {
	if len(sec.List) < 2 || sec.List[1].IsList {
		return nil, errAt(sec.Line, ":action needs a name")
	}
	a := &Action{Name: sec.List[1].Atom, Cost: 1, Line: sec.Line}
	costSet := false
	for i := 2; i+1 < len(sec.List)+1; i += 2 {
		if i >= len(sec.List) {
			break
		}
		key := sec.List[i]
		if i+1 >= len(sec.List) {
			return nil, errAt(key.Line, "action %s: %s has no value", a.Name, key.Atom)
		}
		val := sec.List[i+1]
		switch key.Atom {
		case ":parameters":
			if !val.IsList {
				return nil, errAt(val.Line, "action %s: :parameters must be a list", a.Name)
			}
			ps, err := parseTyped(val.List, "parameters of "+a.Name)
			if err != nil {
				return nil, err
			}
			seen := map[string]bool{}
			for _, p := range ps {
				if !strings.HasPrefix(p.Name, "?") {
					return nil, errAt(val.Line, "action %s: parameter %s must start with '?'", a.Name, p.Name)
				}
				if seen[p.Name] {
					return nil, errAt(val.Line, "action %s: duplicate parameter %s", a.Name, p.Name)
				}
				seen[p.Name] = true
			}
			a.Params = ps
		case ":precondition":
			if len(val.List) == 0 && val.IsList {
				break // () = empty
			}
			if err := parseLits(val, true, true, &a.Pre, "precondition of "+a.Name); err != nil {
				return nil, err
			}
		case ":effect":
			var effs []Lit
			if len(val.List) == 0 && val.IsList {
				break
			}
			if err := parseEffect(val, &effs, a, &costSet); err != nil {
				return nil, err
			}
			a.Eff = append(a.Eff, effs...)
		default:
			return nil, errAt(key.Line, "action %s: unsupported field %s", a.Name, key.Atom)
		}
	}
	return a, nil
}

func parseEffect(n *SX, out *[]Lit, a *Action, costSet *bool) error {
	if n.IsList && n.Head() == "and" {
		for _, c := range n.List[1:] {
			if err := parseEffect(c, out, a, costSet); err != nil {
				return err
			}
		}
		return nil
	}
	if n.IsList && n.Head() == "increase" {
		if len(n.List) != 3 || n.List[1].String() != "(total-cost)" || n.List[2].IsList {
			return errAt(n.Line, "action %s: only (increase (total-cost) <number>) is supported", a.Name)
		}
		v, err := strconv.Atoi(n.List[2].Atom)
		if err != nil || v < 0 {
			return errAt(n.Line, "action %s: cost %q must be a non-negative integer", a.Name, n.List[2].Atom)
		}
		if *costSet {
			return errAt(n.Line, "action %s: two cost effects", a.Name)
		}
		*costSet = true
		a.Cost = v
		return nil
	}
	return parseLits(n, true, false, out, "effect of "+a.Name)
}

// check validates predicate use, arities, variable scoping and types against declarations.
func (d *Domain) check() error {
	for _, c := range d.Constants {
		if err := d.knownType(c.Type, 0); err != nil {
			return err
		}
	}
	for _, a := range d.Actions {
		vars := map[string]string{}
		for _, p := range a.Params {
			if err := d.knownType(p.Type, a.Line); err != nil {
				return err
			}
			vars[p.Name] = p.Type
		}
		consts := map[string]bool{}
		for _, c := range d.Constants {
			consts[c.Name] = true
		}
		for _, grp := range [][]Lit{a.Pre, a.Eff} {
			for _, l := range grp {
				if l.Pred != "=" {
					ar, ok := d.Predicates[l.Pred]
					if !ok {
						return errAt(a.Line, "action %s uses undeclared predicate %s", a.Name, l.Pred)
					}
					if len(ar) != len(l.Args) {
						return errAt(a.Line, "action %s: %s has %d args, predicate declared with %d", a.Name, l, len(l.Args), len(ar))
					}
				}
				for _, arg := range l.Args {
					if strings.HasPrefix(arg, "?") {
						if _, ok := vars[arg]; !ok {
							return errAt(a.Line, "action %s: variable %s is not a parameter", a.Name, arg)
						}
					} else if !consts[arg] {
						return errAt(a.Line, "action %s: %s is not a declared constant", a.Name, arg)
					}
				}
			}
		}
	}
	return nil
}

func (d *Domain) knownType(t string, line int) error {
	if t == "object" {
		return nil
	}
	if _, ok := d.Types[t]; !ok {
		return errAt(line, "unknown type %s", t)
	}
	return nil
}

func ParseProblem(src string) (*Problem, error) {
	nodes, err := ParseSexprs(src)
	if err != nil {
		return nil, err
	}
	if len(nodes) != 1 || nodes[0].Head() != "define" {
		return nil, errAt(1, "problem file must contain a single (define (problem ...) ...) form")
	}
	p := &Problem{}
	root := nodes[0]
	haveGoal := false
	for _, sec := range root.List[1:] {
		if !sec.IsList || len(sec.List) == 0 {
			return nil, errAt(sec.Line, "unexpected %s in problem", sec)
		}
		switch sec.Head() {
		case "problem":
			if len(sec.List) != 2 {
				return nil, errAt(sec.Line, "(problem NAME) expected")
			}
			p.Name = sec.List[1].Atom
		case ":domain":
			if len(sec.List) != 2 {
				return nil, errAt(sec.Line, "(:domain NAME) expected")
			}
			p.Domain = sec.List[1].Atom
		case ":requirements":
		case ":objects":
			ps, err := parseTyped(sec.List[1:], "objects")
			if err != nil {
				return nil, err
			}
			p.Objects = append(p.Objects, ps...)
		case ":init":
			p.InitLine = sec.Line
			for _, f := range sec.List[1:] {
				if f.IsList && f.Head() == "=" { // (= (total-cost) 0)
					continue
				}
				var ls []Lit
				if err := parseLits(f, false, false, &ls, "init"); err != nil {
					return nil, err
				}
				p.Init = append(p.Init, ls...)
			}
		case ":goal":
			if len(sec.List) != 2 {
				return nil, errAt(sec.Line, "(:goal FORMULA) expected")
			}
			if err := parseLits(sec.List[1], true, true, &p.Goal, "goal"); err != nil {
				return nil, err
			}
			haveGoal = true
		case ":metric":
			s := sec.String()
			if !strings.Contains(s, "minimize (total-cost)") {
				return nil, errAt(sec.Line, "only (:metric minimize (total-cost)) is supported")
			}
			p.Metric = true
		default:
			return nil, errAt(sec.Line, "unsupported problem section %s", sec.Head())
		}
	}
	if !haveGoal {
		return nil, errAt(root.Line, "problem has no :goal")
	}
	return p, nil
}

// CheckProblem validates a problem against its domain (types, arities, undeclared objects).
func CheckProblem(d *Domain, p *Problem) error {
	objType := map[string]string{}
	for _, c := range d.Constants {
		objType[c.Name] = c.Type
	}
	for _, o := range p.Objects {
		if _, dup := objType[o.Name]; dup {
			return fmt.Errorf("object %s declared twice (or clashes with a domain constant)", o.Name)
		}
		if err := d.knownType(o.Type, 0); err != nil {
			return err
		}
		objType[o.Name] = o.Type
	}
	check := func(grp []Lit, where string) error {
		for _, l := range grp {
			if l.Pred == "=" {
				for _, a := range l.Args {
					if _, ok := objType[a]; !ok {
						return fmt.Errorf("%s: unknown object %s", where, a)
					}
				}
				continue
			}
			tys, ok := d.Predicates[l.Pred]
			if !ok {
				return fmt.Errorf("%s: undeclared predicate %s", where, l.Pred)
			}
			if len(tys) != len(l.Args) {
				return fmt.Errorf("%s: %s has %d args, expected %d", where, l, len(l.Args), len(tys))
			}
			for i, a := range l.Args {
				ot, ok := objType[a]
				if !ok {
					return fmt.Errorf("%s: unknown object %s in %s", where, a, l)
				}
				if !d.IsSubtype(ot, tys[i]) {
					return fmt.Errorf("%s: object %s has type %s but %s expects %s (in %s)", where, a, ot, l.Pred, tys[i], l)
				}
			}
		}
		return nil
	}
	if err := check(p.Init, "init"); err != nil {
		return err
	}
	return check(p.Goal, "goal")
}

func sortedKeys[V any](m map[string]V) []string {
	ks := make([]string, 0, len(m))
	for k := range m {
		ks = append(ks, k)
	}
	sort.Strings(ks)
	return ks
}
