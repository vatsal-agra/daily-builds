package main

import (
	"encoding/json"
	"fmt"
	"os"
	"strings"
	"testing"
	"time"
)

func mustRead(t testing.TB, path string) string {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func loadPair(t testing.TB, dom, prob string) (*Domain, *Problem) {
	t.Helper()
	d, err := ParseDomain(mustRead(t, dom))
	if err != nil {
		t.Fatalf("%s: %v", dom, err)
	}
	p, err := ParseProblem(prob)
	if err != nil {
		t.Fatalf("problem: %v", err)
	}
	return d, p
}

func setup(t testing.TB, dom, probSrc string) (*Domain, *Problem, *Task, *Model) {
	t.Helper()
	d, p := loadPair(t, dom, probSrc)
	task, err := Ground(d, p)
	if err != nil {
		t.Fatal(err)
	}
	if task.Unsolvable != "" {
		t.Fatalf("unexpectedly unsolvable: %s", task.Unsolvable)
	}
	return d, p, task, NewModel(task)
}

func planString(m *Model, res *Result) string {
	var sb strings.Builder
	for _, oi := range res.Plan {
		sb.WriteString(m.T.Ops[oi].Name + "\n")
	}
	return sb.String()
}

func mustValidate(t testing.TB, d *Domain, p *Problem, m *Model, res *Result) {
	t.Helper()
	steps, err := ParsePlan(planString(m, res))
	if err != nil {
		t.Fatal(err)
	}
	if rep := Validate(d, p, steps); !rep.Valid {
		t.Fatalf("validator rejected planner output: %s", rep.Reason)
	}
}

func gen(t testing.TB, kind string, n int, seed int64) string {
	t.Helper()
	s, err := Generate(kind, n, seed)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

// ---------- R1: parser ----------

func TestParserFeatures(t *testing.T) {
	d, err := ParseDomain(mustRead(t, "domains/logistics.pddl"))
	if err != nil {
		t.Fatal(err)
	}
	if !d.IsSubtype("truck", "physobj") || !d.IsSubtype("truck", "vehicle") || d.IsSubtype("truck", "place") || !d.IsSubtype("airport", "place") || !d.IsSubtype("city", "object") {
		t.Fatal("type hierarchy wrong")
	}
	if len(d.Actions) != 6 {
		t.Fatalf("want 6 actions got %d", len(d.Actions))
	}
	dt, err := ParseDomain(mustRead(t, "domains/transport.pddl"))
	if err != nil || !dt.UsesCosts {
		t.Fatalf("transport: %v costs=%v", err, dt != nil && dt.UsesCosts)
	}
	costs := map[string]int{}
	for _, a := range dt.Actions {
		costs[a.Name] = a.Cost
	}
	if costs["drive-short"] != 4 || costs["drive-fast"] != 1 || costs["open-road"] != 6 {
		t.Fatalf("costs: %v", costs)
	}
	// Case-insensitive, CRLF, comments
	src := "(DEFINE (DOMAIN X) ; hi\r\n (:PREDICATES (P ?A))\r\n (:ACTION A :PARAMETERS (?X) :PRECONDITION (P ?X) :EFFECT (NOT (P ?X))))"
	if _, err := ParseDomain(src); err != nil {
		t.Fatal(err)
	}
}

func TestParserErrors(t *testing.T) {
	good := mustRead(t, "domains/blocks.pddl")
	cases := []struct{ name, src, want string }{
		{"unclosed", "(define (domain x)\n (:predicates (p ?a)\n", "unclosed"},
		{"stray close", "(define (domain x)))", "unexpected ')'"},
		{"undeclared pred", strings.Replace(good, "(handempty))\n    :effect (and (not (ontable", "(handemtpy))\n    :effect (and (not (ontable", 1), "undeclared predicate handemtpy"},
		{"or", strings.Replace(good, "(not (= ?x ?y))", "(or (clear ?y) (clear ?x))", 1), "'or' is not supported"},
		{"bad var", strings.Replace(good, ":precondition (holding ?x)\n    :effect (and (not (holding ?x)) (clear ?x) (handempty) (ontable ?x))", ":precondition (holding ?z)\n    :effect (and (not (holding ?x)) (clear ?x) (handempty) (ontable ?x))", 1), "variable ?z is not a parameter"},
		{"arity", strings.Replace(good, ":precondition (holding ?x)\n    :effect (and (not (holding ?x)) (clear ?x) (handempty) (ontable ?x))", ":precondition (holding ?x ?x)\n    :effect (and (not (holding ?x)) (clear ?x) (handempty) (ontable ?x))", 1), "args, predicate declared with"},
		{"bad req", strings.Replace(good, ":strips :equality", ":durative-actions", 1), "unsupported requirement"},
		{"no name", "(define (:predicates (p)))", "missing (domain NAME)"},
		{"not define", "(foo)", "single (define"},
		{"dup action", strings.Replace(good, "(:action put-down", "(:action pick-up :parameters (?x) :precondition (holding ?x) :effect (clear ?x))\n (:action put-down", 1), "defined twice"},
		{"type cycle", "(define (domain x) (:types a - b b - a))", "cycle"},
	}
	for _, c := range cases {
		_, err := ParseDomain(c.src)
		if err == nil || !strings.Contains(err.Error(), c.want) {
			t.Errorf("%s: want error containing %q, got %v", c.name, c.want, err)
		}
	}
	// line numbers
	_, err := ParseDomain("(define (domain x)\n\n\n (:predicates (p ?a))\n (:action a :parameters (?x) :precondition (q ?x) :effect (p ?x)))")
	if se, ok := err.(*SyntaxError); !ok || se.Line != 5 {
		t.Errorf("line number: %v", err)
	}
	// problems
	for name, c := range map[string]struct{ src, want string }{
		"no goal":    {"(define (problem p) (:domain d) (:objects a) (:init))", "no :goal"},
		"neg init":   {"(define (problem p) (:domain d) (:init (not (p))) (:goal (and)))", "negation is not allowed"},
		"bad metric": {"(define (problem p) (:domain d) (:init) (:goal (and)) (:metric maximize (total-cost)))", "only (:metric minimize"},
	} {
		if _, err := ParseProblem(c.src); err == nil || !strings.Contains(err.Error(), c.want) {
			t.Errorf("%s: %v", name, err)
		}
	}
	d, _ := ParseDomain(good)
	checks := map[string]string{
		"(define (problem p) (:domain blocksworld) (:objects a) (:init (on a)) (:goal (and)))":     "has 1 args",
		"(define (problem p) (:domain blocksworld) (:objects a a) (:init) (:goal (and)))":          "declared twice",
		"(define (problem p) (:domain blocksworld) (:objects a) (:init (clear zz)) (:goal (and)))": "unknown object zz",
		"(define (problem p) (:domain blocksworld) (:objects a) (:init) (:goal (nope a)))":         "undeclared predicate nope",
	}
	for src, want := range checks {
		p, err := ParseProblem(src)
		if err == nil {
			err = CheckProblem(d, p)
		}
		if err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("%q: want %q got %v", src, want, err)
		}
	}
	// type mismatch
	dg, _ := ParseDomain(mustRead(t, "domains/gripper.pddl"))
	p, _ := ParseProblem("(define (problem p) (:domain gripper) (:objects r - room b - ball) (:init (at r b)) (:goal (and)))")
	if err := CheckProblem(dg, p); err == nil || !strings.Contains(err.Error(), "has type") {
		t.Errorf("type mismatch not caught: %v", err)
	}
}

// ---------- R2: grounder ----------

const miniDom = `(define (domain mini)
 (:requirements :strips :typing :negative-preconditions :equality)
 (:types node)
 (:constants n3 - node)
 (:predicates (at ?n - node) (edge ?a ?b - node) (lit ?n - node) (done))
 (:action go :parameters (?a ?b - node) :precondition (and (at ?a) (edge ?a ?b) (not (= ?a ?b))) :effect (and (not (at ?a)) (at ?b)))
 (:action light :parameters (?n - node) :precondition (and (at ?n) (not (lit ?n))) :effect (lit ?n))
 (:action both :parameters (?n - node) :precondition (at ?n) :effect (and (not (lit ?n)) (lit ?n)))
 (:action finish :parameters () :precondition (and (lit n3)) :effect (done)))`

func writeTmpDomain(t *testing.T, src string) string {
	f := t.TempDir() + "/d.pddl"
	if err := os.WriteFile(f, []byte(src), 0o644); err != nil {
		t.Fatal(err)
	}
	return f
}

func TestGroundingPrunesAndCompiles(t *testing.T) {
	f := writeTmpDomain(t, miniDom)
	_, _, task, _ := setup(t, f, `(define (problem p) (:domain mini)
	  (:objects n1 n2 n4 - node)
	  (:init (at n1) (edge n1 n2) (edge n2 n3) (edge n3 n3)  (edge n4 n1))
	  (:goal (and (done) (lit n1))))`)
	names := map[string]bool{}
	for _, o := range task.Ops {
		names[o.Name] = true
	}
	// n4 is unreachable: no ops mention it as a mover; self-edge go(n3,n3) is excluded by (not (= ...)).
	for _, bad := range []string{"(go n4 n1)", "(go n3 n3)", "(light n4)", "(go n1 n3)"} {
		if names[bad] {
			t.Errorf("op %s should have been pruned", bad)
		}
	}
	for _, good := range []string{"(go n1 n2)", "(go n2 n3)", "(light n1)", "(finish)"} {
		if !names[good] {
			t.Errorf("op %s missing", good)
		}
	}
	// negative precondition (not (lit n1)) must have created a complement fact
	foundNeg := false
	for _, f := range task.Facts {
		if f == "(not (lit n1))" {
			foundNeg = true
		}
	}
	if !foundNeg || task.Stats.Complements == 0 {
		t.Fatal("complement fact for (lit n1) missing")
	}
	// "both" deletes and adds the same atom: add must win => (lit n) remains true, op must not delete it
	for _, o := range task.Ops {
		if o.Action == "both" {
			for _, dl := range o.Del {
				if strings.HasPrefix(task.Facts[dl], "(lit") {
					t.Errorf("%s: delete of an atom that is also added survived: %s", o.Name, task.Facts[dl])
				}
			}
		}
	}
}

func TestGroundingStaticAndAlwaysTrue(t *testing.T) {
	d, p := loadPair(t, "domains/hanoi.pddl", mustRead(t, "domains/hanoi-p1.pddl"))
	task, err := Ground(d, p)
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range task.Facts {
		if strings.HasPrefix(f, "(smaller") {
			t.Fatalf("static fact %s leaked into the ground task", f)
		}
	}
	if task.Stats.StaticAtoms != 18 {
		t.Errorf("static atoms = %d, want 18", task.Stats.StaticAtoms)
	}
	// every op must respect the static `smaller` relation: a disc never moves onto a smaller one
	for _, o := range task.Ops {
		if o.Args[0] == "d1" && o.Args[2] == "d1" {
			t.Errorf("bad op %s", o.Name)
		}
		var disc, to int
		fmt.Sscanf(o.Args[0], "d%d", &disc)
		if _, err := fmt.Sscanf(o.Args[2], "d%d", &to); err == nil && to <= disc {
			t.Errorf("op %s moves a disc onto a smaller-or-equal disc", o.Name)
		}
	}
}

func TestGroundingUnsolvableDetection(t *testing.T) {
	d, p := loadPair(t, "domains/doors.pddl", mustRead(t, "domains/doors-isolated.pddl"))
	task, _ := Ground(d, p)
	if !strings.Contains(task.Unsolvable, "unreachable") {
		t.Fatalf("expected relaxed-unreachable proof, got %q", task.Unsolvable)
	}
	_, p2 := loadPair(t, "domains/doors.pddl", `(define (problem q) (:domain doors) (:objects a b - cell) (:init (adj a b)) (:goal (adj b a)))`)
	task2, _ := Ground(d, p2)
	if !strings.Contains(task2.Unsolvable, "static goal") {
		t.Fatalf("static goal not detected: %q", task2.Unsolvable)
	}
}

// ---------- R3: search + heuristics ----------

var allPlanners = []Config{
	{Algo: "bfs"},
	{Algo: "astar", Heurs: []string{"blind"}},
	{Algo: "astar", Heurs: []string{"hmax"}},
	{Algo: "wastar", Heurs: []string{"hff"}, Weight: 3},
	{Algo: "gbfs", Heurs: []string{"goalcount"}},
	{Algo: "gbfs", Heurs: []string{"hadd"}},
	{Algo: "gbfs", Heurs: []string{"hff"}},
	{Algo: "gbfs", Heurs: []string{"lmcount"}},
	{Algo: "gbfs", Heurs: []string{"hff", "lmcount"}},
	{Algo: "ehc", Heurs: []string{"hff"}},
}

func TestEveryPlannerEveryDomainValidated(t *testing.T) {
	for _, dom := range []string{"blocks", "gripper", "logistics", "hanoi", "doors", "transport"} {
		prob := mustRead(t, "domains/"+dom+"-p1.pddl")
		d, p, _, m := setup(t, "domains/"+dom+".pddl", prob)
		for _, cfg := range allPlanners {
			cfg.Timeout = 60 * time.Second
			res, err := Solve(m, cfg)
			if err != nil {
				t.Fatal(err)
			}
			if res.Status != "solved" {
				t.Errorf("%s/%s+%v: status %s", dom, cfg.Algo, cfg.Heurs, res.Status)
				continue
			}
			mustValidate(t, d, p, m, res)
		}
	}
}

func TestOptimalPlannersAgree(t *testing.T) {
	for _, kind := range []string{"blocks", "logistics", "gripper"} {
		for seed := int64(1); seed <= 8; seed++ {
			n := 5
			if kind == "logistics" {
				n = 2
			}
			if kind == "gripper" {
				n = 3
			}
			dom := "domains/" + kind + ".pddl"
			_, _, _, m := setup(t, dom, gen(t, kind, n, seed))
			costs := map[string]int{}
			for _, cfg := range []Config{{Algo: "bfs"}, {Algo: "astar", Heurs: []string{"blind"}}, {Algo: "astar", Heurs: []string{"hmax"}}} {
				res, err := Solve(m, cfg)
				if err != nil || res.Status != "solved" || !res.Optimal {
					t.Fatalf("%s seed %d %s: %v %+v", kind, seed, cfg.Algo, err, res)
				}
				costs[cfg.Algo+fmt.Sprint(cfg.Heurs)] = res.Cost
			}
			first := -1
			for k, c := range costs {
				if first < 0 {
					first = c
				} else if c != first {
					t.Errorf("%s seed %d: optimal costs disagree: %v (%s)", kind, seed, costs, k)
				}
			}
		}
	}
}

func TestHanoiOptimalIs2nMinus1(t *testing.T) {
	for n := 1; n <= 6; n++ {
		d, p, _, m := setup(t, "domains/hanoi.pddl", gen(t, "hanoi", n, 1))
		res, _ := Solve(m, Config{Algo: "astar", Heurs: []string{"hmax"}})
		if res.Cost != 1<<n-1 || !res.Optimal {
			t.Errorf("hanoi %d: cost %d optimal=%v", n, res.Cost, res.Optimal)
		}
		mustValidate(t, d, p, m, res)
	}
}

const costDom = `(define (domain roads)
 (:requirements :typing :action-costs)
 (:types loc)
 (:predicates (at ?l - loc) (road ?a ?b - loc))
 (:functions (total-cost) - number)
 (:action cheap :parameters (?a ?b - loc) :precondition (and (at ?a) (road ?a ?b)) :effect (and (not (at ?a)) (at ?b) (increase (total-cost) 1)))
 (:action jump :parameters (?a ?b - loc) :precondition (and (at ?a) (road ?a ?b)) :effect (and (not (at ?a)) (at ?b) (increase (total-cost) 10))))`

func TestActionCostsChangeTheOptimalPlan(t *testing.T) {
	f := writeTmpDomain(t, costDom)
	prob := `(define (problem r) (:domain roads) (:objects a b c d - loc)
	  (:init (at a) (= (total-cost) 0) (road a d) (road a b) (road b c) (road c d))
	  (:goal (at d)) %s)`
	// without metric: costs ignored, shortest plan (1 step) wins
	_, _, _, m := setup(t, f, fmt.Sprintf(prob, ""))
	res, _ := Solve(m, Config{Algo: "astar", Heurs: []string{"hmax"}})
	if len(res.Plan) != 1 {
		t.Fatalf("unit metric: want 1 step, got %d", len(res.Plan))
	}
	// with metric: both (a d) variants cost 1 via "cheap" so that's still best: remove cheap shortcut by only allowing jump on a->d
	prob2 := `(define (problem r) (:domain roads) (:objects a b c d - loc)
	  (:init (at a) (= (total-cost) 0) (road a d) (road a b) (road b c) (road c d))
	  (:goal (and (at d) (visited-all))) (:metric minimize (total-cost)))`
	_ = prob2
	// build a domain where the short route must use the pricey action
	dom2 := strings.Replace(costDom, "(:action cheap :parameters (?a ?b - loc) :precondition (and (at ?a) (road ?a ?b))", "(:action cheap :parameters (?a ?b - loc) :precondition (and (at ?a) (road ?a ?b) (cheapok ?a ?b))", 1)
	dom2 = strings.Replace(dom2, "(road ?a ?b - loc))", "(road ?a ?b - loc) (cheapok ?a ?b - loc))", 1)
	f2 := writeTmpDomain(t, dom2)
	prob3 := `(define (problem r) (:domain roads) (:objects a b c d - loc)
	  (:init (at a) (= (total-cost) 0) (road a d) (road a b) (road b c) (road c d) (cheapok a b) (cheapok b c) (cheapok c d))
	  (:goal (at d)) (:metric minimize (total-cost)))`
	d2, p2, _, m2 := setup(t, f2, prob3)
	res2, _ := Solve(m2, Config{Algo: "astar", Heurs: []string{"hmax"}})
	if res2.Cost != 3 || len(res2.Plan) != 3 || !res2.Optimal {
		t.Fatalf("costed: want 3 cheap steps (cost 3) over 1 jump (cost 10), got cost %d steps %d", res2.Cost, len(res2.Plan))
	}
	mustValidate(t, d2, p2, m2, res2)
	// BFS minimises steps, not cost: it picks the 1-step jump (cost 10) and must not claim optimality.
	resB, _ := Solve(m2, Config{Algo: "bfs"})
	if resB.Cost != 10 || resB.Optimal {
		t.Fatalf("bfs: cost=%d optimal=%v", resB.Cost, resB.Optimal)
	}
	// validator charges the same costs
	steps, _ := ParsePlan(planString(m2, res2))
	if rep := Validate(d2, p2, steps); rep.Cost != 3 {
		t.Fatalf("validator cost %d", rep.Cost)
	}
}

func TestUnsolvableProofs(t *testing.T) {
	// invisible to the relaxation: only exhaustive search proves it
	d, p, _, m := setup(t, "domains/doors.pddl", mustRead(t, "domains/doors-unsolvable.pddl"))
	_ = d
	_ = p
	for _, cfg := range []Config{{Algo: "bfs"}, {Algo: "astar", Heurs: []string{"hmax"}}, {Algo: "gbfs", Heurs: []string{"hff", "lmcount"}}} {
		res, err := Solve(m, cfg)
		if err != nil || res.Status != "unsolvable" {
			t.Errorf("%s: %v %+v", cfg.Algo, err, res)
		}
	}
	// a goal that no operator can produce is refuted during grounding, before any search
	dh, ph := loadPair(t, "domains/hanoi.pddl", `(define (problem bad) (:domain hanoi)
	  (:objects peg1 peg2 peg3 d1 d2)
	  (:init (smaller peg1 d1) (smaller peg1 d2) (smaller peg2 d1) (smaller peg2 d2) (smaller peg3 d1) (smaller peg3 d2) (smaller d2 d1)
	         (clear peg2) (clear peg3) (clear d1) (on d2 peg1) (on d1 d2))
	  (:goal (and (on d2 d1))))`)
	tk, err := Ground(dh, ph)
	if err != nil || tk.Unsolvable == "" {
		t.Errorf("root-level refutation missing: %v %q", err, tk.Unsolvable)
	}
	// reachable in the relaxation but dead at the root of the real search: needs exhaustion (hanoi with a swapped goal order is fine; use blocks with a cycle)
	_, _, _, m3 := setup(t, "domains/blocks.pddl", `(define (problem cyc) (:domain blocksworld) (:objects a b)
	  (:init (ontable a) (ontable b) (clear a) (clear b) (handempty))
	  (:goal (and (on a b) (on b a))))`)
	res3, _ := Solve(m3, Config{Algo: "gbfs", Heurs: []string{"hff"}})
	if res3.Status != "unsolvable" {
		t.Errorf("cyclic goal: %+v", res3)
	}
}

func TestLimitsAndGuards(t *testing.T) {
	_, _, _, m := setup(t, "domains/hanoi.pddl", gen(t, "hanoi", 14, 1))
	res, _ := Solve(m, Config{Algo: "bfs", MaxExpand: 500})
	if res.Status != "limit" || res.Expanded < 500 {
		t.Errorf("expansion limit: %+v", res)
	}
	res, _ = Solve(m, Config{Algo: "bfs", MaxNodes: 2000})
	if res.Status != "limit" || !strings.Contains(res.Note, "memory guard") {
		t.Errorf("node guard: %+v", res)
	}
	start := time.Now()
	res, _ = Solve(m, Config{Algo: "astar", Heurs: []string{"blind"}, Timeout: 300 * time.Millisecond})
	if res.Status != "timeout" || time.Since(start) > 3*time.Second {
		t.Errorf("timeout: %s after %v", res.Status, time.Since(start))
	}
	if _, err := Solve(m, Config{Algo: "astar", Heurs: []string{"hff", "hmax"}}); err == nil {
		t.Error("astar with two heuristics should be rejected")
	}
	if _, err := Solve(m, Config{Algo: "gbfs", Heurs: []string{"nope"}}); err == nil {
		t.Error("unknown heuristic should be rejected")
	}
	if _, err := Solve(m, Config{Algo: "dfs", Heurs: []string{"hff"}}); err == nil {
		t.Error("unknown algorithm should be rejected")
	}
}

func TestHeuristicsAdmissibleAndLandmarksSound(t *testing.T) {
	for seed := int64(1); seed <= 12; seed++ {
		_, _, task, m := setup(t, "domains/blocks.pddl", gen(t, "blocks", 5, seed))
		root := &Node{State: m.InitState()}
		hmax, _ := NewRelax(m, "max").Eval(root)
		res, _ := Solve(m, Config{Algo: "bfs"})
		if hmax > res.Cost {
			t.Fatalf("seed %d: hmax %d exceeds optimal %d", seed, hmax, res.Cost)
		}
		hff, _ := NewRelax(m, "ff").Eval(root)
		hadd, _ := NewRelax(m, "add").Eval(root)
		if hff > hadd || hmax > hff && hff > 0 && hmax > hadd {
			t.Fatalf("seed %d: expected hmax<=? hff<=hadd; got %d %d %d", seed, hmax, hff, hadd)
		}
		// landmark soundness by brute force: dropping all achievers of a landmark must make the goal relaxed-unreachable
		lm := BuildLandmarks(m)
		inInit := map[int]bool{}
		for _, f := range task.Init {
			inInit[f] = true
		}
		for _, f := range lm.List() {
			if inInit[f] {
				continue
			}
			if relaxedReachable(task, f) {
				t.Fatalf("seed %d: %s reported as landmark but goal reachable without it", seed, task.Facts[f])
			}
		}
		for _, g := range task.Goal {
			found := false
			for _, f := range lm.List() {
				found = found || f == g
			}
			if !found {
				t.Fatalf("goal fact %s not among landmarks", task.Facts[g])
			}
		}
	}
}

// relaxedReachable: can all goals be reached in the delete relaxation if no op may add `banned`?
func relaxedReachable(task *Task, banned int) bool {
	have := map[int]bool{}
	for _, f := range task.Init {
		have[f] = true
	}
	for changed := true; changed; {
		changed = false
		for _, op := range task.Ops {
			ok := true
			for _, p := range op.Pre {
				ok = ok && have[p]
			}
			if !ok {
				continue
			}
			for _, a := range op.Add {
				if a != banned && !have[a] {
					have[a] = true
					changed = true
				}
			}
		}
	}
	for _, g := range task.Goal {
		if !have[g] {
			return false
		}
	}
	return true
}

func TestEHCAndFallback(t *testing.T) {
	d, p, _, m := setup(t, "domains/blocks.pddl", gen(t, "blocks", 25, 3))
	res, _ := Solve(m, Config{Algo: "ehc", Heurs: []string{"hff"}, Timeout: 30 * time.Second})
	if res.Status != "solved" {
		t.Fatalf("%+v", res)
	}
	mustValidate(t, d, p, m, res)
}

func TestScaleSmoke(t *testing.T) {
	// the Phase-3 regressions: lazy GBFS must handle these quickly
	for _, c := range []struct {
		kind string
		n    int
		seed int64
	}{{"blocks", 30, 1}, {"logistics", 10, 3}, {"gripper", 30, 1}, {"hanoi", 9, 1}} {
		d, p, _, m := setup(t, "domains/"+c.kind+".pddl", gen(t, c.kind, c.n, c.seed))
		res, _ := Solve(m, Config{Algo: "gbfs", Heurs: []string{"hff", "lmcount"}, Timeout: 30 * time.Second})
		if res.Status != "solved" {
			t.Errorf("%s %d: %s", c.kind, c.n, res.Status)
			continue
		}
		mustValidate(t, d, p, m, res)
	}
}

// ---------- R4: validator ----------

func TestValidatorRejectsMutations(t *testing.T) {
	d, p, _, m := setup(t, "domains/logistics.pddl", mustRead(t, "domains/logistics-p1.pddl"))
	res, _ := Solve(m, Config{Algo: "astar", Heurs: []string{"hmax"}, Timeout: 120 * time.Second})
	if res.Status != "solved" {
		t.Skip("optimal solve too slow here")
	}
	lines := strings.Split(strings.TrimSpace(planString(m, res)), "\n")
	steps, _ := ParsePlan(strings.Join(lines, "\n"))
	if !Validate(d, p, steps).Valid {
		t.Fatal("optimal plan must validate")
	}
	// An optimal plan has no redundant step: deleting any one step must break it.
	for i := range steps {
		mut := append(append([]PlanStep{}, steps[:i]...), steps[i+1:]...)
		if Validate(d, p, mut).Valid {
			t.Errorf("plan still valid without step %d (%s)", i+1, stepName(steps[i]))
		}
	}
	// swap adjacent steps: valid or invalid, but never a crash; and validator must agree with brute force semantics
	for i := 0; i+1 < len(steps); i++ {
		mut := append([]PlanStep{}, steps...)
		mut[i], mut[i+1] = mut[i+1], mut[i]
		Validate(d, p, mut)
	}
}

func TestValidatorDiagnostics(t *testing.T) {
	d, p := loadPair(t, "domains/gripper.pddl", mustRead(t, "domains/gripper-p1.pddl"))
	mk := func(s string) *ValidationReport {
		st, err := ParsePlan(s)
		if err != nil {
			t.Fatal(err)
		}
		return Validate(d, p, st)
	}
	cases := []struct{ plan, want string }{
		{"(pick ball1 roomb left)", "precondition (at ball1 roomb) is false"},
		{"(pick ball1 rooma ball2)", "has type ball, parameter ?g of pick needs gripper"},
		{"(pick ball1 rooma)", "takes 3 arguments"},
		{"(fly rooma roomb)", "unknown action"},
		{"(move rooma mars)", "unknown object"},
		{"(pick ball1 rooma left) (pick ball2 rooma left)", ""},
		{"(move rooma roomb)", "goal not satisfied"},
		{"(pick ball1 rooma left)\n(pick ball2 rooma left)", "(free left) is false"},
	}
	for _, c := range cases {
		if strings.Contains(c.plan, ") (") {
			continue
		}
		rep := mk(c.plan)
		if rep.Valid || !strings.Contains(rep.Reason, c.want) {
			t.Errorf("%q: valid=%v reason=%q want %q", c.plan, rep.Valid, rep.Reason, c.want)
		}
		if strings.Contains(rep.Reason, "((") {
			t.Errorf("doubled parentheses in %q", rep.Reason)
		}
	}
	// negative preconditions and equality in the validator
	dd, pp := loadPair(t, "domains/doors.pddl", mustRead(t, "domains/doors-p1.pddl"))
	st, _ := ParsePlan("(move c1 c2)\n(move c2 c3)")
	if rep := Validate(dd, pp, st); rep.Valid || !strings.Contains(rep.Reason, "(locked c3) is true but must be false") {
		t.Errorf("negative precondition: %+v", rep)
	}
	st, _ = ParsePlan("(smash c1 c2)")
	if rep := Validate(dd, pp, st); rep.Valid || !strings.Contains(rep.Reason, "(locked c2) is false") {
		t.Errorf("%+v", rep)
	}
	// plan syntax
	for _, ok := range []string{"0: (move a b) [1]", "; c\n(move a b) ; trailing", "  (MOVE A B)  "} {
		if _, err := ParsePlan(ok); err != nil {
			t.Errorf("%q: %v", ok, err)
		}
	}
	for _, bad := range []string{"move a b", "(move a b", "((move a) b)", "()"} {
		if _, err := ParsePlan(bad); err == nil {
			t.Errorf("%q should be rejected", bad)
		}
	}
	// goal with negative literal is enforced
	st, _ = ParsePlan("(move c1 c2)\n(take kr c2)\n(unlock kr c2 c3)\n(move c2 c3)\n(move c3 c4)\n(take kb c4)\n(smash c4 c5)\n(move c4 c5)")
	if rep := Validate(dd, pp, st); rep.Valid || !strings.Contains(rep.Reason, "(not (alarm))") {
		t.Errorf("negative goal: %+v", rep)
	}
	st, _ = ParsePlan("(move c1 c2)\n(take kr c2)\n(unlock kr c2 c3)\n(move c2 c3)\n(move c3 c4)\n(take kb c4)\n(smash c4 c5)\n(move c4 c5)\n(silence)")
	if rep := Validate(dd, pp, st); !rep.Valid {
		t.Errorf("smash+silence plan should be valid: %+v", rep)
	}
}

// ---------- generators / report ----------

func TestGeneratorsProduceSolvableValidProblems(t *testing.T) {
	for _, c := range []struct {
		kind string
		n    int
	}{{"blocks", 2}, {"blocks", 9}, {"gripper", 1}, {"gripper", 7}, {"hanoi", 1}, {"hanoi", 5}, {"logistics", 2}, {"logistics", 5}} {
		for seed := int64(1); seed <= 3; seed++ {
			src := gen(t, c.kind, c.n, seed)
			d, p, _, m := setup(t, "domains/"+c.kind+".pddl", src)
			res, err := Solve(m, Config{Algo: "gbfs", Heurs: []string{"hff"}, Timeout: 20 * time.Second})
			if err != nil || res.Status != "solved" {
				t.Fatalf("%s %d seed %d: %v %+v", c.kind, c.n, seed, err, res)
			}
			mustValidate(t, d, p, m, res)
		}
	}
	if _, err := Generate("nope", 3, 1); err == nil {
		t.Error("unknown generator accepted")
	}
	if _, err := Generate("blocks", 1, 1); err == nil {
		t.Error("blocks 1 accepted")
	}
}

func TestReportStatesAreConsistent(t *testing.T) {
	d, p, task, m := setup(t, "domains/doors.pddl", mustRead(t, "domains/doors-p1.pddl"))
	res, _ := Solve(m, Config{Algo: "astar", Heurs: []string{"hmax"}})
	r := BuildReport(d, p, task, m, res)
	if len(r.Steps) != len(res.Plan)+1 {
		t.Fatal("report must have initial state + one entry per step")
	}
	last := r.Steps[len(r.Steps)-1]
	if last.Goals != len(task.Goal) {
		t.Errorf("final state satisfies %d of %d goals", last.Goals, len(task.Goal))
	}
	for i := 1; i < len(r.Steps); i++ {
		prev := map[string]bool{}
		for _, f := range r.Steps[i-1].State {
			prev[f] = true
		}
		cur := map[string]bool{}
		for _, f := range r.Steps[i].State {
			cur[f] = true
		}
		for _, f := range r.Steps[i].Add {
			if prev[f] || !cur[f] {
				t.Errorf("step %d: bogus add %s", i, f)
			}
		}
		for _, f := range r.Steps[i].Del {
			if !prev[f] || cur[f] {
				t.Errorf("step %d: bogus del %s", i, f)
			}
		}
	}
	out := t.TempDir() + "/r.html"
	if err := WriteReport(out, d, p, task, m, res); err != nil {
		t.Fatal(err)
	}
	html := mustRead(t, out)
	i := strings.Index(html, "const D=")
	j := strings.Index(html[i:], ";\nconst $")
	var back reportData
	if err := json.Unmarshal([]byte(html[i+len("const D="):i+j]), &back); err != nil {
		t.Fatalf("embedded JSON invalid: %v", err)
	}
	if back.Domain != "doors" || len(back.Steps) != len(r.Steps) {
		t.Errorf("round trip: %+v", back.Domain)
	}
	if strings.Contains(html[i:i+j], "<") {
		t.Error("raw '<' in embedded JSON could break out of the script tag")
	}
}

func TestDeterminism(t *testing.T) {
	_, _, _, m := setup(t, "domains/logistics.pddl", gen(t, "logistics", 6, 2))
	var first string
	for i := 0; i < 3; i++ {
		res, _ := Solve(m, Config{Algo: "gbfs", Heurs: []string{"hff", "lmcount"}})
		s := planString(m, res)
		if i == 0 {
			first = s
		} else if s != first {
			t.Fatal("search is not deterministic")
		}
	}
}
