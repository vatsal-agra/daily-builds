#!/usr/bin/env bash
# Chorale verification gate: unit/feature tests, then a demo run of every command
# that regenerates the sample outputs in samples/ and checks their properties.
set -euo pipefail
cd "$(dirname "$0")"
PY=${PYTHON:-python3}
echo "== unit + feature tests =="
(cd tests && CHORALE_FUZZ=${CHORALE_FUZZ:-60} $PY -m unittest -q 2>&1 | tail -4)

echo "== demo: every command =="
mkdir -p samples
fail=0
step() { printf '  %-58s' "$1"; }
ok() { echo "ok"; }
bad() { echo "FAIL: $1"; fail=1; }

for m in old_hundredth ode_to_joy evening_hymn st_anne_like; do
  step "harmonize $m (0 checker errors)"
  out=$($PY -m chorale harmonize examples/$m.txt --svg samples/$m.svg --midi samples/$m.mid --xml samples/$m.musicxml --out samples/$m.satb.txt 2>/dev/null)
  echo "$out" | grep -q "'errors': 0" && ok || bad "$out"
done

step "re-grade a harmonization written to disk"
$PY -m chorale check samples/old_hundredth.satb.txt >/dev/null && ok || bad "check failed"

step "harmonize -k 3 --chromatic (3 distinct alternatives)"
n=$($PY -m chorale harmonize examples/old_hundredth.txt -k 3 --chromatic | grep -c '^R:')
[ "$n" = 3 ] && ok || bad "got $n"

step "grade the planted student exercise (exit 1, 9 errors)"
set +e; out=$($PY -m chorale check examples/student_exercise.txt --svg samples/student_exercise_graded.svg 2>/dev/null); code=$?; set -e
[ $code = 1 ] && echo "$out" | grep -q "errors: 9" && ok || bad "code $code"

step "figured bass realization (0 errors)"
$PY -m chorale figured examples/figured_bass.txt --svg samples/figured_bass.svg --out samples/figured_bass.satb.txt 2>/dev/null | grep -q "'errors': 0" && ok || bad "figured"

step "counterpoint above + below (0 species errors)"
a=$($PY -m chorale counterpoint examples/cantus_dorian.txt --svg samples/counterpoint_above.svg 2>/dev/null)
b=$($PY -m chorale counterpoint examples/cantus_dorian.txt --below --svg samples/counterpoint_below.svg 2>/dev/null)
echo "$a$b" | grep -c "0 errors" | grep -q 2 && ok || bad "counterpoint"

step "web studio answers all four endpoints"
$PY - <<'PYEOF' && ok || bad "server"
import json, threading, urllib.request, sys
sys.path.insert(0, ".")
from http.server import ThreadingHTTPServer
from chorale.server import Handler
h = ThreadingHTTPServer(("127.0.0.1", 0), Handler); threading.Thread(target=h.serve_forever, daemon=True).start()
base = f"http://127.0.0.1:{h.server_address[1]}"
ex = {e["mode"]: e["text"] for e in json.loads(urllib.request.urlopen(base + "/api/examples").read())}
for mode, text in ex.items():
    req = urllib.request.Request(f"{base}/api/{mode}", json.dumps({"text": text}).encode())
    r = json.loads(urllib.request.urlopen(req).read())["results"][0]
    assert r["svg"].startswith("<svg") and r["events"], mode
h.shutdown()
PYEOF

step "all sample SVG / MusicXML files are well-formed XML"
$PY -c "
import glob, xml.dom.minidom
fs = glob.glob('samples/*.svg') + glob.glob('samples/*.musicxml')
[xml.dom.minidom.parse(f) for f in fs]; assert len(fs) >= 10, fs" && ok || bad "xml"

if [ $fail = 0 ]; then echo "== ALL GREEN =="; else echo "== FAILURES =="; exit 1; fi
