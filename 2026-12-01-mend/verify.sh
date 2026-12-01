#!/usr/bin/env bash
# Runs every test, then a black-box end-to-end exercise of every feature through the real binary.
set -euo pipefail
cd "$(dirname "$0")"
pass=0; fail=0
ok()  { pass=$((pass+1)); printf '  PASS  %s\n' "$1"; }
bad() { fail=$((fail+1)); printf '  FAIL  %s\n' "$1"; }
check() { local name=$1; shift; if "$@" >/dev/null 2>&1; then ok "$name"; else bad "$name"; fi; }
expect_fail() { local name=$1; shift; if "$@" >/dev/null 2>&1; then bad "$name"; else ok "$name"; fi; }

echo "== go vet / unit tests (race detector on)"
check "go vet" go vet ./...
check "go test -race ./..." go test -race -count=1 ./...

T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
go build -o "$T/mend" ./cmd/mend
M="$T/mend"
head -c 300007 /dev/urandom > "$T/file"
: > "$T/empty"

echo "== F1/F2 field + RS decoder (covered by tests above; CLI column mode exercises decoder)"
echo "== F3/F4 cauchy shards via CLI"
check "encode"                   $M encode -k 8 -m 4 -o "$T/c" "$T/file"
check "verify healthy exit 0"    $M verify "$T/c/file"
check "re-encode refused"        bash -c "! $M encode -k 8 -m 4 -o $T/c $T/file"
$M damage -delete 0,9 -flip 3 -truncate 5 "$T/c/file" >/dev/null
check "verify degraded exit 1"   bash -c "$M verify $T/c/file; [ \$? -eq 1 ]"
check "decode from damaged set"  $M decode -o "$T/c.out" "$T/c/file"
check "decoded == original"      cmp "$T/file" "$T/c.out"
expect_fail "decode refuses overwrite" $M decode -o "$T/c.out" "$T/c/file"
check "repair"                   $M repair "$T/c/file"
check "verify healthy again"     $M verify "$T/c/file"
$M damage -delete 0,1,2,3,4 "$T/c/file" >/dev/null
check "lost set: verify exit 2"  bash -c "$M verify $T/c/file; [ \$? -eq 2 ]"
expect_fail "lost set: decode fails" $M decode -f -o "$T/lost.out" "$T/c/file"
check "no partial output"        test ! -e "$T/lost.out"

echo "== edge sizes"
check "empty file round trip"    bash -c "$M encode -k 3 -m 2 -o $T/e $T/empty && $M decode -o $T/e.out $T/e/empty && cmp $T/empty $T/e.out"
printf Z > "$T/one"
check "1 byte, k=1 m=1"          bash -c "$M encode -k 1 -m 1 -o $T/o $T/one && $M damage -delete 0 $T/o/one && $M decode -o $T/o.out $T/o/one && cmp $T/one $T/o.out"
check "max params k=200 m=56"    bash -c "$M encode -k 200 -m 56 -o $T/mx $T/file && $M damage -delete \$(seq -s, 0 55) $T/mx/file && $M decode -o $T/mx.out $T/mx/file && cmp $T/file $T/mx.out"

echo "== stretch: column mode"
check "encode column"            $M encode -mode column -k 6 -m 4 -o "$T/k" "$T/file"
$M damage -silent 2,7 -n 200 "$T/k/file" >/dev/null
check "verify flags silent corruption (exit 1)" bash -c "$M verify $T/k/file | grep -q 'INCONSISTENT'; $M verify $T/k/file >/dev/null; [ \$? -eq 1 ]"
check "decode through silent corruption" $M decode -o "$T/k.out" "$T/k/file"
check "decoded == original (column)"     cmp "$T/file" "$T/k.out"
check "repair locates [2 7]"     bash -c "$M repair $T/k/file | grep -q 'shard(s) \[2 7\]'"
check "healthy after repair"     $M verify "$T/k/file"
$M damage -delete 0 -flip 1 -silent 5 -n 200 "$T/k/file" >/dev/null   # 2 erasures + 1 silent = 4 = m
check "mixed erasures + silent"  bash -c "$M decode -f -o $T/k2.out $T/k/file && cmp $T/file $T/k2.out"

echo "== built-in demo"
check "mend demo"                bash -c "$M demo | grep -q 'DEMO OK'"

echo "== mutation check: break the decoder and prove the tests notice"
cp rs/rs.go "$T/rs.go.bak"
sed -i 's/work\[p\] ^= gf.Div(gf.Mul(X, gf.PolyEval(omega, xi)), den)/work[p] ^= gf.Div(gf.PolyEval(omega, xi), den)/' rs/rs.go
if go test -count=1 ./rs >/dev/null 2>&1; then bad "mutant (Forney X factor dropped) survived"; else ok "mutant killed by rs tests"; fi
cp "$T/rs.go.bak" rs/rs.go
check "restored source passes"   go test -count=1 ./rs

echo
echo "passed=$pass failed=$fail"
[ "$fail" -eq 0 ]
