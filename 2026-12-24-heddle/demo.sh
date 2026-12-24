#!/bin/bash
# A tour of every feature. Writes its files to a temporary folder.
set -e
cd "$(dirname "$0")"
h="node bin/heddle.js"; t=$(mktemp -d); trap 'rm -rf "$t"' EXIT
say() { printf '\n\033[1m== %s\033[0m\n' "$1"; }
say "A draft from weaver's notation";              $h show "point 2/2"
say "What is it, and does it hold together?";      $h check "satin 8 3"
say "A draft that comes off the loom as two cloths"; $h check doubleweave
say "Eight-shaft satin on five treadles, proved least"; $h fit "satin 8 3" --feet 2 --treadles 5
say "Save and reopen as WIF, draft, picture";      $h show houndstooth --tile 4x4 -o "$t/h.wif" -o "$t/h.svg" -o "$t/h.png" | tail -3; $h check "$t/h.wif"
say "Which draft shows this picture?"
printf 'ABAA\nBBAB\nBABB\nAABA\n' | tee "$t/a.txt"; $h colour "$t/a.txt" -o "$t/a.wif"
say "A picture no loom can weave, with the proof"
printf 'RWB\nWBR\nBRW\n' | tee "$t/b.txt"; $h colour "$t/b.txt" || test $? = 3
say "The nearest that can be woven";               $h colour "$t/b.txt" --nearest | tail -4
say "An image, with floats tied down";             $h picture "$t/h.png" --width 32 | tail -4
say "Yarn for a scarf";                            $h plan "tartan B8 R2 B8 Y2" --width 30 --length 180 --yarn 8000 --firmness soft
say "How many 4 x 4 interlacements hold together?"; $h census 4 4
say "Twills on six shafts, and which satins exist"; $h census twills 6; $h census satins | head -8
