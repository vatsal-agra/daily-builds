#!/usr/bin/env bash
# Viaduct demo + verification: builds, exercises every feature, runs the full
# test suite and (if Playwright is available) the headless-browser UI test.
set -euo pipefail
cd "$(dirname "$0")"
OUT=${OUT:-demo-out}
rm -rf "$OUT"; mkdir -p "$OUT"
step() { printf '\n\033[1;32m== %s\033[0m\n' "$*"; }
pass=0
ok() { pass=$((pass+1)); echo "  ✓ $*"; }

step "build"
go build -o "$OUT/viaduct" ./cmd/viaduct && ok "built $OUT/viaduct"
V="$OUT/viaduct"

step "1. board language + footprint library"
for f in examples/*.vd; do $V check "$f" | sed -n 1p; done
$V footprints
if $V check <(printf 'board 10 10\npart U1 DIP9 at 5 5\nnet A U1.1 X.2\n') 2>"$OUT/err.txt"; then exit 1; fi
cat "$OUT/err.txt"; ok "malformed input rejected with line numbers"

step "2+3. router: PathFinder negotiation vs the sequential baseline (mcu.vd)"
$V route examples/mcu.vd -o "$OUT" | tail -4
if $V route examples/mcu.vd -o "$OUT/seq" -quiet -sequential -no-refine; then echo "sequential unexpectedly completed"; exit 1; fi
ok "PathFinder completes mcu.vd; the sequential router does not (exit 4 = unrouted nets)"
for f in blinky sensor4 dense; do $V route examples/$f.vd -o "$OUT" -quiet | grep -E '^routed|^DRC'; done
ok "all examples routed"

step "3b. grid refinement: one-layer blinky"
sed 's/^layers 2/layers 1/' examples/blinky.vd > "$OUT/blinky1.vd"
$V route "$OUT/blinky1.vd" -o "$OUT" -quiet | grep -E '^routed|refinement|^DRC'

step "4. independent DRC on the written routed board, and on a sabotaged copy"
$V drc "$OUT/mcu.routed.vd"
cp "$OUT/blinky.routed.vd" "$OUT/sabotaged.vd"
printf 'track 0 1 1 39 1 0.1 GND\nvia 20 27 0.5 0.4 VCC\nvia 20.5 27 0.6 0.3 OUT\n' >> "$OUT/sabotaged.vd"
if $V drc "$OUT/sabotaged.vd" -svg "$OUT/sabotaged.svg"; then echo "sabotage not caught"; exit 1; fi
ok "DRC flags the planted short, ring, hole-spacing and width errors"

step "5. Gerber + Excellon export and LVS from the files alone"
$V gerber "$OUT/mcu.routed.vd" -o "$OUT/gerber"
$V lvs "$OUT/mcu.routed.vd" -d "$OUT/gerber"
ok "netlist extracted from manufacturing files matches the design"

step "6. simulated-annealing placement"
$V place examples/blinky.vd -o "$OUT/blinky.placed.vd" -route
$V place examples/blinky.vd -o "$OUT/blinky.scrambled.vd" -scramble | sed -n 1,2p
ok "placement shortens wire and legalises a random start"

step "8. benchmark: PathFinder vs sequential on random boards"
$V bench -n 8 -parts 22 -md "$OUT/bench.md" | tail -4

step "test suite (unit, oracles, fuzz, CLI, HTTP)"
go vet ./...
go test ./... 2>&1 | tail -15
ok "go test ./... green"

step "7. web studio in a headless browser"
if node -e "require('playwright')" 2>/dev/null; then
  PORT=${PORT:-18093}
  $V serve -addr 127.0.0.1:$PORT >"$OUT/serve.log" 2>&1 &
  SPID=$!
  trap 'kill $SPID 2>/dev/null || true' EXIT
  for i in $(seq 1 50); do curl -s "127.0.0.1:$PORT/api/examples" >/dev/null && break; sleep 0.1; done
  node tests/ui.js "http://127.0.0.1:$PORT/" "$OUT"
  ok "studio routes examples in light/dark/mobile with no console errors"
else
  echo "  (playwright not installed: skipping the browser test)"
fi

printf '\n\033[1;32mDEMO PASSED\033[0m (%d checkpoints)\n' "$pass"
