# REVIEW — adversarial pass

Method: re-read every source file as a hostile reviewer, attacked each module with malformed input,
measured performance, drove the browser UI with Playwright (desktop light, mobile dark), and audited
my own tests for assertions that cannot fail. Items marked **(P2)** were already caught by tests during Phase 2
and are listed so the record is honest; the rest were found in this pass.

| # | Sev | Finding | Fix |
|---|-----|---------|-----|
| 1 | high | `serve.js` **crashes the process** on a malformed percent-escape (`/web/%E0%A4%A` → uncaught `URIError`). Reproduced: server died, curl got connection refused. | try/catch → 400. Regression test boots the server and sends the URL. |
| 2 | high | `Debugger.run/trace` skip a breakpoint when a run slice ends exactly on the breakpoint address: every call starts with `first = true`, so the next slice steps over it. In the web UI (one slice per frame) a breakpoint can be silently missed. | Track `skipBpAt` = the PC we last *stopped* at; only that PC is exempt, and only once. Test slices a run at every possible cycle count around a breakpoint. |
| 3 | med | Read-watchpoints fire on **instruction fetches** (`_fetching` was referenced but never set), so watching a code address "reads" it constantly and watching data reports opcode bytes. | CPU marks `fetching` during opcode/operand fetch; the machine bus ignores it for read-watches. Test: data read triggers, fetch from same address does not. |
| 4 | med | Test-suite honesty: the BRK test and the IRQ-masked test contained `|| true` assertions and the BRK test never executed the handler (it stopped at the machine's BRK halt). Vacuous tests = untested code. | Rewrote both: real handler, RTI return-address check ($0603 after BRK at $0601... incl. padding byte), stacked-P B-bit check, masked IRQ test asserts PC advanced normally. |
| 5 | med | **(P2)** `LDA ($10),X` silently assembled as `LDA $10,X` (parenthesised expression + `,X`). Silent mis-assembly is the worst assembler bug. | Fully-parenthesised operands outside the legal indirect forms are rejected with a clear message. |
| 6 | med | **(P2)** A label named `a` made `JSR a` fail ("accumulator" parse); `LDA = 5` defined a symbol called `LDA`; errors found in pass 2 (range checks, undefined symbols) were hidden whenever pass 1 had any error. | `A` is the register only for ASL/LSR/ROL/ROR; symbols may not collide with mnemonics; both passes now report together, sorted by line, without duplicates. |
| 7 | med | CLI: unknown `--options` were silently swallowed (a typo like `--cycels 5` ran with defaults); `run --keys wasd` only used the first character while the help implied a sequence; an illegal opcode printed a bare message without CPU state. | Per-command option whitelist → error; `--keys` types the string one key per `--key-interval` cycles; illegal opcode reports PC/registers and exits 1. |
| 8 | med | Snake: the body ring buffer is 256 entries; at length ≥ 256 head overwrites tail data and corrupts the game. Unreachable in practice but a latent memory-corruption bug in a "complete" program. | Score 200 ends the game as a win (snake turns green, waits for key). Test drives the score counter to 200. |
| 9 | low | Web: **Reset discards breakpoints**; `life.asm` advertises `; speed: 5` but nothing reads it so Life/Plasma crawl at the 1 MHz default (life ≈ 0.5 s/generation, plasma ≈ 1 fps). | Breakpoints survive reset/reassemble; `; speed: N` pragma selects the speed (life 5, plasma 20). |
| 10 | low | Web: overlay hint wraps to two lines on a 390 px screen. | `white-space: nowrap`. |
| 11 | low | `BRK` bookkeeping subtracted 7 cycles then re-added them inside `interrupt()` — correct but needlessly obscure. | Direct implementation. |
| 12 | doc | Fidelity limits were undocumented: no RMW dummy writes, no IRQ-after-CLI one-instruction latency, no unofficial opcodes, branch-taken-IRQ quirk. | Listed in README "Accuracy notes". |

Verified OK (attacked and held): zero-page wrap on `zp,X` and `(zp,X)`; JMP-indirect page bug; B/U flags on PHP/BRK/IRQ/PLP/RTI;
decimal ADC/SBC exhaustively for valid BCD; binary ADC/SBC exhaustively (131k cases each); branch cycle penalties incl. page-cross;
quote-aware comment stripping (`.byte ";"`, `#';'`); `.org` overlap detection; path traversal on `serve.js` (`/web/../cli.js` → 404);
emulation speed (~70 MHz effective, so the 20 MHz UI option has headroom).

Gate: the "fresh run-through" — every row above has a regression test (see `test/review.test.js`) and `npm test` is green.
