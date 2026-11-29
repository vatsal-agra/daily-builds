#!/usr/bin/env bash
# End-to-end demo + acceptance script: exercises every feature through the real
# binary and fails loudly on any wrong answer.   usage: ./demo.sh
set -euo pipefail
cd "$(dirname "$0")"
BIN=$(mktemp -d)/hashlife
go build -o "$BIN" ./cmd/hashlife
pass=0
check() { # name, expected-substring, actual
  if [[ "$3" == *"$2"* ]]; then pass=$((pass+1)); printf '  ok   %s\n' "$1"; else printf '  FAIL %s\n    want: %s\n    got:  %s\n' "$1" "$2" "$3"; exit 1; fi
}
echo "R1 hashlife core / R3 arbitrary jumps"
check "glider (centred at -1..1) moved by (1,1) after 4 gens"      "bbox        x[0..2] y[0..2]" "$("$BIN" run glider -n 4)"
check "R-pentomino stabilises at 116 @1103"  "population  116"            "$("$BIN" run rpentomino -n 1103)"
check "gun @ 30*2^20 gens has 36+5*2^20 cells" "population  5242916"      "$("$BIN" run gun -n 31457280)"
t0=$(date +%s%N); out=$("$BIN" run gun -n 2^40 -stats); t1=$(date +%s%N)
check "gun @ 2^40 gens (1.1e12)"             "generation  1099511627776"  "$out"
echo "  info gun@2^40 took $(( (t1-t0)/1000000 )) ms: $(echo "$out" | grep population)"
echo "R2 RLE round trip"
tmp=$(mktemp -d); "$BIN" run acorn -n 500 -o "$tmp/a.rle" >/dev/null
check "re-load written RLE"                  "population  $("$BIN" run acorn -n 500 | awk '/population/{print $2}')" "$("$BIN" info "$tmp/a.rle")"
check "stdin RLE"                            "population  5"              "$(printf 'x = 3, y = 3\nbob$2bo$3o!' | "$BIN" info -)"
echo "R4 stats / render / library"
check "list shows gun"                       "gun"                        "$("$BIN" list)"
check "render glider"                        ".#."                        "$("$BIN" render glider)"
check "stats printed"                        "memoized_results="          "$("$BIN" run gun -n 1000 -stats)"
echo "S1 rules"
check "Seeds (B2/S) blinker-like growth"     "rule        B2/S"           "$("$BIN" run blinker -rule B2/S -n 3)"
check "HighLife override"                    "B36/S23"                    "$("$BIN" run glider -rule B36/S23 -n 10)"
echo "S3 detect"
check "glider"   "spaceship, period 4, displacement (1,1)"   "$("$BIN" detect glider)"
check "pentadecathlon" "oscillator, period 15"               "$("$BIN" detect pentadecathlon)"
echo "errors"
if "$BIN" run nonesuch >/dev/null 2>&1; then echo "  FAIL unknown pattern accepted"; exit 1; else pass=$((pass+1)); echo "  ok   unknown pattern rejected"; fi
if "$BIN" run glider -n 2^61 >/dev/null 2>&1; then echo "  FAIL absurd n accepted"; exit 1; else pass=$((pass+1)); echo "  ok   absurd n rejected"; fi
echo "S2 web viewer (API smoke)"
"$BIN" serve -addr 127.0.0.1:0 >"$tmp/serve.log" 2>&1 &
SP=$!; trap 'kill $SP 2>/dev/null || true' EXIT
for _ in $(seq 50); do grep -q "viewer on" "$tmp/serve.log" && break; sleep 0.1; done
url=$(sed -n 's/.*on \(http[^ ]*\).*/\1/p' "$tmp/serve.log")
check "serve state"    '"population":"36"' "$(curl -s "$url/api/state")"
check "serve jump"     '"gen":"1099511627776"' "$(curl -s -XPOST "$url/api/step" -d '{"n":"2^40"}')"
check "serve index"    "<title>Hashlife</title>" "$(curl -s "$url/")"
echo
echo "go tests:"; go test ./... 2>&1 | sed 's/^/  /'
echo; echo "ALL GREEN ($pass demo checks + go test suite)"
