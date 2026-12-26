#!/usr/bin/env bash
# Exercises every feature from the command line.
set -euo pipefail
cd "$(dirname "$0")"; out="$(mktemp -d)"; trap 'rm -rf -- "$out"' EXIT
c() { printf '\n$ cascade %s\n' "$*"; node bin/cascade.js "$@"; }
c info 531
c info 432 || true
c find 3 4 --prime --without 0,2
c path 4 71
c longest 3 7
c routine 3:3 531:2 51:3
c body 7531
c tune '(4x,4x)'
c gif 645 "$out/645.gif" --tune
c read "$out/645.gif"
printf '\n$ cascade film 7131 > dots.csv\n'; node bin/cascade.js film 7131 > "$out/dots.csv"; head -4 "$out/dots.csv"
c read "$out/dots.csv"
c ladder '(4,2x)*' "$out/ladder.svg"
