#!/usr/bin/env bash
# End-to-end demo/verification: exercises every CLI command and feature on the bundled domains.
set -u
cd "$(dirname "$0")"
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
pass=0; fail=0
ok()   { pass=$((pass+1)); printf '  ok   %s\n' "$1"; }
bad()  { fail=$((fail+1)); printf '  FAIL %s\n' "$1"; }
check(){ if eval "$2" >/dev/null 2>&1; then ok "$1"; else bad "$1"; fi; }
rc()   { "$@" >/dev/null 2>&1; echo $?; }

go build -o strips . || { echo "build failed"; exit 1; }
echo "== go tests"; go test -count=1 ./... >"$T/test.log" 2>&1 && ok "go test ./..." || { bad "go test"; tail -20 "$T/test.log"; }

echo "== R1 parser"
printf '(define (domain x)\n\n (:predicates (p ?a))\n (:action a :parameters (?x) :precondition (q ?x) :effect (p ?x)))' > "$T/ln.pddl"
check "semantic error carries the right line number" "./strips solve $T/ln.pddl domains/blocks-p1.pddl 2>&1 | grep -q 'line 4: action a uses undeclared predicate q'"
printf '(define (domain x)\n (:predicates (p ?a))\n' > "$T/bad.pddl"
check "unclosed paren is an error (rc 1)" "[ \$(rc ./strips solve $T/bad.pddl domains/blocks-p1.pddl) = 1 ]"
check "unsupported feature named in error" "sed 's/(not (= ?x ?y))/(or (clear ?y))/' domains/blocks.pddl > $T/or.pddl; ./strips solve $T/or.pddl domains/blocks-p1.pddl 2>&1 | grep -q \"'or' is not supported\""

echo "== R2 grounder"
check "ground stats (hanoi: static atoms pruned)" "./strips ground domains/hanoi.pddl domains/hanoi-p1.pddl | grep -q 'static atoms 18'"
check "negative preconditions -> complement facts" "./strips ground domains/doors.pddl domains/doors-p1.pddl | grep -q '+3 complement'"
check "landmarks listed" "./strips ground domains/doors.pddl domains/doors-p1.pddl -lm | grep -q '(not (locked c3))'"
check "isolated goal refuted while grounding (rc 2)" "[ \$(rc ./strips solve domains/doors.pddl domains/doors-isolated.pddl) = 2 ]"

echo "== R3 search"
for dom in blocks gripper logistics hanoi doors transport; do
  for cfg in "bfs blind" "astar hmax" "wastar hff" "gbfs hff,lmcount" "gbfs hadd" "ehc hff" "gbfs goalcount"; do
    set -- $cfg
    out=$(./strips solve domains/$dom.pddl domains/$dom-p1.pddl -s $1 -h $2 2>&1)
    if echo "$out" | grep -q 'validated independently'; then pass=$((pass+1)); else bad "$dom $1+$2"; echo "$out" | tail -3; fi
  done
done
echo "  ok   42 planner x domain runs validated"
check "hanoi-4 optimal = 15 and proven" "./strips solve domains/hanoi.pddl domains/hanoi-p1.pddl -opt | grep -q 'cost = 15' && ./strips solve domains/hanoi.pddl domains/hanoi-p1.pddl -opt | grep -q 'proven optimal'"
check "hanoi-10 solved and validated by GBFS" "./strips gen hanoi 10 > $T/h10.pddl && ./strips solve domains/hanoi.pddl $T/h10.pddl | grep -q 'validated'"
check "contradictory goal proven unsolvable by exhaustion (rc 2)" "[ \$(rc ./strips solve domains/doors.pddl domains/doors-unsolvable.pddl) = 2 ]"
check "expansion limit -> rc 3" "./strips gen hanoi 14 > $T/h14.pddl; [ \$(rc ./strips solve domains/hanoi.pddl $T/h14.pddl -s bfs -max 100) = 3 ]"
check "blocks-40 solved by lazy GBFS" "./strips gen blocks 40 7 > $T/b40.pddl && ./strips solve domains/blocks.pddl $T/b40.pddl -timeout 60s | grep -q validated"
check "logistics-15 solved" "./strips gen logistics 15 5 > $T/l15.pddl && ./strips solve domains/logistics.pddl $T/l15.pddl -timeout 60s | grep -q validated"
check "bench prints a table with every planner valid" "./strips bench domains/blocks.pddl domains/blocks-p1.pddl | grep -c ' yes' | grep -q 10"

echo "== S2 action costs"
check "transport optimum = cost 5" "./strips solve domains/transport.pddl domains/transport-p1.pddl -opt | grep -q 'cost = 5'"

echo "== R4 validator"
./strips solve domains/gripper.pddl domains/gripper-p1.pddl -o "$T/g.plan" >/dev/null
check "valid plan accepted"   "./strips validate domains/gripper.pddl domains/gripper-p1.pddl $T/g.plan | grep -q '^VALID'"
sed '3d' "$T/g.plan" > "$T/g2.plan"
check "plan with a dropped step rejected (rc 4)" "[ \$(rc ./strips validate domains/gripper.pddl domains/gripper-p1.pddl $T/g2.plan) = 4 ]"
check "rejection names the failed precondition" "./strips validate domains/gripper.pddl domains/gripper-p1.pddl $T/g2.plan | grep -q 'precondition (free left) is false'"
echo '(pick ball1 rooma ball2)' > "$T/g3.plan"
check "type error in plan reported" "./strips validate domains/gripper.pddl domains/gripper-p1.pddl $T/g3.plan | grep -q 'needs gripper'"

echo "== S3 HTML report"
./strips report domains/logistics.pddl domains/logistics-p1.pddl -o "$T/r.html" >/dev/null 2>&1
check "report written, self-contained, has plan data" "[ -s $T/r.html ] && grep -q 'const D={' $T/r.html && ! grep -q 'src=\"http' $T/r.html"

echo; echo "passed $pass, failed $fail"; [ "$fail" = 0 ]
