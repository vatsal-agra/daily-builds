#!/usr/bin/env bash
# Verification gate for Agora: unit tests + every CLI feature + web studio check.
# Regenerates samples/.  Exits non-zero on the first failure.
set -euo pipefail
cd "$(dirname "$0")"
PY=${PYTHON:-python3}
S=samples
mkdir -p "$S"
pass=0
check() {  # check "description" command...   (output saved, must exit 0)
  local desc=$1; shift
  if "$@" > "$S/.last" 2>&1; then pass=$((pass+1)); printf '  ok  %s\n' "$desc"
  else echo "FAIL  $desc"; cat "$S/.last"; exit 1; fi
}
expect() {  # expect "description" "needle" file
  if grep -qF -- "$2" "$3"; then pass=$((pass+1)); printf '  ok  %s\n' "$1"
  else echo "FAIL  $1 (missing: $2)"; cat "$3"; exit 1; fi
}

echo "== unit tests"
check "79 unit tests (parsers, 19 methods, STV, apportionment, auditor oracle, committees, spatial, CLI, server, report)" \
  $PY -m unittest discover -s tests -t .

echo "== feature 1: profile engine"
$PY -m agora pairwise examples/tennessee.txt > $S/pairwise.txt
expect "pairwise matrix + Condorcet winner" "Condorcet winner: Nashville" $S/pairwise.txt
expect "Smith set" "Smith set:    {Nashville}" $S/pairwise.txt
$PY -m agora stv examples/stv_dessert.blt > $S/stv_blt.txt
expect "BLT input" "Winners: Chocolate, Oranges, Strawberries" $S/stv_blt.txt
printf 'count,A,B,C\n4,1,2,\n3,,1,2\n2,2,,1\n' > $S/ballots.csv
$PY -m agora count $S/ballots.csv -m schulze > $S/csv.txt
expect "CSV input" "Schulze" $S/csv.txt
if $PY -m agora count examples/bad.txt 2> $S/bad.txt; then echo "FAIL bad input accepted"; exit 1; fi
expect "line-numbered input error" "line 3" $S/bad.txt

echo "== feature 2: 19 single-winner methods"
$PY -m agora count examples/tennessee.txt > $S/count_tennessee.txt
expect "Tennessee: plurality Memphis" "Plurality             Memphis" $S/count_tennessee.txt
expect "Tennessee: IRV Knoxville" "Instant-runoff (IRV)  Knoxville" $S/count_tennessee.txt
expect "Tennessee: Schulze Nashville" "Schulze               Nashville" $S/count_tennessee.txt
$PY -m agora count examples/schulze_wikipedia.txt -m schulze --explain > $S/schulze.txt
expect "Schulze article example: E" "Winner: E" $S/schulze.txt
$PY -m agora count examples/tennessee.txt --explain > $S/explain_all.txt
expect "round-by-round explanations" "eliminated: Chattanooga" $S/explain_all.txt
$PY -m agora count examples/scores.txt > $S/count_scores.txt
expect "score ballots" "score ballots" $S/count_scores.txt

echo "== feature 3: proportional representation"
$PY -m agora stv examples/stv_dessert.txt --rule wigm > $S/stv_wigm.txt
$PY -m agora stv examples/stv_dessert.txt --rule meek > $S/stv_meek.txt
expect "STV WIGM surplus transfer" "at value 0.5" $S/stv_wigm.txt
expect "STV Meek" "Winners: Chocolate, Strawberries, Oranges" $S/stv_meek.txt
$PY -m agora apportion examples/parliament.txt --seats 10 -m all --threshold 0.05 > $S/apportion_all.txt
expect "8 apportionment methods" "Droop largest remainder" $S/apportion_all.txt
expect "quota violation detected (Adams)" "QUOTA VIOLATION" $S/apportion_all.txt
$PY -m agora apportion examples/alabama.txt --seats 10 -m hamilton --alabama 5:30 --new-party "D:2300" > $S/alabama.txt
expect "Alabama paradox" "ALABAMA PARADOX: growing the house 10 -> 11 cuts C from 2 to 1 seats" $S/alabama.txt
printf 'A: 504\nB: 388\nC: 170\n' > $S/pop_old.txt; printf 'A: 472\nB: 460\nC: 155\n' > $S/pop_new.txt
$PY -m agora apportion $S/pop_old.txt --seats 10 -m hamilton --compare $S/pop_new.txt > $S/population.txt
expect "population paradox" "POPULATION PARADOX: A grew" $S/population.txt

echo "== feature 4: criteria auditor"
$PY -m agora audit examples/irv_monotonicity.txt -m irv > $S/audit_irv.txt
expect "IRV non-monotonicity counterexample" "moved the winner A to the top" $S/audit_irv.txt
expect "no-show paradox" "stayed home" $S/audit_irv.txt
expect "manipulation" "can elect C by all voting 'C'" $S/audit_irv.txt
$PY -m agora audit examples/tennessee.txt -m borda > $S/audit_borda.txt
expect "Borda clone/teaming check ran" "Independence of clones" $S/audit_borda.txt
$PY -m agora audit examples/irv_monotonicity.txt -m schulze --json > $S/audit_schulze.json
$PY -c "import json,sys; d=json.load(open('$S/audit_schulze.json')); assert d['winner']=='A' and len(d['findings'])==12" \
  && pass=$((pass+1)) && echo "  ok  audit JSON"

echo "== stretch: committees, spatial, report"
$PY -m agora committee examples/committee.txt > $S/committee.txt
expect "AV fails JR" "JR NO" $S/committee.txt
expect "PAV satisfies EJR" "PAV (proportional approval, exact), k=3    A, B, C" $S/committee.txt
for m in plurality irv schulze score; do
  check "Yee diagram ($m)" $PY -m agora yee -m $m -c "A@0.3,0.62;B@0.5,0.42;C@0.72,0.6" --res 64 --scale 5 -o $S/yee_$m.png
done
$PY -m agora simulate --model spatial --trials 200 --seed 1 > $S/simulate_spatial.txt
$PY -m agora simulate --model impartial --trials 200 --seed 1 > $S/simulate_impartial.txt
expect "Monte Carlo statistics" "Condorcet eff." $S/simulate_spatial.txt
check "HTML report with full 19-method audit" $PY -m agora report examples/tennessee.txt -o $S/report_tennessee.html
expect "report audit grid" "Fairness audit" $S/report_tennessee.html
check "HTML report (IRV example)" $PY -m agora report examples/irv_monotonicity.txt -o $S/report_irv.html

echo "== stretch: web studio"
PORT=$($PY -c "import socket; s=socket.socket(); s.bind(('127.0.0.1',0)); print(s.getsockname()[1])")
$PY -m agora serve --port "$PORT" > $S/.server.log 2>&1 &
SRV=$!
trap 'kill $SRV 2>/dev/null || true' EXIT
for _ in $(seq 50); do curl -s "http://127.0.0.1:$PORT/" >/dev/null && break; sleep 0.1; done
curl -s -X POST -d '{"text":"A > B\nB > A\n3: A"}' "http://127.0.0.1:$PORT/api/count" > $S/.api.json
expect "API /api/count" '"winners": ["A"]' $S/.api.json
if command -v node >/dev/null && node -e "require('playwright')" 2>/dev/null; then
  check "headless-Chromium UI test" node tests/ui_check.js "http://127.0.0.1:$PORT" "$S"
else
  echo "  --  Playwright not available; skipped browser UI check"
fi
rm -f $S/.last $S/.api.json $S/.server.log
echo "verify.sh: all $pass checks passed"
