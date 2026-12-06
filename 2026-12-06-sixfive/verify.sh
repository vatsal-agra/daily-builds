#!/usr/bin/env bash
# Runnable demo + verification of every Sixfive feature. Exits non-zero on the first failure.
set -u
cd "$(dirname "$0")"
pass=0; fail=0
check() { # check "name" command...
  local name="$1"; shift
  if out=$("$@" 2>&1); then echo "  ok   $name"; pass=$((pass+1)); else echo "  FAIL $name"; echo "$out" | sed 's/^/       /'; fail=$((fail+1)); fi
}
expect() { # expect "name" "regex" command...
  local name="$1" re="$2"; shift 2
  if out=$("$@" 2>&1) && echo "$out" | grep -Eq -- "$re"; then echo "  ok   $name"; pass=$((pass+1)); else echo "  FAIL $name (wanted /$re/)"; echo "$out" | head -5 | sed 's/^/       /'; fail=$((fail+1)); fi
}
echo "== 1. CPU core"
check  "unit + exhaustive ALU tests (cpu.test.js)"        node --test test/cpu.test.js
expect "6502 self-test program runs on the emulator"       '0 failed'            node cli.js test
echo "== 2. Assembler"
check  "assembler tests (asm.test.js)"                     node --test test/asm.test.js
for p in snake life primes fib plasma selftest; do
  expect "assemble programs/$p.asm"                        'assembled [0-9]+ bytes' node cli.js asm programs/$p.asm
done
expect "listing + symbols output"                          'start +\$0600'       node cli.js asm programs/fib.asm --symbols
expect "errors are line-numbered and exit status is 1" 'line 2: unknown mnemonic.*rc=1' bash -c "printf 'NOP\nFOO\n' > /tmp/sixfive-v.asm; out=\$(node cli.js asm /tmp/sixfive-v.asm 2>&1); rc=\$?; echo \"\$out rc=\$rc\" | tr '\n' ' '"
echo "== 3. Disassembler"
expect "disassemble a program"                             'JSR \$[0-9A-F]{4}'   node cli.js dis programs/snake.asm
expect "re-assemblable source with labels"                 'L_[0-9A-F]{4}:'      node cli.js dis programs/fib.asm --source
check  "round-trip all 151 opcodes (asm.test.js)"          node --test --test-name-pattern="round trip" test/asm.test.js
echo "== 4. Machine / programs"
check  "programs vs independent JS references (programs.test.js)" node --test test/programs.test.js
expect "primes screen dump"                                'stopped .*BRK'       node cli.js run programs/primes.asm --screen
expect "fib(32)=2178309 left in packed BCD (zero page 0x10)"         '\$0010: 09 83 17 02' node cli.js run programs/fib.asm --dump 0x10:4
expect "snake runs headless with keys"                     'cycle limit'         node cli.js run programs/snake.asm --cycles 800000 --keys sdaw
check  "web UI end-to-end in headless Chromium (ui.test.js)" env NODE_PATH="$(npm root -g 2>/dev/null)" node --test test/ui.test.js
echo "== 5. Debugger / profiler / timing (stretch)"
expect "trace with breakpoint"                             'breakpoint at'       node cli.js trace programs/fib.asm --break draw
expect "profile"                                           'hottest addresses'   node cli.js prof programs/snake.asm --cycles 200000
expect "cycle analysis (static vs measured)"               'static:.*measured:|static:' bash -c "node cli.js time programs/snake.asm pixaddr; node cli.js time programs/snake.asm pixaddr | grep -q measured"
check  "stretch tests (stretch.test.js)"                   node --test test/stretch.test.js
echo "== 6. Review regressions"
check  "review.test.js"                                    node --test test/review.test.js
echo "== full suite"
check  "node --test (all)"                                 env NODE_PATH="$(npm root -g 2>/dev/null)" node --test test/*.test.js*.test.js
echo
echo "passed: $pass  failed: $fail"
[ "$fail" -eq 0 ]
