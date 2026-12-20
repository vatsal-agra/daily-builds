#!/usr/bin/env bash
# Perigee end-to-end demo: exercises every feature through the real CLI, the HTTP API
# and (if Node + Playwright are available) the web UI in headless Chromium.
# Usage: ./demo.sh        (exits non-zero if any check fails)
set -u
cd "$(dirname "$0")"
PY=${PYTHON:-python3}
PORT=${PORT:-8765}
pass=0; fail=0
ok()   { pass=$((pass+1)); printf '  \033[32mPASS\033[0m %s\n' "$1"; }
bad()  { fail=$((fail+1)); printf '  \033[31mFAIL\033[0m %s\n' "$1"; }
check(){ local name=$1; shift; if "$@" >/tmp/perigee-demo.out 2>&1; then ok "$name"; else bad "$name"; sed 's/^/       /' /tmp/perigee-demo.out | tail -5; fi; }
has()  { grep -q -- "$1" /tmp/perigee-demo.out; }
run_has(){ local name=$1 pat=$2; shift 2; "$@" >/tmp/perigee-demo.out 2>&1; if has "$pat"; then ok "$name"; else bad "$name (expected '$pat')"; tail -5 /tmp/perigee-demo.out | sed 's/^/       /'; fi; }

echo "== 1. unit tests"
check "unittest suite" $PY -m unittest discover -s tests

echo "== 2. SGP4/SDP4 against the official verification set"
run_has "666 vectors, error codes [1,1,6,6,4,3,6]" "PASS" $PY -m perigee verify

echo "== 3. TLE ingest + validation"
run_has "bundled catalogs validate" "18 valid\|17 valid" $PY -m perigee validate data/snapshot-2006-06.tle
printf 'BROKEN\n1 25544U 98067A   08264.51782528 -.00002182  00000-0 -11606-4 0  2928\n2 25544  51.6416 247.4627 0006703 130.5360 325.0288 15.72125391563537\n' > /tmp/perigee-bad.tle
run_has "corrupted checksum is located" "column 69 (checksum)" $PY -m perigee validate /tmp/perigee-bad.tle
run_has "catalog summary (SGP4 + SDP4 objects)" "SDP4" $PY -m perigee info

echo "== 4. propagation / ephemeris export"
run_has "table output" "TEME" $PY -m perigee propagate --sat CBERS --minutes 10 --step 120
run_has "CSV export with look angles" "range_rate_km_s" $PY -m perigee propagate --sat CBERS --minutes 5 --step 60 --format csv --lat 51.5 --lon 0
run_has "JSON export" '"rows"' $PY -m perigee propagate --sat XM-3 --minutes 60 --step 600 --format json

echo "== 5. observer geometry + passes"
run_has "ISS passes over London with Doppler" "Doppler for a 145.8 MHz" $PY -m perigee passes --tle data/iss-2008.tle --sat ISS --lat 51.5074 --lon -0.1278 --days 1 --freq 145.8
run_has "visible-pass filter" "visible" $PY -m perigee passes --tle data/iss-2008.tle --sat ISS --lat 51.5074 --lon -0.1278 --days 2 --visible-only
run_has "decay during the window is reported" "decayed" $PY -m perigee passes --sat SL-14 --lat 51 --lon 0 --days 2
run_has "GEO never sets (pass cut by window)" "cut by the search window" $PY -m perigee passes --sat XM-3 --lat 40 --lon -74 --days 2 --start 2006-06-25
run_has "sky snapshot" "sunlit" $PY -m perigee look --time 2006-06-26T00:00Z --lat 40.7 --lon -74

echo "== 6. conjunction screening"
run_has "CBERS 2 vs catalog, 500 km" "closest approach" $PY -m perigee conj --sat CBERS --days 3 --threshold 500

echo "== 7. error handling"
run_has "unknown satellite" "no satellite matches" $PY -m perigee passes --sat NOPE --lat 0 --lon 0
run_has "ambiguous name" "ambiguous" $PY -m perigee info --sat MOLNIYA
run_has "bad latitude" "outside -90..90" $PY -m perigee passes --sat CBERS --lat 95 --lon 0
run_has "bad time" "cannot parse time" $PY -m perigee look --time yesterday --lat 0 --lon 0

echo "== 8. HTTP API"
$PY -m perigee serve --port "$PORT" >/tmp/perigee-demo-server.log 2>&1 &
SRV=$!
trap 'kill $SRV 2>/dev/null' EXIT
for _ in $(seq 50); do curl -s "localhost:$PORT/api/catalog" >/dev/null 2>&1 && break; sleep 0.1; done
T=1151280000
run_has "/api/positions" '"subsolar"' curl -s "localhost:$PORT/api/positions?t=$T&lat=51.5&lon=0"
run_has "/api/track (ground track + footprint)" '"footprint_deg"' curl -s "localhost:$PORT/api/track?sat=28057&t=$T&lat=51.5&lon=0"
run_has "/api/passes with Doppler" '"doppler_hz"' curl -s "localhost:$PORT/api/passes?sat=28057&t=$T&lat=51.5&lon=0&days=1&freq=437.5"
run_has "/api/conjunctions" '"conjunctions"' curl -s "localhost:$PORT/api/conjunctions?sat=28057&t=$T&days=2&threshold=500"
run_has "bad parameter -> 400 JSON" '"error"' curl -s "localhost:$PORT/api/passes?sat=28057&lat=95&lon=0"
run_has "path traversal blocked" "not found" curl -s --path-as-is "localhost:$PORT/../perigee/server.py"

echo "== 9. web UI in headless Chromium"
if command -v node >/dev/null && node -e "require('playwright')" 2>/dev/null; then
  check "UI walkthrough (map, select, passes, sky plot, import, observer, phone)" node tests/ui_test.js "http://127.0.0.1:$PORT/"
else
  echo "  SKIP (node + playwright not available)"
fi

echo
echo "demo: $pass passed, $fail failed"
[ "$fail" -eq 0 ]
