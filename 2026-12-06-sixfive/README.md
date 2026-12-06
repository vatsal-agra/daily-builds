# Sixfive — a 6502 toolchain in your browser

A complete **MOS 6502** toolchain in dependency-free JavaScript (Node 22 + browser): a cycle-counting CPU
emulator with all 151 official opcodes, a two-pass assembler, a disassembler, a debugger/profiler, a static
cycle analyzer, and a browser "fantasy computer" with a 32x32 colour display that runs real 6502 assembly —
including **Snake**, **Conway's Life**, a **prime sieve**, **BCD Fibonacci** and a **plasma** effect, all
written in assembly and assembled live by the project's own assembler.

## Run it
```bash
node serve.js 8080            # then open http://localhost:8080/  (WASD / arrow keys for Snake)
npm test                      # 60 tests (node --test); UI test auto-skips without Playwright
./verify.sh                   # runnable demo + verification of every feature (25 checks)

node cli.js asm programs/snake.asm --listing --symbols
node cli.js dis programs/snake.asm            # or --source for re-assemblable text with labels
node cli.js run programs/primes.asm --screen
node cli.js run programs/snake.asm --keys sdaw --key-interval 300000 --cycles 3000000 --screen
node cli.js trace programs/fib.asm --break draw
node cli.js prof  programs/snake.asm --cycles 300000
node cli.js time  programs/snake.asm pixaddr  # static min/max cycles vs measured
node cli.js test                              # 6502 self-test program, run on the emulated CPU
```
No dependencies, no build step. (Playwright is only used by the optional browser test.)

## Features
**Core**
1. **CPU** (`src/cpu.js`, `src/opcodes.js`) — 151 official opcodes, every addressing mode, exact N/V/Z/C flags,
   **BCD decimal mode** (NMOS behaviour incl. quirks on invalid BCD), JMP-indirect page bug, zero-page wrap,
   BRK/IRQ/NMI/RTI with correct B-flag handling, cycle counts with page-cross and branch penalties.
   One opcode table drives CPU, assembler and disassembler so they cannot disagree.
2. **Assembler** (`src/assembler.js`) — two passes, labels, `@local` labels, expressions (`+ - * / % & | ^ << >> < >`,
   hex/binary/char literals, `*` = PC), `.org .byte .word .text .asciiz .fill .align .equ`, automatic zero-page vs
   absolute selection (a 4-digit hex literal forces absolute), branch range checks, listing, symbol table, and
   *all* errors reported with line numbers.
3. **Disassembler** (`src/disasm.js`) — label-aware output; `toSource` emits text that re-assembles byte-for-byte.
   Round-trip is tested for all 151 opcodes across operand edge values.
4. **Browser machine** (`web/`, `src/machine.js`) — memory-mapped 32x32 16-colour display at `$0200`, keyboard at
   `$FF`, RNG at `$FE`; editor with line gutter and error markers, run/pause/step/step-over, register and flag panel,
   disassembly with click-to-toggle breakpoints, memory viewer, symbol table, speed control, light/dark, mobile layout.

**Stretch (all three shipped)**
5. **Debugger / profiler** (`src/debugger.js`) — breakpoints, read/write watchpoints, step-over, instruction trace,
   per-opcode and per-address cycle profile.
6. **6502 self-test program** (`programs/selftest.asm`) — 43 checks written in assembly and executed *by* the
   emulator; mutation-tested (broken CPU behaviour makes it fail).
7. **Static cycle analyzer** (`src/timing.js`) — min/max cycles of a subroutine over its CFG (exact branch/page-cross
   costs, JSR nesting); loops, recursion and dynamic jumps are reported as *unbounded* rather than guessed;
   compared against the measured cost.

## How it was verified
- Binary ADC/SBC checked for all 131 072 input combinations each against an arithmetic oracle; decimal ADC/SBC for
  every valid BCD pair against integer arithmetic.
- Programs checked against independent JS references: sieve vs a JS sieve (all 1024 cells), Fibonacci vs BigInt,
  Life vs a JS torus implementation (12 generations + a glider crossing the wrap), Snake driven by injected keys
  (movement, no-reverse, eating, growth, wall/self collision, restart, win).
- Adversarial review (REVIEW.md): 12 findings, each fixed with a regression test (a server-crashing URL, a debugger
  that could skip breakpoints, read-watchpoints firing on instruction fetches, vacuous `|| true` test assertions, …).

## Accuracy notes (what this is *not*)
Official opcodes only (no illegal/undocumented ones — they raise `IllegalOpcode`). No read-modify-write dummy
writes, no one-instruction IRQ latency after `CLI`, no bus-level cycle stepping. The 65C02 is not modelled.
`BRK` stops the machine only when the IRQ vector is 0 (so tiny programs can simply end with `BRK`).
Snake treats the cell the tail is about to vacate as occupied (documented simplification).

## Why this, today
The repo has an x86 JIT and a RISC-V pipeline but no 8-bit CPU, and 8-bit machines are the best place to see
"every detail matters": decimal mode, the JMP-indirect bug, flag quirks. A toolchain (not just an emulator) makes
the project *usable*: you can write, assemble, debug and watch a program run in one page.

## Where a human could take this next
- Run Klaus Dormann's functional/decimal test ROMs (needs network access I didn't have) and Tom Harte's per-opcode JSON tests.
- Unofficial opcodes (LAX, SAX, DCP, …) and a 65C02 mode; bus-accurate cycle stepping with RMW dummy writes.
- Macros / `.include` / `.if` in the assembler; source-level debugging with listing-based line stepping; undo history.
- Sound (a memory-mapped tone generator), a text-mode console, and a BASIC or Forth written in 6502 assembly.
- An NES/C64-style memory map with bank switching, and a `.prg` loader.
