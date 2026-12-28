#!/usr/bin/env bash
# Exercises every feature from the command line, then the tests. About 15 seconds.
set -euo pipefail
cd "$(dirname "$0")"; out=$(mktemp -d); trap 'rm -rf "$out"' EXIT
pass=0; ok() { pass=$((pass+1)); echo "ok $pass  $1"; }
picot() { node bin/picot.js "$@"; }

picot check examples/typo.txt > "$out/typo" && { echo "the typo was missed"; exit 1; }
grep -q 'x 6 (24)      (5 -> 6)' "$out/typo"; ok "checker finds the typo on line 11 and its fix"
for t in bear whale snail mushroom; do picot make examples/$t.toy -o "$out/$t.txt" --obj "$out/$t.obj" 2> "$out/$t.fit" & done; wait
for t in bear whale snail mushroom; do picot check "$out/$t.txt" | grep -q 'every round adds up'; grep -q '^f ' "$out/$t.obj"; ok "$t: compiled, and its pattern adds up"; done
grep -q 'hdc' "$out/bear.txt"; ok "bent limbs use taller stitches on the outside"
grep -q '^Sew Head to Body' "$out/bear.txt"; grep -q 'mm eyes at stitch' "$out/bear.txt"; ok "sewing and eye positions in rounds and stitches"
grep -q 'change to cream' "$out/bear.txt"; grep -q 'change to rose' "$out/snail.txt"; ok "patches and stripes"
grep -q '^Yarn, roughly: .* m brown' "$out/bear.txt"; ok "yarn estimate"
picot shape "$out/whale.txt" | grep -q 'Body: .* cm'; ok "a written pattern to a measured shape"
picot mesh examples/creature.obj --size 130 --start left --effort 0 > "$out/creature.txt" 2>/dev/null; [ "$(grep -c '(make 1)' "$out/creature.txt")" = 5 ]; ok "a four-legged model becomes a body and four limbs"
node web/build.mjs > /dev/null; grep -q 'Crochet along' studio.html; ok "studio builds into one file"
node --test test/pattern.test.js test/shape.test.js test/toy.test.js > "$out/tests" || { cat "$out/tests"; exit 1; }; ok "$(grep -oE '^(# |ℹ )pass [0-9]+' "$out/tests" | grep -oE '[0-9]+') tests"
echo; cat "$out/bear.fit"; echo "$pass of $pass checks passed"
