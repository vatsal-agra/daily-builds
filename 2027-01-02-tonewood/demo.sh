#!/bin/sh
# Every feature from the command line, then all tests. Files go to a temporary folder.
set -e
cd "$(dirname "$0")"
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
t() { echo; echo "\$ tonewood $*" | sed "s#$T#out#g"; node cli.js "$@" > "$T/log" || { cat "$T/log"; exit 1; }; sed "s#$T#out#g" "$T/log"; }
node --test test/*.test.js > "$T/tests" & UNIT=$!
t design "C4-C5 white" --out "$T/marimba"
t prove "$T/marimba"
t design "C5,G5" --material aluminium --tuning vibraphone --thick 12.5 --out "$T/vibes"
t plank --size 450x50x22 --mass 500 --heard 560,1480,2750
t tune "$T/marimba" C4 --heard 275,1080,2700
t play "$T/marimba" --tune ode --out "$T/ode.wav"
t rehearse E4 --times 3
echo; wait $UNIT || { grep -A12 "^not ok" "$T/tests"; exit 1; }
grep -E "^# (tests|pass|fail)|^ℹ (tests|pass|fail)" "$T/tests"
if node -e "require('playwright')" 2>/dev/null; then node test/studio.test.cjs; else echo "Playwright not found: studio test skipped"; fi
echo "ALL GREEN"
