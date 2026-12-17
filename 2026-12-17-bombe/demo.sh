#!/usr/bin/env bash
# demo.sh — exercises every feature of the Bombe lab end to end.
# Usage: ./demo.sh          (about 3–4 minutes on 4 cores)
#        QUICK=1 ./demo.sh  (skips the full 60-wheel-order runs)
set -euo pipefail
cd "$(dirname "$0")"
BIN=$(mktemp -d)/bombe
pass=0; fail=0
ok()  { echo "  ✔ $*"; pass=$((pass+1)); }
bad() { echo "  ✘ $*"; fail=$((fail+1)); }
step() { echo; echo "── $* ──"; }

step "build"
go build -o "$BIN" ./cmd/bombe && ok "built $BIN"

step "1. Enigma simulator"
out=$($BIN encrypt --raw AAAAA)
[[ $out == BDZGO ]] && ok "I-II-III AAA/AAA: AAAAA -> BDZGO (published vector)" || bad "got $out"
KEY=(--rotors II-IV-V --rings BUL --pos BLA --plug "AV BS CG DL FU HZ IN KM OW RX")
ct=$($BIN encrypt "${KEY[@]}" --raw "Attack at dawn, hold the bridge")
pt=$($BIN encrypt "${KEY[@]}" --raw "$ct")
[[ $pt == ATTACKATDAWNHOLDTHEBRIDGE ]] && ok "reciprocal: $ct -> $pt" || bad "round trip gave $pt"
m3=$($BIN encrypt --raw --rotors I-II-III "naval traffic")
m4=$($BIN encrypt --raw --reflector B-THIN --rotors BETA-I-II-III --rings AAAA --pos AAAA "naval traffic")
[[ $m3 == "$m4" ]] && ok "M4 (Beta@A, thin B) == M3 (UKW-B): $m4" || bad "M4 compatibility"
if python3 -c "import enigma.machine" 2>/dev/null; then
  V=$(mktemp)
  BOMBE_VECTORS=$V go test ./enigma -run CrossCheck -count=1 >/dev/null
  python3 tests/pyenigma_crosscheck.py "$V" && ok "4000 random vectors match py-enigma" || bad "py-enigma mismatch"
else
  ok "py-enigma not installed: the 300 stored py-enigma vectors are replayed by go test instead"
fi

step "2. crib dragging + menus"
PLAIN="WEATHERREPORTFORTHENORTHSEAWINDFROMTHESOUTHWESTFORCEFIVEVISIBILITYGOODSEASTATEMODERATENOTHINGFURTHERTOREPORT"
SECRET=(--rotors II-V-III --rings DRJ --pos MEU --plug "AQ BW CE DR FT GZ HU IJ KO LP")
CT=$($BIN encrypt "${SECRET[@]}" --raw "$PLAIN")
echo "  intercept: $CT"
$BIN drag --crib WEATHERREPORTFORTHE --top 5 "$CT" | sed 's/^/    /'
$BIN menu --crib WEATHERREPORTFORTHE --at 0 "$CT" | head -3 | sed 's/^/    /'
ok "drag + menu"

step "3+4. Bombe + checking machine (key hidden; true order among decoys)"
out=$($BIN break --quiet --crib WEATHERREPORTFORTHE --at 0 --orders I-II-III,III-V-II,II-V-III,V-IV-I "$CT")
echo "$out" | sed -n '1,9p' | sed 's/^/    /'
grep -q "plug AQ BW CE DR FT GZ HU IJ KO LP" <<<"$out" && grep -q "$PLAIN" <<<"$(echo "$out" | tr -d ' \n')" \
  && ok "exact plugboard and plaintext recovered" || bad "break failed"

if [[ -z ${QUICK:-} ]]; then
  step "3+4. full Bombe run: all 60 wheel orders, random key (demo)"
  $BIN demo --seed 7 --quiet | tail -4 | sed 's/^/    /' && ok "demo recovered the secret key" || bad "demo failed"

  step "crib dragging without a known position"
  # the true position (16) is not among the strongest menus, so try them all
  out=$($BIN break --quiet --crib THENORTHSEAWINDFROM --max-positions 40 --orders II-V-III,I-II-III "$CT" 2>&1) || true
  grep -q "KEY RECOVERED" <<<"$out" && grep -q "crib at 16 verified" <<<"$out" \
    && ok "found the crib position (16) by dragging" || bad "drag break failed"
fi

step "5. ciphertext-only attack (no crib)"
LONG="The convoy left the northern harbour two hours before dawn and turned east along the coast, keeping close to the cliffs where the water is deep and the fog lies longest. By eight o'clock the wind had freshened from the south west and the smaller ships were labouring in the swell. The escort commander signalled that the formation would hold its course until noon and then alter towards the islands, where the tugs were waiting with fuel and fresh water. Lookouts reported a single aircraft very high to the north, but it did not come closer and was lost in the cloud."
LCT=$($BIN encrypt --raw --rotors IV-I-V --rings KCX --pos QOT --plug "BN EW HU JO MZ QS" "$LONG")
out=$($BIN solve --quiet "$LCT" 2>&1) || true
echo "$out" | sed -n '1,4p' | sed 's/^/    /'
grep -q "plug BN EW HU JO MZ QS" <<<"$out" && ok "wheels, rings and plugboard recovered from ciphertext alone" || bad "solve failed"

step "6. browser UI (HTTP API smoke test)"
PORT=$((20000 + RANDOM % 20000))
$BIN serve --addr 127.0.0.1:$PORT >/dev/null 2>&1 &
SPID=$!
trap 'kill $SPID 2>/dev/null || true' EXIT
for _ in $(seq 50); do curl -s "http://127.0.0.1:$PORT/" >/dev/null && break; sleep 0.1; done
curl -s "http://127.0.0.1:$PORT/" | grep -q "Bombe lab" && ok "UI served" || bad "UI not served"
r=$(curl -s -X POST -d '{"key":{"reflector":"B","rotors":"I-II-III"},"text":"aaaaa"}' "http://127.0.0.1:$PORT/api/encrypt")
grep -q '"output":"BDZGO"' <<<"$r" && ok "API /api/encrypt" || bad "API encrypt: $r"
kill $SPID

step "7. M4 Bombe (Greek wheel searched)"
M4CT=$($BIN encrypt --raw --reflector B-THIN --rotors BETA-II-IV-I --rings HAQX --pos RCSD --plug "AT BL DF GJ HM NW OP QY RZ VX" "$PLAIN")
out=$($BIN break --quiet --greek BETA --orders II-IV-I --crib WEATHERREPORTFORTHE --at 0 "$M4CT")
grep -q "plug AT BL DF GJ HM NW OP QY RZ VX" <<<"$out" && ok "M4 key recovered: $(grep -m1 'B-THIN' <<<"$out" | xargs)" || bad "M4 break failed"

step "8. diagonal-board experiment"
$BIN experiment --trials 4 | sed 's/^/    /'
ok "experiment ran"

step "unit + regression tests"
go test ./... -count=1 2>&1 | sed 's/^/    /' && ok "go test ./..." || bad "go test failed"

echo
echo "demo.sh: $pass passed, $fail failed"
[[ $fail -eq 0 ]]
