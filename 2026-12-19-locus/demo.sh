#!/usr/bin/env bash
# Locus demo: exercises every feature from the command line, then runs the
# full test suite (unit + CLI + server + headless-browser end-to-end).
set -euo pipefail
cd "$(dirname "$0")"
OUT="${TMPDIR:-/tmp}/locus-demo"
mkdir -p "$OUT"
pass=0
check() { # check "<description>" <command...>
  local d="$1"; shift
  if "$@" >"$OUT/last.log" 2>&1; then pass=$((pass+1)); printf '  \033[32m✓\033[0m %s\n' "$d";
  else printf '  \033[31m✗\033[0m %s\n' "$d"; cat "$OUT/last.log"; exit 1; fi
}
grepcheck() { # grepcheck "<description>" "<regex>" <command...>
  local d="$1" re="$2"; shift 2
  if { "$@" 2>&1 || true; } | tee "$OUT/last.log" | grep -E "$re" >/dev/null; then pass=$((pass+1)); printf '  \033[32m✓\033[0m %s\n' "$d";
  else printf '  \033[31m✗\033[0m %s (no match for /%s/)\n' "$d" "$re"; cat "$OUT/last.log"; exit 1; fi
}

echo "▸ 1. Constraint library + solver"
grepcheck "every example solves (bracket/fourbar/belt/slot/triangle)" "example:triangle" node cli.js examples
grepcheck "belt drive: 8 tangency constraints solve to 0 DOF" "fully constrained · 0 DOF" node cli.js solve example:belt
grepcheck "slot: arcs + tangency solve to 0 DOF" "fully constrained · 0 DOF" node cli.js solve example:slot

echo "▸ 2. DOF diagnostics"
grepcheck "loose triangle reports 3 DOF and which entities are free" "not fully constrained: .*p" node cli.js analyze example:triangle
node cli.js set example:bracket k15=50 -o "$OUT/b.json" >/dev/null
node -e '
const fs=require("fs"); const j=JSON.parse(fs.readFileSync(process.argv[1]));
j.constraints.push({id:"k90",kind:"vdistance",refs:["p1","p4"],value:50});
fs.writeFileSync(process.argv[2], JSON.stringify(j));
j.constraints[j.constraints.length-1].value=60; fs.writeFileSync(process.argv[3], JSON.stringify(j));' "$OUT/b.json" "$OUT/redundant.json" "$OUT/conflict.json"
grepcheck "a consistent extra dimension is flagged redundant (with its culprit)" "redundant: k90 is implied by" node cli.js analyze "$OUT/redundant.json"
grepcheck "an inconsistent one is flagged as a conflict" "conflict: .*k90" node cli.js analyze "$OUT/conflict.json"

echo "▸ 3. Structural analysis (Dulmage–Mendelsohn)"
grepcheck "rigid blocks in solve order" "solve order" node cli.js analyze example:slot
grepcheck "structural vs numeric DOF agree on the bracket" "structural DOF 0" node cli.js analyze example:bracket

echo "▸ 4. Parametric expressions"
grepcheck "set w=100 re-solves every dependent dimension" "fully constrained · 0 DOF" node cli.js set example:bracket w=100
grepcheck "circular references are caught" "circular reference" bash -c "node cli.js set example:bracket w=pitch*2 || true"

echo "▸ 5. Locus tracer"
grepcheck "four-bar coupler curve is a closed loop" "closed curve" node cli.js trace example:fourbar --svg "$OUT/coupler.svg" --csv "$OUT/coupler.csv"
node cli.js set example:fourbar k14=35 -o "$OUT/fb35.json" >/dev/null
grepcheck "a crank that cannot rotate fully reports dead ranges" "dead range" node cli.js trace "$OUT/fb35.json" --driver drive --point p5 --from 0 --to 360 --steps 120

echo "▸ 6. Export"
check "SVG export" node cli.js export example:slot --svg "$OUT/slot.svg"
check "DXF R12 export" node cli.js export example:slot --dxf "$OUT/slot.dxf"
grepcheck "DXF contains ARC entities" "^ARC$" cat "$OUT/slot.dxf"

echo "▸ 7. Test suites (core, review regressions, stretch, CLI/server, browser e2e)"
grepcheck "node --test: all green" "^# fail 0" node --test tests/*.test.js

echo
echo "✓ demo passed: $pass checks · outputs in $OUT"
