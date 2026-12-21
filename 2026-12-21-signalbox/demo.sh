#!/usr/bin/env bash
# Signalbox end-to-end demo: exercises every feature and checks the results.
# Usage: ./demo.sh        (needs python3 >= 3.10; the UI walkthrough also needs node + playwright)
set -u
cd "$(dirname "$0")"
SB="python3 -m signalbox"
pass=0; fail=0
step() { echo; echo "=== $1"; }
ok()   { echo "  PASS: $1"; pass=$((pass+1)); }
bad()  { echo "  FAIL: $1"; fail=$((fail+1)); }
expect() { # expect "name" expected_rc "grep pattern" cmd...
  local name=$1 want=$2 pat=$3; shift 3
  local out rc; out=$("$@" 2>&1); rc=$?
  echo "$out" | sed 's/^/    /' | tail -${TAILN:-6}
  if [ "$rc" = "$want" ] && echo "$out" | grep -qE "$pat"; then ok "$name"; else bad "$name (rc=$rc)"; fi
}

step "1. Layout language: parse and validate"
expect "ashby parses" 0 "8 routes" $SB check examples/ashby.sbx
expect "kelby parses" 0 "8 routes" $SB check examples/kelby.sbx
printf 'track A len=10\nsignal S at A.q\n' > /tmp/sb_bad.sbx
expect "bad layout gives a positioned error" 2 "line 2:.*no end 'q'" $SB check /tmp/sb_bad.sbx

step "2. Automatic interlocking table"
TAILN=11 expect "ashby table derived" 0 "S1-S2 +S1 +S2 \(signal\) +P1 T2 +P1N +P2" $SB table examples/ashby.sbx
TAILN=4 expect "kelby flank protection derived" 0 "S10-S12.*PBN" $SB table examples/kelby.sbx --format md

step "3. Interlocking + train simulator"
TAILN=4 expect "two trains cross at the loop" 0 "no accidents" $SB run examples/ashby.sbx examples/ashby_cross.scn --quiet
TAILN=3 expect "approach locking: SPAD but no accident" 0 "0 accident\(s\), 1 incident" $SB run examples/ashby.sbx examples/ashby_approach.scn --quiet
TAILN=4 expect "same run without approach locking derails" 1 "DERAILMENT" $SB run examples/ashby.sbx examples/ashby_approach.scn --fault no_approach_lock --quiet
TAILN=5 expect "terminating train reverses out of the bay" 0 "B1 +exited +DW" $SB run examples/kelby.sbx examples/kelby_bay.scn --quiet

step "4. Exhaustive safety verifier"
expect "ashby proven safe (2 trains)" 0 "^SAFE: all" $SB verify examples/ashby.sbx --trains 2
TAILN=8 expect "fault matrix: all 6 seeded faults caught" 0 "CAUGHT +no_clear_check" $SB verify examples/ashby.sbx --fault-matrix
n=$($SB verify examples/ashby.sbx --fault-matrix | grep -c CAUGHT); [ "$n" = 6 ] && ok "6/6 caught" || bad "only $n/6 caught"
TAILN=12 expect "shortest collision trace without conflict checks" 1 "COLLISION" $SB verify examples/ashby.sbx --fault no_conflict_check --physical
if [ "${QUICK:-0}" != 1 ]; then
  expect "kelby proven safe (2 trains, ~1 min)" 0 "^SAFE: all" $SB verify examples/kelby.sbx --trains 2
fi

step "5. Stretch: automatic route setting"
TAILN=8 expect "ARS runs a 4-train timetable" 0 "no deadlocks" $SB run examples/ashby.sbx examples/ashby_ars.scn --quiet
TAILN=3 expect "ARS detects a deadlock" 0 "DEADLOCK detected.*E1, E2, W1, W2" $SB run examples/ashby.sbx examples/ashby_deadlock.scn --quiet

step "6. Stretch: hand-table audit with proof"
TAILN=22 expect "missing conflict proven dangerous" 1 "verifier: COLLISION" $SB audit examples/kelby.sbx examples/kelby_hand.csv

step "7. Unit and regression tests"
TAILN=2 expect "pytest suite" 0 "passed" python3 -m pytest -q tests

step "8. Stretch: web panel (headless browser walkthrough)"
if command -v node >/dev/null && node -e "require('playwright')" 2>/dev/null; then
  PORT=$(python3 -c "import socket;s=socket.socket();s.bind(('127.0.0.1',0));print(s.getsockname()[1])")
  $SB serve examples/ashby.sbx --port "$PORT" >/tmp/sb_serve.log 2>&1 & SPID=$!
  sleep 1.5
  TAILN=30 expect "panel walkthrough" 0 "failed, 0|, 0 failed" node tests/ui_check.js "http://127.0.0.1:$PORT" /tmp/sb_panel_walkthrough.png
  kill $SPID 2>/dev/null
else
  echo "  (skipped: node + playwright not available)"
fi

echo
echo "demo: $pass passed, $fail failed"
[ "$fail" = 0 ]
