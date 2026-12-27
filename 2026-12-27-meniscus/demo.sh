#!/bin/sh
# A tour of every command. Output files go to demo-out/.
set -e
cd "$(dirname "$0")"
cargo build --release --quiet
M=target/release/meniscus
O=demo-out
mkdir -p $O
say() { printf '\n== %s\n' "$*"; }
say "A textbook lens";                      $M info designs/cooke.lens
say "What is wrong with it";                $M analyse designs/cooke.lens
say "Improve it, glasses included";         $M optimise designs/cooke.lens --all -o $O/better.lens
say "Bend a plastic lens into shape";       $M optimise designs/asphere.lens
say "Near object, at life size";            $M optimise designs/relay.lens --mag -1 -o $O/relay.lens
say "Invent one from numbers alone";        $M invent --efl 50 --f 5 --field 20 --elements 3 -o $O/invented
say "Could a workshop make it?";            $M tolerance $O/invented/1.lens
say "Draw it, and look through it";         $M draw $O/invented/1.lens -o $O/invented.svg
$M picture designs/landscape.lens -o $O/landscape.png
$M picture designs/cooke.lens -o $O/cooke-corner.png --pixel 5 --at 0.6,0.4
say "Glasses near F2";                      $M glass F2
say "done"
