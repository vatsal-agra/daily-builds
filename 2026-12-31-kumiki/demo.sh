#!/bin/sh
# Every feature from the command line, then all tests. Files go to a temporary folder.
set -e
cd "$(dirname "$0")"
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
k() { echo; echo "\$ kumiki $*" | sed "s#$T#out#g"; node cli.js "$@" > "$T/log" || { cat "$T/log"; exit 1; }; head -"${N:-40}" "$T/log" | sed "s#$T#out#g"; }
# the test files do not depend on each other, so they run side by side, behind the demo
node --test test/*.test.js > "$T/tests" 2>&1 & A=$!
B=; C=
if node -e "require('playwright')" 2>/dev/null; then
  node test/studio.test.cjs 1 > "$T/s1" 2>&1 & B=$!
  node test/studio.test.cjs 2 > "$T/s2" 2>&1 & C=$!
else echo "Playwright not found: studio test skipped"; fi
k solve examples/classic.txt --moves
k solve examples/level9.txt --moves --make "$T/level9"
k solve examples/soma.txt
k invent --saw --time 6 --seed 3 --out "$T/saw.txt"
k solve "$T/saw.txt"
k invent --kind three --time 6 --seed 14 --make "$T/three"
k carve duck --pieces 5 --moves --make "$T/duck"
N=4 k carve "$T/duck/all-pieces.stl" --pieces 3 --size 20
k piece 975
echo; echo "Files made:"; (cd "$T" && ls level9 duck)
echo; wait $A || { grep -A12 "^not ok" "$T/tests"; exit 1; }
grep -E "^# (tests|pass|fail)" "$T/tests"
[ -z "$B" ] || { wait $B || { cat "$T/s1"; exit 1; }; wait $C || { cat "$T/s2"; exit 1; }; echo "studio: $(cat "$T/s1" "$T/s2" | grep -c '^ok') checks passed"; }
echo "ALL GREEN"
