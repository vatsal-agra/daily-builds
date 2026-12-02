#!/usr/bin/env bash
# End-to-end verification: unit tests + CLI exercise of every feature. Exits non-zero on any failure.
set -u
cd "$(dirname "$0")"
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
pass=0; fail=0
ok(){ pass=$((pass+1)); printf '  ok   %s\n' "$1"; }
bad(){ fail=$((fail+1)); printf '  FAIL %s\n' "$1"; }
check(){ local name=$1; shift; if "$@" >/dev/null 2>&1; then ok "$name"; else bad "$name"; fi; }
has(){ grep -q -- "$1" "$2"; }

echo "== build & static checks"
check "go build" go build -o "$T/femto" .
check "go vet" go vet ./...
check "gofmt clean" test -z "$(gofmt -l .)"
F="$T/femto"

echo "== unit + regression tests (race detector)"
if go test -race -count=1 ./... >"$T/test.log" 2>&1; then ok "go test -race"; else bad "go test -race"; tail -20 "$T/test.log"; fi

echo "== F1 mesher"
$F mesh scenes/bracket.json >"$T/o" 2>&1 && has "min angle" "$T/o" && ok "mesh quality report" || bad "mesh quality report"
echo "== F2/F4 elasticity"
$F solve scenes/cantilever.json -o "$T/c.json" >"$T/o" 2>&1; has "reactions (" "$T/o" && ok "cantilever solves, reactions printed" || bad "cantilever"
python3 - "$T/c.json" <<'PY' && ok "result JSON well-formed" || bad "result JSON"
import json,sys
d=json.load(open(sys.argv[1])); assert len(d["displacement"])==2*len(d["nodes"]); assert all(v>=0 for v in d["von_mises_nodal"])
PY
echo "== F3 heat"
$F solve scenes/heatsink.json >"$T/o" 2>&1; has "imbalance" "$T/o" && ok "heat sink energy balance printed" || bad "heatsink"
awk '/imbalance/{ if ($NF+0 > 1e-6 || $NF+0 < -1e-6) exit 1 }' "$T/o" && ok "energy imbalance < 1e-6" || bad "energy imbalance"
echo "== transient"
$F solve scenes/quench.json >"$T/o" 2>&1; has "mean temperature" "$T/o" && ok "transient run" || bad "transient"
echo "== adaptive refinement"
$F solve scenes/plate_hole.json >"$T/o" 2>&1; has "adaptive passes" "$T/o" && ok "adaptive passes reported" || bad "adaptive"
echo "== HTML report"
$F solve scenes/plate_hole.json -q -html "$T/r.html" && has 'id="data"' "$T/r.html" && ok "report written" || bad "report"
echo "== convergence"
$F converge scenes/poisson_square.json -probe 0.5,0.5 -h 0.2,0.1,0.05 >"$T/o" 2>&1; has "observed order" "$T/o" && ok "converge table" || bad "converge"
echo "== error handling (must exit 1 with a message, never panic)"
expect_fail(){ local name=$1 json=$2; echo "$json" >"$T/bad.json"; if $F solve "$T/bad.json" >"$T/o" 2>&1; then bad "$name (succeeded)"; elif has "error:" "$T/o" && ! has "panic" "$T/o"; then ok "$name"; else bad "$name"; fi; }
expect_fail "empty file" ""
expect_fail "unknown field" '{"zzz":1}'
expect_fail "no supports" '{"domain":{"rect":[0,0,1,1]},"h":0.2,"physics":"elastic","material":{"E":1,"nu":0.3}}'
expect_fail "pure Neumann heat" '{"domain":{"rect":[0,0,1,1]},"h":0.2,"physics":"heat","material":{"k":1},"loads":[{"region":{"xmin":1},"flux":1}]}'
expect_fail "region matches nothing" '{"domain":{"rect":[0,0,1,1]},"h":0.2,"physics":"heat","material":{"k":1},"fixed":[{"region":{"xmin":9},"value":1}]}'
if $F solve /nonexistent.json >/dev/null 2>&1; then bad "missing file"; else ok "missing file"; fi
if $F bogus >/dev/null 2>&1; then bad "unknown command"; else ok "unknown command"; fi

echo
echo "passed $pass, failed $fail"
[ "$fail" -eq 0 ] && echo "ALL GREEN"
exit $fail
