# Sixfive
A MOS 6502 toolchain in dependency-free JavaScript (Node 22 + browser): CPU emulator, assembler,
disassembler, debugger/profiler, and a browser "fantasy computer" with a 32x32 colour display.

**Status: Phase 3 (adversarial review) complete — 12 findings in REVIEW.md, all fixed with regression tests (51 tests green).** Required features working end-to-end:
1. 151-opcode CPU core (`src/cpu.js`) — decimal mode, JMP-indirect bug, interrupts, cycle counts.
2. Two-pass assembler (`src/assembler.js`) — labels, expressions, directives, line-numbered errors.
3. Disassembler (`src/disasm.js`) — round-trips with the assembler for all 151 opcodes.
4. Browser machine (`web/`, `src/machine.js`) — memory-mapped display + keyboard + RNG; runs Snake, Life, Sieve, Fibonacci, Plasma written in 6502 assembly.

Quick start: `npm test` · `node cli.js asm programs/snake.asm --listing` · `node serve.js 8080`
(see PLAN.md; the full README lands in Phase 6).
