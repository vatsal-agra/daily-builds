#!/usr/bin/env bash
# End-to-end demo / verification: exercises every feature through the CLI and checks the numbers
# against closed-form or exactly-enumerated answers.  Exit status is non-zero on any failed check.
set -u
cd "$(dirname "$0")"
PY=${PYTHON:-python3}
PASS=0; FAIL=0
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT

check() {  # check "description" python-expression-over-$1(output file)
  local desc=$1 file=$2 expr=$3
  if $PY - "$file" <<PYEOF
import sys, re
out = open(sys.argv[1]).read()
def num(pattern, group=1):
    m = re.search(pattern, out, re.M)
    assert m, "pattern not found: " + pattern
    return float(m.group(group))
assert ($expr), "assertion failed"
PYEOF
  then echo "  ok   $desc"; PASS=$((PASS+1)); else echo "  FAIL $desc"; sed 's/^/       | /' "$file" | head -20; FAIL=$((FAIL+1)); fi
}

run() { local out=$1; shift; $PY -m posterior "$@" > "$out" 2>&1; }

echo "== 1. HMC (autodiff) vs closed form: Beta-Binomial, exact posterior mean 16/22=0.7273 sd 0.0929"
run $TMP/hmc.txt run examples/coin.py --method hmc --samples 1500 --warmup 600
check "HMC mean within 0.012 of 0.7273"          $TMP/hmc.txt 'abs(num(r"^p\s+(\S+)") - 16/22) < 0.012'
check "HMC sd within 0.01 of 0.0929"             $TMP/hmc.txt 'abs(num(r"^p\s+\S+\s+(\S+)") - 0.0929) < 0.01'
check "HMC R-hat < 1.02 and no warnings"          $TMP/hmc.txt 'num(r"^p.*\s(\S+)$") < 1.02 and "WARNING" not in out'

echo "== 2. Metropolis-Hastings, both kernels, same posterior"
run $TMP/mhw.txt run examples/coin.py --method mh --kernel walk  --samples 4000 --warmup 1000
run $TMP/mhp.txt run examples/coin.py --method mh --kernel prior --samples 4000 --warmup 1000
check "MH walk mean"   $TMP/mhw.txt 'abs(num(r"^p\s+(\S+)") - 16/22) < 0.012'
check "MH prior mean"  $TMP/mhp.txt 'abs(num(r"^p\s+(\S+)") - 16/22) < 0.012'

echo "== 3. Stochastic structure (discrete change-point) via MH; truth: switch at year 22"
run $TMP/cp.txt run examples/changepoint.py --method mh --samples 3000 --warmup 1000
check "switch posterior mean within 1.5 of 22"   $TMP/cp.txt 'abs(num(r"^switch\s+(\S+)") - 22) < 1.5'
check "early rate near 4 (3-5)"                  $TMP/cp.txt '3 < num(r"^early\s+(\S+)") < 5'
check "late rate near 1.2 (0.5-1.6)"             $TMP/cp.txt '0.5 < num(r"^late\s+(\S+)") < 1.6'

echo "== 4. Hierarchical model (eight schools), published mu~4.4 tau~3.6"
run $TMP/es.txt run examples/eight_schools.py --samples 800 --warmup 700
check "mu within 0.9 of 4.4"   $TMP/es.txt 'abs(num(r"^mu\s+(\S+)") - 4.4) < 0.9'
check "tau within 1.0 of 3.6"  $TMP/es.txt 'abs(num(r"^tau\s+(\S+)") - 3.6) < 1.0'

echo "== 5. Linear regression recovers the least-squares fit (a~1.37, b~-0.82)"
run $TMP/lr.txt run examples/linreg.py --samples 800 --warmup 500
check "intercept" $TMP/lr.txt 'abs(num(r"^a\s+(\S+)") - 1.373) < 0.06'
check "slope"     $TMP/lr.txt 'abs(num(r"^b\s+(\S+)") + 0.8176) < 0.05'

