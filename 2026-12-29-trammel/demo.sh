#!/bin/sh
# Exercises every feature from the command line, then runs all tests side by side.
set -e
cd "$(dirname "$0")"
D=$(mktemp -d); trap 'rm -rf "$D"' EXIT
echo "== curve to linkage"; node cli.js draw bean --effort quick --out "$D/bean"
echo "== an open stroke, from a file"; printf '0,0\n50,0\n100,0\n' > "$D/line.csv"; node cli.js draw "$D/line.csv" --effort quick --bars 4 --count 2
echo "== motion"; node cli.js check peaucellier
echo "== cognates"; node cli.js cognates hoeken
echo "== workshop"; node cli.js build "$D/bean/design-1.txt" --out "$D/shop"; ls "$D/shop"
echo "== walker"; node cli.js walk jansen
echo "== tests"
node bundle.js
for t in motion build synth recover; do node --test --test-reporter=tap test/$t.test.js > "$D/$t.log" 2>&1 & done
node test/studio.test.cjs > "$D/studio.log" 2>&1 || true
wait
fail=0
for t in motion build synth recover; do if grep -q '^# fail 0$' "$D/$t.log"; then echo "$t: $(grep '^# pass' "$D/$t.log" | cut -c3-)"; else cat "$D/$t.log"; fail=1; fi; done
tail -1 "$D/studio.log"; if grep -q '^FAIL' "$D/studio.log" || ! grep -q 'checks passed' "$D/studio.log"; then cat "$D/studio.log"; fail=1; fi
[ $fail = 0 ] && echo "ALL GREEN"; exit $fail
