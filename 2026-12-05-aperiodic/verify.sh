#!/usr/bin/env bash
# End-to-end verification of every feature: unit tests, CLI behaviour, rendered artefacts, browser viewer.
set -u
cd "$(dirname "$0")"
pass=0; fail=0
TMP=$(mktemp -d)
ok()  { echo "  ok   $1"; pass=$((pass+1)); }
bad() { echo "  FAIL $1"; fail=$((fail+1)); }
check() { local name=$1; shift; if "$@" >"$TMP/out" 2>&1; then ok "$name"; else bad "$name"; sed 's/^/       /' "$TMP/out" | tail -15; fi; }
has()   { local name=$1 pat=$2; shift 2; if "$@" >"$TMP/out" 2>&1 && grep -Eq -- "$pat" "$TMP/out"; then ok "$name"; else bad "$name (missing /$pat/)"; sed 's/^/       /' "$TMP/out" | tail -6; fi; }
fails() { local name=$1 pat=$2; shift 2; if "$@" >"$TMP/out" 2>&1; then bad "$name (should fail)"; elif grep -Eq -- "$pat" "$TMP/out"; then ok "$name"; else bad "$name (wrong error)"; sed 's/^/       /' "$TMP/out" | tail -4; fi; }

echo "== build & static checks"
check "go vet" go vet ./...
check "gofmt clean" test -z "$(gofmt -l .)"
BIN="$TMP/ap"
check "go build" go build -o "$BIN" .

echo "== tests"
check "go test (all, incl. diffraction)" go test -count=1 ./...
check "go test -race (non-diffraction)" go test -race -count=1 -run 'Ring|Subst|Dual|Validator|Census|Ratios|Ribbons|Period|SVG|Viewer|Parse|Neighborhoods' ./...

echo "== feature 1: exact substitution"
has "L6 validates"                       "validation: OK"              "$BIN" check -method subst -level 6
has "golden ratio thick:thin (L9)"       "ratio thick 72° : thin 36° = 1\.6[01]" "$BIN" check -method subst -level 9
has "7 Penrose vertex types"             "7 distinct types"            "$BIN" check -method subst -level 6

echo "== feature 2: de Bruijn dual"
has "Penrose dual validates"             "validation: OK"              "$BIN" check -n 5 -radius 15
has "Ammann-Beenker: 6 vertex types"     "6 distinct types"            "$BIN" check -n 4 -radius 15
has "dodecagonal n=6 validates"          "validation: OK"              "$BIN" check -n 6 -radius 12
has "explicit offsets accepted"          "validation: OK"              "$BIN" check -n 5 -gamma 0.13,0.29,-0.41,0.62,-0.63
"$BIN" gen -n 5 -seed 9 -radius 8 >"$TMP/s1.svg"; "$BIN" gen -n 5 -seed 9 -radius 8 >"$TMP/s2.svg"; "$BIN" gen -n 5 -seed 10 -radius 8 >"$TMP/s3.svg"
check "same seed → identical tiling"     cmp "$TMP/s1.svg" "$TMP/s2.svg"
check "different seed → different tiling" sh -c "! cmp -s '$TMP/s1.svg' '$TMP/s3.svg'"
fails "concurrent lines rejected"        "degenerate offsets"          "$BIN" check -n 5 -gamma 0,0,0,0,0
fails "n out of range"                   "n must be in 3..12"          "$BIN" check -n 2
fails "negative radius"                  "radius must be"              "$BIN" check -radius -4
fails "wrong gamma count"                "needs exactly 5"             "$BIN" check -gamma 1,2
fails "non-numeric gamma"                "ParseFloat"                  "$BIN" check -gamma a,b,c,d,e
fails "substitution level 0"             "level must be"               "$BIN" check -method subst -level 0
fails "unknown method"                   "unknown method"              "$BIN" check -method wat