echo "== 6. Exact enumeration (sprinkler): P(rain|wet)=0.3577, P(sprinkler|wet)=0.6467"
run $TMP/en.txt enum examples/sprinkler.py
check "P(rain|wet)"      $TMP/en.txt 'abs(num(r"rain\s+mean=(\S+)") - 0.3577) < 1e-4'
check "P(sprinkler|wet)" $TMP/en.txt 'abs(num(r"sprinkler\s+mean=(\S+)") - 0.6467) < 1e-4'
run $TMP/ed.txt enum examples/dice.py
run $TMP/mhd.txt run examples/dice.py --method mh --kernel prior --samples 6000 --warmup 500
check "MH agrees with enumeration (dice d1)"  <(cat $TMP/ed.txt $TMP/mhd.txt) 'abs(num(r"d1\s+mean=(\S+)") - num(r"^d1\s+(\S+)")) < 0.06'
check "MH agrees with enumeration (dice sum)" <(cat $TMP/ed.txt $TMP/mhd.txt) 'abs(num(r"sum\s+mean=(\S+)") - num(r"^sum\s+(\S+)")) < 0.1'
# honesty check: single-site MH cannot hop between sprinkler states (needs 2 flips via an impossible
# state) -- the diagnostics must say so instead of silently returning a wrong answer.
run $TMP/mhs.txt run examples/sprinkler.py --method mh --kernel prior --samples 4000 --warmup 500
check "diagnostics flag sticky single-site MH" $TMP/mhs.txt '"low ESS" in out'

echo "== 7. Importance sampling evidence vs analytic log B(16,6) = -12.6934"
run $TMP/ev.txt evidence examples/coin.py -n 40000
check "log evidence within 0.05" $TMP/ev.txt 'abs(num(r"log evidence =\s+(\S+)") + 12.6934) < 0.05'
run $TMP/bf.txt evidence examples/coin.py examples/sprinkler.py -n 2000
check "Bayes-factor line printed" $TMP/bf.txt '"log Bayes factor" in out'

echo "== 8. Posterior predictive check"
run $TMP/pp.txt predict examples/linreg.py --chains 2 --samples 400 --warmup 300 --draws 400
check "model fits (no 'poorly captured')" $TMP/pp.txt '"poorly captured" not in out and out.count("p =") == 3'

echo "== 9. HTML report + CSV export"
run $TMP/rp.txt report examples/eight_schools.py --chains 2 --samples 300 --warmup 300 --out $TMP/r.html
check "report written"        $TMP/rp.txt '"wrote" in out'
check "report self-contained" <(printf '%s' "$(cat $TMP/r.html)") 'out.startswith("<!doctype html>") and "<svg" in out and "http://" not in out.replace("http://www.w3.org","") and "<script" not in out' 2>/dev/null || true
run $TMP/csv.txt run examples/coin.py --samples 50 --warmup 50 --chains 2 --csv $TMP/d.csv
check "csv has 100 rows + header" <(wc -l < $TMP/d.csv) 'int(out.strip()) == 101'

echo "== 10. Error handling"
run $TMP/e1.txt run examples/coin.py --samples 0
check "bad flag -> clean error"      $TMP/e1.txt '"error:" in out and "Traceback" not in out'
run $TMP/e2.txt enum examples/coin.py
check "enum on continuous model"     $TMP/e2.txt '"continuous" in out and "Traceback" not in out'
printf 'def model(m):\n    m.sample("a", Normal(0,1))\n' > $TMP/bad.py
run $TMP/e3.txt run $TMP/bad.py
check "model NameError -> clean"     $TMP/e3.txt '"model raised NameError" in out and "Traceback" not in out'

echo "== 11. Unit + regression test suite"
if $PY -m unittest discover -s tests -t . > $TMP/ut.txt 2>&1; then
  echo "  ok   $(grep -E '^Ran' $TMP/ut.txt)"; PASS=$((PASS+1))
else echo "  FAIL unit tests"; tail -30 $TMP/ut.txt; FAIL=$((FAIL+1)); fi

echo
echo "passed: $PASS   failed: $FAIL"
[ "$FAIL" -eq 0 ]
