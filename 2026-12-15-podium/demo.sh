#!/bin/sh
# End-to-end demo: exercises every Podium feature and checks each step.
set -eu
cd "$(dirname "$0")"
P=./podium.sh
OUT="${TMPDIR:-/tmp}/podium-demo.$$"
mkdir -p "$OUT"
trap 'rm -rf "$OUT"' EXIT
pass=0
step() { printf '\n\033[1m== %s ==\033[0m\n' "$1"; }
ok()   { pass=$((pass+1)); printf '\033[32mPASS\033[0m %s\n' "$1"; }
need() { grep -q -- "$2" "$1" || { printf '\033[31mFAIL\033[0m expected %s in output\n' "$2"; cat "$1"; exit 1; }; }

step "1. Elo + Glicko-2 on a club ladder (rating periods, white = home)"
$P rate examples/club.matches -s elo --home 30 | tee "$OUT/o"; need "$OUT/o" "ada"
$P rate examples/club.matches -s glicko2 | tee "$OUT/o"; need "$OUT/o" "95% interval"
ok "Elo and Glicko-2"

step "2. TrueSkill: 6-way kart races, 2v2 teams, match quality"
$P rate examples/kart.matches -s trueskill | tee "$OUT/o"; need "$OUT/o" "mo"
$P predict examples/doubles.matches ana+bo cy+dee | tee "$OUT/o"; need "$OUT/o" "P(draw)"
$P quality examples/kart.matches mo lu kai | tee "$OUT/o"; need "$OUT/o" "match quality"
ok "TrueSkill"

step "3. Bradley-Terry maximum likelihood with standard errors"
$P rate examples/club.matches -s bt | tee "$OUT/o"; need "$OUT/o" "MM converged"
printf 'a > b\nb > c\n' > "$OUT/chain.m"
if $P rate "$OUT/chain.m" -s bt --prior 0 2> "$OUT/e"; then echo "expected failure"; exit 1; fi
cat "$OUT/e"; need "$OUT/e" "does not exist"
ok "Bradley-Terry (and the MLE-existence check)"

step "4. Swiss tournament with blossom pairing, then round robin and knockout"
$P tourney new examples/players.txt -r 4 --name "Winter Open" -o "$OUT/t.json"
$P tourney pair "$OUT/t.json" | tee "$OUT/o"; need "$OUT/o" "bye: kai"
$P tourney result "$OUT/t.json" ada 1-0 finn | tee "$OUT/o"; need "$OUT/o" "recorded"
$P tourney play "$OUT/t.json" --seed 7 | tee "$OUT/o"; need "$OUT/o" "Tournament complete"
$P tourney export "$OUT/t.json" -o "$OUT/t.matches"
$P rate "$OUT/t.matches" -s glicko2 --top 3
$P tourney new examples/players.txt -f roundrobin -o "$OUT/rr.json" > /dev/null
$P tourney play "$OUT/rr.json" --seed 1 | tail -14 | tee "$OUT/o"; need "$OUT/o" "winner"
$P tourney new examples/players.txt -f knockout -o "$OUT/ko.json" > /dev/null
$P tourney play "$OUT/ko.json" --seed 1 | tail -14 | tee "$OUT/o"; need "$OUT/o" "champion"
ok "tournaments"

step "5. Simulator + one-step-ahead evaluation against known true skills"
$P simulate -o "$OUT/sim.matches" --truth "$OUT/truth.json" --players 30 --periods 20 --seed 3
$P evaluate "$OUT/sim.matches" --truth "$OUT/truth.json" | tee "$OUT/o"; need "$OUT/o" "coin flip"
ok "simulate + evaluate"

step "6. Hyper-parameter tuning with an honest holdout"
$P tune "$OUT/sim.matches" -s glicko2 | tee "$OUT/o"; need "$OUT/o" "holdout periods"
ok "tune"

step "7. HTML report"
$P report "$OUT/sim.matches" --truth "$OUT/truth.json" -o "$OUT/report.html" --title "Demo league" | tee "$OUT/o"
need "$OUT/report.html" "Calibration"
ok "report"

step "8. Tournament-format study"
$P formats --players 16 --trials 60 --seed 2 | tee "$OUT/o"; need "$OUT/o" "knockout"
ok "formats"

step "9. Bad input is rejected cleanly"
printf 'alice beats bob\n' > "$OUT/bad.m"
if $P rate "$OUT/bad.m" 2> "$OUT/e"; then echo "expected failure"; exit 1; fi
cat "$OUT/e"; need "$OUT/e" "line 1"
ok "error handling"

printf '\n\033[32mdemo: %d/9 steps passed\033[0m\n' "$pass"