echo "== feature 3: validator + census"
has "AB square:rhomb ≈ 1/√2"             "ratio square : rhomb 45° = 0\.(69|7[0-4])" "$BIN" check -n 4 -radius 60
has "tiny patch: honest census error"    "no interior vertices"        sh -c "'$BIN' check -n 5 -radius 0.3 2>&1; true"

echo "== feature 4: local isomorphism + rendering"
has "substitution ⊆ dual (depth 2)"      "same local-isomorphism class" "$BIN" iso -level 6 -tilings 10
has "depth 1 also agrees"                "same local-isomorphism class" "$BIN" iso -level 5 -tilings 4 -depth 1
fails "iso bad depth"                    "depth must be"               "$BIN" iso -depth 0
for m in kind orient ribbon vertex; do
  check "svg mode $m" "$BIN" gen -n 5 -radius 9 -color $m -o "$TMP/$m.svg"
  check "svg $m is XML" python3 -c "import xml.dom.minidom,sys;xml.dom.minidom.parse('$TMP/$m.svg')"
done
fails "bad colour mode"                  "unknown colour mode"         "$BIN" gen -color nope

echo "== stretch: ribbons, periodicity, diffraction, viewer"
has "ribbons: substitution"              "5 directions.*at most once"  sh -c "'$BIN' ribbons -method subst -level 6 | tr '\n' ' '"
has "ribbons: AB has 4 directions"       "4 directions"                "$BIN" ribbons -n 4
has "periodicity: Penrose aperiodic"     "aperiodic"                   "$BIN" period -n 5 -radius 20
has "periodicity: n=3 periodic"          "periodic along"              "$BIN" period -n 3 -radius 20
fails "periodicity: tiny patch refused"  "need ≥30"                    "$BIN" period -n 5 -radius 1
has "diffraction symmetry (substitution)" "min 1\.000"                 "$BIN" diffract -method subst -level 6 -o "$TMP/d.png"
check "diffraction png decodes"          python3 -c "
import struct,zlib,sys
b=open('$TMP/d.png','rb').read(); assert b[:8]==b'\x89PNG\r\n\x1a\n'; w,h=struct.unpack('>II',b[16:24]); assert (w,h)==(420,420),(w,h)"
has "AB diffraction 8-fold"              "rotations by π/4"            "$BIN" diffract -n 4 -radius 20
check "html viewer written"              "$BIN" html -n 5 -radius 12 -o "$TMP/v.html"
if command -v node >/dev/null && node -e "require('playwright')" 2>/dev/null; then
  cat >"$TMP/b.js" <<JS
const {chromium}=require('playwright');
(async()=>{const b=await chromium.launch();const p=await b.newPage({viewport:{width:1000,height:700}});
const errs=[];p.on('pageerror',e=>errs.push(e.message));p.on('console',m=>{if(m.type()==='error')errs.push(m.text())});
await p.goto('file://$TMP/v.html');
for(const m of ['kind','orient','ribbon','vertex'])await p.click('button[data-m='+m+']');
await p.mouse.move(500,350);await p.mouse.wheel(0,-500);await p.mouse.down();await p.mouse.move(560,380);await p.mouse.up();
await p.dblclick('canvas');await p.click('#theme');
const legend=await p.textContent('#legend');const stats=await p.textContent('#stats');
if(errs.length){console.log('JS errors',errs);process.exit(1)}
if(!/7 vertex-star types/.test(stats)||legend.length<20){console.log('bad content',stats,legend);process.exit(1)}
await b.close()})().catch(e=>{console.log(e);process.exit(1)})
JS
  check "viewer: 4 modes, zoom, pan, theme, no JS errors" node "$TMP/b.js"
else
  echo "  skip viewer browser test (playwright unavailable)"
fi
fails "viewer refuses nothing-valid (bad n)" "n must be" "$BIN" html -n 99 -o "$TMP/x.html"

echo
echo "passed=$pass failed=$fail"
rm -rf "$TMP"
[ "$fail" -eq 0 ]
