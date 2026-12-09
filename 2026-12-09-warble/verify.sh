#!/usr/bin/env bash
# Warble verification gate: build, vet, unit/feature/review tests (with the
# race detector), a real CLI end-to-end demo through a hostile simulated
# room, and a calibration sweep checking every profile's advertised MinSNR.
set -euo pipefail
cd "$(dirname "$0")"
WORK=$(mktemp -d); trap 'rm -rf "$WORK"' EXIT
pass() { printf '  \033[32m✓\033[0m %s\n' "$1"; }

echo "== build & vet"
go build -o "$WORK/warble" ./cmd/warble && pass "build"
go vet ./... && pass "go vet clean"
test -z "$(gofmt -l .)" && pass "gofmt clean"

echo "== tests (race detector on)"
go test -race -count=1 ./... | sed 's/^/  /'

echo "== CLI demo: file → audio → hostile room → file"
W="$WORK/warble"
head -c 20000 /dev/urandom > "$WORK/payload.bin"
"$W" send -profile robust -frame-size 8000 "$WORK/payload.bin" "$WORK/tx.wav" | sed 's/^/  /'
"$W" sim "$WORK/tx.wav" "$WORK/rx.wav" -snr 11 -room hall -ppm -180 -gain 0.3 \
     -tone 2600:-3 -hum-db 10 -bursts 4 -burst-ms 25 -burst-db 6 -lead 1.1 -tail 0.6 -rate 44100 -seed 7 | sed 's/^/  /'
"$W" recv -v -o "$WORK/out" -report "$WORK/link.html" "$WORK/rx.wav" | sed 's/^/  /'
cmp "$WORK/payload.bin" "$WORK/out/payload.bin" && pass "20 kB recovered byte-exact (hall echoes, −180 ppm, tone, hum, bursts, 44.1 kHz)"

echo "== probe"
"$W" probe -gen "$WORK/probe.wav" >/dev/null
"$W" sim "$WORK/probe.wav" "$WORK/probe_rx.wav" -snr 15 -room room -ppm 50 >/dev/null
"$W" probe "$WORK/probe_rx.wav" | sed 's/^/  /'

echo "== calibration sweep (room multipath, 100 ppm, 10 × 1 KiB per point)"
"$W" sweep -snr 0:20:1 -trials 10 -payload 1024 -o "$WORK/sweep.html" -json "$WORK/sweep.json" | tee "$WORK/sweep.txt" | sed 's/^/  /'
# each profile must be error-free at its advertised MinSNR + 1 dB
"$W" profiles | awk 'NR>1 && NF==6 {print $1, $5}' | while read -r name min; do
  th=$(awk -v n="$name" '$1==n {for(i=1;i<=NF;i++) if($i=="from") {print $(i+1); exit}}' "$WORK/sweep.txt")
  if [ "$th" = "not" ] || [ "$(echo "$th > $min + 1" | bc)" = 1 ]; then
    echo "  ✗ $name: error-free only from $th dB, advertised $min dB"; exit 1
  fi
  pass "$name error-free from $th dB (advertised $min dB)"
done
echo
echo "ALL CHECKS PASSED"
