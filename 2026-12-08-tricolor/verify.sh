#!/usr/bin/env bash
# End-to-end verification of every Tricolor feature. Exits non-zero on the first failure.
set -u
cd "$(dirname "$0")"
cargo build --release -q 2>&1 | grep -E "^(warning|error)" && exit 1
B=target/release/tricolor
pass=0; fail=0
check() { # name, command...
  local name=$1; shift
  if out=$("$@" 2>&1); then echo "  ok   $name"; pass=$((pass+1)); else echo "  FAIL $name"; echo "$out" | tail -5; fail=$((fail+1)); fi
}
expect_fail() { # name, pattern, command...
  local name=$1 pat=$2; shift 2
  out=$("$@" 2>&1); rc=$?
  if [ $rc -ne 0 ] && echo "$out" | grep -q -- "$pat"; then echo "  ok   $name"; pass=$((pass+1)); else echo "  FAIL $name (rc=$rc)"; echo "$out" | tail -3; fail=$((fail+1)); fi
}
echo "R1 mutator machine + oracle"
for w in lists trees ring graph; do check "workload $w, all collectors == oracle" $B run -w $w -n 150 --verify 211 --compare 500; done
$B gen trees -n 5 > /tmp/tc_trees.gc
check "script roundtrip run" $B run /tmp/tc_trees.gc
expect_fail "bad script gives line-numbered error" "line 3" $B run README.md
echo "R2 mark-sweep / free-space / verifier"
check "ms with verify every op" $B run -w ring -n 100 --gc ms --verify 1
check "ms stress (collect every alloc)" $B run -w graph -n 50 --gc ms --stress --verify 1
echo "R3 copying + generational"
check "semi stress" $B run -w trees -n 40 --gc semi --stress --verify 1
check "mc stress" $B run -w trees -n 40 --gc mc --stress --verify 1
check "gen verify every op" $B run -w lists -n 60 --gc gen --verify 1
check "gen stress" $B run -w ring -n 80 --gc gen --stress --verify 1
echo "R4 incremental tri-colour"
check "dijkstra quota 1 trigger 1 verify every op" $B run -w lists -n 40 --gc inc-dijkstra --quota 1 --trigger 1 --verify 1
check "yuasa quota 1 trigger 1 verify every op" $B run -w trees -n 40 --gc inc-yuasa --quota 1 --trigger 1 --verify 1
expect_fail "no-barrier collector caught by invariant checker" "tri-colour invariant" $B run examples/hide-the-pointer.gc --heap 4000 --gc inc-none --quota 1 --trigger 1 --verify 1
echo "S1 fuzz + mutation testing"
check "differential fuzz 150 seeds" $B fuzz --seeds 150
check "fuzz --stress" $B fuzz --seeds 60 --stress
check "inject: every planted bug detected" $B fuzz --inject --seeds 200
check "demo" $B demo
echo "S2 benchmark + HTML report"
check "bench writes report" $B bench lists ring -n 400 --html /tmp/tc_report.html
check "report is a complete page" grep -q "</html>" /tmp/tc_report.html
echo "S3 mark-compact / S4 workloads"
check "list collectors" $B list
check "gen every workload" bash -c "for w in lists trees ring graph; do $B gen \$w -n 20 >/dev/null || exit 1; done"
echo "robustness"
expect_fail "runaway loop hits op budget" "op budget" $B run <(printf 'repeat 1000000000000 {\n}\n') --gc ms --max-ops 5000
expect_fail "int out of range rejected" "outside" $B run <(printf 'int r0 4611686018427387904\n')
expect_fail "absurd heap rejected" "limit" $B run -w lists --heap 99999999999
expect_fail "tiny heap OOMs cleanly" "out of memory" $B run -w lists -n 100 --heap 64
echo "cargo tests"
check "cargo test --release" cargo test --release -q
echo; echo "passed $pass, failed $fail"
[ $fail -eq 0 ] && echo "ALL GREEN"
exit $fail
