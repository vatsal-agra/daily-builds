#!/usr/bin/env bash
# End-to-end demo: exercises every Inferno feature on the bundled examples and checks the results.
set -euo pipefail
cd "$(dirname "$0")"
cargo build --release -q
B=./target/release/inferno
pass=0; fail=0
check() { # description, command-output, expected-substring
  if grep -qF -- "$3" <<<"$2"; then pass=$((pass+1)); printf '  ok    %s\n' "$1"; else fail=$((fail+1)); printf '  FAIL  %s (missing: %s)\n' "$1" "$3"; fi
}
echo "== 1. parsing, safety, stratification diagnostics"
check "unsafe rule rejected with caret"  "$($B run examples/bad_unsafe.dl 2>&1 || true)" "unsafe variable Y"
check "negation cycle rejected"          "$($B run examples/bad_negcycle.dl 2>&1 || true)" "not stratifiable"
check "check lists strata"               "$($B check examples/network.dl)" "ok: 9 predicates"
echo "== 2. semi-naive engine (indexed joins, arithmetic, recursion)"
check "ancestors"                        "$($B run examples/family.dl)" "?- ancestor(alice, X)  →  7 answers"
check "points-to analysis"               "$($B run examples/pointsto.dl)" "?- pt(s, O)  →  2 answers"
check "naive = semi-naive"               "$(diff <($B run examples/family.dl --all) <($B run examples/family.dl --all --naive) && echo identical)" "identical"
check "plan shows index use"             "$($B plan examples/family.dl)" "index on col 0"
echo "== 3. negation"
check "isolated hosts"                   "$($B run examples/network.dl)" "H = island1"
check "deny overrides grant"             "$($B run examples/policy.dl)" "allowed(dave, repo, write)  →  false"
echo "== 4. provenance"
check "proof tree"                       "$($B explain examples/policy.dl 'allowed(alice, prod, deploy)')" "[fact]"
echo "== 5. aggregates"
check "sum per region"                   "$($B run examples/sales.dl)" "R = north, T = 115"
echo "== 6. magic sets"
check "magic verified"                   "$($B magic examples/samegen.dl 'sg(l, X)')" "verified: magic answers are identical"
echo "== 7. whynot"
check "blocking literal named"           "$($B whynot examples/policy.dl 'allowed(dave, repo, write)')" "IS derivable"
echo "== 8. benchmark + differential fuzzing"
$B bench
check "fuzz"                             "$($B fuzz --cases 300)" "fuzz ok: 300 programs"
echo
echo "demo: $pass passed, $fail failed"
[ "$fail" -eq 0 ]
