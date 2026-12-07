#!/usr/bin/env bash
# End-to-end verification: runs every feature through the CLI and checks the output.
set -u
cd "$(dirname "$0")"
PASS=0; FAIL=0
check() { # name, expected-substring, command...
  local name="$1" want="$2"; shift 2
  local out; out=$("$@" 2>&1); local rc=$?
  if [[ "$out" == *"$want"* ]]; then echo "PASS  $name"; PASS=$((PASS+1)); else echo "FAIL  $name (rc=$rc)"; echo "$out" | sed 's/^/      /'; FAIL=$((FAIL+1)); fi
}
M="python3 -m minkowski"
check "LLL + certificate"        "certificate: OK"            $M reduce -m "1 1 1;-1 0 2;3 5 6"
check "LLL json certified"       '"certified": true'          $M reduce -m "201 37;1648 297" --json
check "BKZ"                      "BKZ-4"                      $M reduce -m "201 37 5;1648 297 9;12 77 1000" --bkz 4
check "HNF certificate"          "certificate: OK"            $M hnf -m "2 4 4;-6 6 12;10 4 16"
check "SVP exact"                "|v|^2=1025"                 $M svp -m "201 37;1648 297"
check "CVP exact"                "|t-v|^2=281"                $M cvp -m "201 37;1648 297" -t "67 103"
check "knapsack Merkle-Hellman"  "private key never used"     $M knapsack -n 40
check "knapsack generic"         "subset indices: [0, 2, 3]"  $M knapsack --numbers "3 11 20 41 99" --target 64
check "coppersmith partial"      "recovered p: YES"           $M coppersmith partial-factor
check "coppersmith stereotyped"  "recovered message: YES"     $M coppersmith stereotyped --bits 384
check "minpoly deg 4"            "x^4 - 10*x^2 + 1"           $M minpoly "sqrt(2)+sqrt(3)"
check "minpoly cos"              "x^3 + x^2 - 2*x - 1"        $M minpoly "2*cos(2*pi/7)"
check "minpoly transcendental"   "no integer polynomial"      $M minpoly pi
check "bad matrix → clean error" "error: rows have different" $M reduce -m "1 2;3"
check "bad expr → clean error"   "error: bad expression"      $M minpoly "sqrt("
check "HTML report"              "wrote"                      $M report --out "${TMPDIR:-/tmp}/minkowski-demo.html"
echo "unit tests:"; python3 -m unittest discover -s tests 2>&1 | tail -3
echo "demo checks: $PASS passed, $FAIL failed"
[[ $FAIL -eq 0 ]]
