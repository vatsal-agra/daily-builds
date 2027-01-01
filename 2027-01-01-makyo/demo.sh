#!/bin/sh
# Every feature from the command line, then all tests. Files go to a temporary folder.
set -e
cd "$(dirname "$0")"
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
m() { echo; echo "\$ makyo $*" | sed "s#$T#out#g"; node cli.js "$@" > "$T/log" || { cat "$T/log"; exit 1; }; sed "s#$T#out#g" "$T/log"; }
prove() { m prove "$1"; grep -q PASS "$T/log"; }
node --test test/*.test.js > "$T/tests" & UNIT=$!
m light --lamp 3
m make cat --blank 15 --gap 0.1 --out "$T/cat"; prove "$T/cat"
m make "text:HAPPY|NEW YEAR" --lamp 3 --no-gcode --out "$T/words"; prove "$T/words"
m make moon --mirror --no-gcode --out "$T/mirror"; prove "$T/mirror"
m make star --slant 45 --lean 90 --no-gcode --out "$T/floor"; prove "$T/floor"
m make "$T/cat/wanted.png" --invert --material glass --no-gcode --out "$T/png"; prove "$T/png"
if node -e "require('playwright')" 2>/dev/null; then node test/studio.test.cjs; else echo "Playwright not found: studio test skipped"; fi
wait $UNIT || { grep -A8 "^not ok" "$T/tests"; exit 1; }
grep -E "^# (tests|pass|fail)" "$T/tests"
echo "ALL GREEN"
