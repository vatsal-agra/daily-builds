package main

import (
	"fmt"
	"strconv"
	"strings"
)

// PlanStep is one parsed line of a plan file.
type PlanStep struct {
	Name string
	Args []string
	Line int
}

// ParsePlan reads "(action a b)" lines; accepts "N: (action ...)" and "; comments".
func ParsePlan(src string) ([]PlanStep, error) {
	var steps []PlanStep
	for i, raw := range strings.Split(src, "\n") {
		line := raw
		if j := strings.IndexByte(line, ';'); j >= 0 {
			line = line[:j]
		}
		line = strings.TrimSpace(strings.ToLower(line))
		if strings.HasSuffix(line, "]") { // temporal-style "[duration]" suffix
			if j := strings.LastIndex(line, "["); j > 0 {
				line = strings.TrimSpace(line[:j])
			}
		}
		if line == "" {
			continue
		}
		if j := strings.Index(line, ":"); j >= 0 && j < strings.IndexByte(line+"(", '(') {
			if _, err := strconv.ParseFloat(strings.TrimSpace(line[:j]), 64); err == nil {
				line = strings.TrimSpace(line[j+1:])
			}
		}
		if !strings.HasPrefix(line, "(") || !strings.HasSuffix(line, ")") || strings.Count(line, "(") != 1 || strings.Count(line, ")") != 1 {
			return nil, fmt.Errorf("plan line %d: expected \"(action arg ...)\", got %q", i+1, strings.TrimSpace(raw))
		}
		f := strings.Fields(line[1 : len(line)-1])
		if len(f) == 0 {
			return nil, fmt.Errorf("plan line %d: empty action", i+1)
		}
		steps = append(steps, PlanStep{Name: f[0], Args: f[1:], Line: i + 1})
	}
	return steps, nil
}

type ValidationReport struct {
	Valid     bool
	Steps     int
	Cost      int
	FailStep  int // 1-based, 0 if none
	Reason    string
	GoalUnmet []string
}

// Validate simulates the plan on the *lifted* domain with a plain set-of-atoms state.
// It shares no code with the grounder or the search, so it is an independent check.
func Validate(d *Domain, p *Problem, steps []PlanStep) *ValidationReport {
	rep := &ValidationReport{Steps: len(steps)}
	objType := map[string]string{}
	for _, c := range d.Constants {
		objType[c.Name] = c.Type
	}
	for _, o := range p.Objects {
		objType[o.Name] = o.Type
	}
	state := map[string]bool{}
	atom := func(pred string, args []string) string { return pred + " " + strings.Join(args, " ") }
	for _, l := range p.Init {
		state[atom(l.Pred, l.Args)] = true
	}
	useCost := d.UsesCosts && p.Metric
	fail := func(i int, f string, a ...any) *ValidationReport {
		rep.FailStep, rep.Reason = i+1, fmt.Sprintf(f, a...)
		return rep
	}
	for i, st := range steps {
		var act *Action
		for _, a := range d.Actions {
			if a.Name == st.Name {
				act = a
			}
		}
		if act == nil {
			return fail(i, "step %d (line %d): unknown action %q", i+1, st.Line, st.Name)
		}
		if len(st.Args) != len(act.Params) {
			return fail(i, "step %d: action %s takes %d arguments, plan gives %d", i+1, act.Name, len(act.Params), len(st.Args))
		}
		bind := map[string]string{}
		for j, pr := range act.Params {
			ty, ok := objType[st.Args[j]]
			if !ok {
				return fail(i, "step %d: unknown object %q", i+1, st.Args[j])
			}
			if !d.IsSubtype(ty, pr.Type) {
				return fail(i, "step %d: object %s has type %s, parameter %s of %s needs %s", i+1, st.Args[j], ty, pr.Name, act.Name, pr.Type)
			}
			bind[pr.Name] = st.Args[j]
		}
		sub := func(l Lit) []string {
			out := make([]string, len(l.Args))
			for j, a := range l.Args {
				if v, ok := bind[a]; ok {
					out[j] = v
				} else {
					out[j] = a
				}
			}
			return out
		}
		for _, l := range act.Pre {
			args := sub(l)
			var holds bool
			if l.Pred == "=" {
				holds = args[0] == args[1]
			} else {
				holds = state[atom(l.Pred, args)]
			}
			if holds == l.Neg {
				what := "is false"
				if l.Neg {
					what = "is true but must be false"
				}
				shown := Lit{Pred: l.Pred, Args: args}
				return fail(i, "step %d %s: precondition %s %s", i+1, stepName(st), shown, what)
			}
		}
		for _, l := range act.Eff {
			if l.Neg {
				delete(state, atom(l.Pred, sub(l)))
			}
		}
		for _, l := range act.Eff {
			if !l.Neg {
				state[atom(l.Pred, sub(l))] = true
			}
		}
		if useCost {
			rep.Cost += act.Cost
		} else {
			rep.Cost++
		}
	}
	for _, l := range p.Goal {
		var holds bool
		if l.Pred == "=" {
			holds = l.Args[0] == l.Args[1]
		} else {
			holds = state[atom(l.Pred, l.Args)]
		}
		if holds == l.Neg {
			rep.GoalUnmet = append(rep.GoalUnmet, l.String())
		}
	}
	if len(rep.GoalUnmet) > 0 {
		rep.Reason = "plan executes but goal not satisfied: " + strings.Join(rep.GoalUnmet, ", ")
		return rep
	}
	rep.Valid = true
	return rep
}

func stepName(s PlanStep) string { return "(" + s.Name + " " + strings.Join(s.Args, " ") + ")" }
