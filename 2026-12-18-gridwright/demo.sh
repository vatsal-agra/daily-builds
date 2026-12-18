#!/usr/bin/env bash
# Exercises every Gridwright feature end to end: unit tests, every CLI command,
# every HTTP endpoint, and (if Playwright is available) the browser studio.
set -uo pipefail
cd "$(dirname "$0")"
PASS=0; FAIL=0
T=$(mktemp -d); trap 'kill $SRV 2>/dev/null; rm -rf "$T"' EXIT
step() { printf '\n\033[1m== %s\033[0m\n' "$1"; }
check() { if eval "$2"; then echo "PASS  $1"; PASS=$((PASS+1)); else echo "FAIL  $1"; FAIL=$((FAIL+1)); fi; }

step "build + unit tests"
go build -o "$T/gw" ./cmd/gridwright || exit 1
check "go test ./... (incl. brute-force fill oracle, puzpy cross-check when installed)" "go test ./... >$T/test.log 2>&1 || { cat $T/test.log; false; }"
GW="$T/gw"

step "1. wordlist + pattern matcher"
$GW match 'c?o?s' -n 5 | tee "$T/m.txt"
check "match C?O?S returns ranked words" "head -1 $T/m.txt | grep -q '^CROSS '"
check "invalid pattern is rejected" "! $GW match 'c!t' 2>/dev/null"

step "2. rule checker"
$GW check examples/standard15.txt
check "standard 15x15 passes" "$GW check examples/standard15.txt >/dev/null"
$GW check examples/broken.txt | sed "s/^/    /"
check "broken grid fails with symmetry/connectivity/short/unchecked" "! $GW check examples/broken.txt >$T/b.txt; grep -q symmetry $T/b.txt && grep -q connectivity $T/b.txt && grep -q short-entry $T/b.txt && grep -q unchecked $T/b.txt"

step "3. autofill"
$GW fill examples/standard15.txt -min 40 -o "$T/filled.txt"
check "standard 15x15 fills at min score 40" "test -s $T/filled.txt && ! grep -q '\.' $T/filled.txt"
check "filled grid passes every rule incl. no duplicates" "$GW check $T/filled.txt >/dev/null"
$GW fill examples/seeded15.txt -o "$T/seeded.txt" >/dev/null
check "seed entries TEASERS / WORD kept" "grep -q TEASERS $T/seeded.txt && grep -q WORD $T/seeded.txt"
$GW fill examples/stuck15.txt -min 40 2>&1 >/dev/null | tee "$T/stuck.txt"
check "impossible grid is proven unfillable and the dead slot named" "grep -q 'unfillable' $T/stuck.txt && grep -q '3-Down (???Z)' $T/stuck.txt"

step "5. pattern generator"
$GW gen 13 -seed 2 > "$T/gen.txt"
check "generated 13x13 is rule-valid" "$GW check $T/gen.txt >/dev/null"
check "generated pattern fills" "$GW fill $T/gen.txt -q >/dev/null"

step "6. .puz / .ipuz export + import"
printf '1A: Shed one'"'"'s feathers\n5A: Very soft\n1D: Fizzy drink\n' > "$T/clues.txt"
$GW fill examples/mini5.txt -q -o "$T/mini.txt" >/dev/null
check "export .puz with clues" "$GW export $T/mini.txt -clues $T/clues.txt -title Demo -author Gridwright -o $T/demo.puz"
check "export .ipuz" "$GW export $T/mini.txt -o $T/demo.ipuz"
$GW show "$T/demo.puz" | head -12
check ".puz reads back with title and grid" "$GW show $T/demo.puz | grep -q 'Demo' && $GW show $T/demo.puz | grep -qF \"\$(head -2 $T/mini.txt | tail -1)\""
if python3 -c 'import puz' 2>/dev/null; then
  check "independent puzpy library accepts the .puz (checksums verified)" "python3 -c \"import puz; p=puz.read('$T/demo.puz'); assert p.title=='Demo'\""
fi

step "8. quality analyzer"
$GW analyze "$T/filled.txt"
check "analyze reports scores and weakest entries" "$GW analyze $T/filled.txt | grep -q weakest"

step "4 + 7. web studio + HTTP API"
PORT=${PORT:-18451}
$GW serve -addr 127.0.0.1:$PORT >/dev/null 2>&1 & SRV=$!
for _ in $(seq 50); do curl -s "127.0.0.1:$PORT/api/info" >/dev/null && break; sleep 0.1; done
check "GET /api/info" "curl -sf 127.0.0.1:$PORT/api/info | grep -q byLength"
check "POST /api/fill" "curl -sf -XPOST 127.0.0.1:$PORT/api/fill -d '{\"grid\":\"#....\\n.....\\n.....\\n.....\\n....#\"}' | grep -q '\"status\":\"filled\"'"
check "POST /api/candidates" "curl -sf -XPOST 127.0.0.1:$PORT/api/candidates -d '{\"grid\":\"C....\\n.....\\n.....\\n.....\\n....#\",\"slot\":0,\"limit\":3}' | grep -q viable"
check "bad request gets a JSON error" "curl -s -XPOST 127.0.0.1:$PORT/api/fill -d '{' | grep -q 'bad JSON'"
if node -e "require('playwright')" 2>/dev/null; then
  node tests/ui_e2e.js "http://127.0.0.1:$PORT" && { echo "PASS  browser studio e2e"; PASS=$((PASS+1)); } || { echo "FAIL  browser studio e2e"; FAIL=$((FAIL+1)); }
else
  echo "SKIP  browser e2e (Playwright not installed)"
fi

printf '\n\033[1m%d passed, %d failed\033[0m\n' "$PASS" "$FAIL"
[ "$FAIL" -eq 0 ]
