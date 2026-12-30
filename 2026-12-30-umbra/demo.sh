#!/bin/sh
# Every feature from the command line, then all tests. Files go to a temporary folder.
set -e
cd "$(dirname "$0")"
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
u() { echo; echo "\$ umbra $*" | sed "s#$T#out#g"; node cli.js "$@" | sed "s#$T#out#g"; }
prove() { u prove "$1" > "$T/log"; cat "$T/log"; grep -q PASS "$T/log"; }
u sun --place Delhi --date 2027-03-01 --time 10:30
u dial --place London --facing 200 --tilt 90 --out "$T/wall"; prove "$T/wall"
u dial --place Sydney --time clock --half dec-jun --step 15 --out "$T/table"; prove "$T/table"
u light --place Tokyo --say "12:40=LUNCH" --out "$T/light"; prove "$T/light"
u garden --place Paris --out "$T/garden"; prove "$T/garden"
printf '2027-05-04 13:00 -44 -224\n2027-05-04 15:00 62 -165\n2027-05-04 17:00 179 -139\n' > "$T/readings.txt"
u wall "$T/readings.txt" --place Rome --pin 100
echo; node --test test/*.test.js > "$T/tests" || { grep -A8 "^not ok" "$T/tests"; exit 1; }
grep -E "^# (tests|pass|fail)" "$T/tests"
if node -e "require('playwright')" 2>/dev/null; then node test/studio.test.cjs; else echo "Playwright not found: studio test skipped"; fi
echo "ALL GREEN"
