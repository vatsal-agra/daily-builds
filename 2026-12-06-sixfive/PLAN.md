# Sixfive — PLAN

## Concept
A complete MOS 6502 toolchain in dependency-free JavaScript (Node 22 + browser): a cycle-counting CPU
emulator with all 151 official opcodes (incl. BCD decimal mode and the page-cross / branch cycle
penalties), a two-pass macro-less assembler, a disassembler, a debugger, and a browser "fantasy
computer" with a memory-mapped 32x32 colour display and keyboard that runs real assembly programs
(Snake, written in 6502 assembly and assembled by our own assembler in the browser).

## Why it's interesting
The repo has a RISC-V pipeline sim and an x86 JIT but no 8-bit CPU. The 6502 is famously quirky
(decimal mode, JMP-indirect page bug, BRK/B-flag semantics, ADC/SBC overflow, zero-page wrap).
Getting every one of those right and *proving* it is the challenge. Same core runs in Node and the browser.

## Architecture
- `src/opcodes.js` — single table: opcode -> mnemonic, addressing mode, base cycles, page-cross flag. Used by CPU, assembler AND disassembler (so they cannot disagree).
- `src/cpu.js` — CPU class over a bus {read, write}; step(), cycle counting, IRQ/NMI/RESET, interrupts.
- `src/assembler.js` — tokenizer + two-pass assembler: labels, local labels, `.org .byte .word .text .fill .equ`, expressions (+ - * / & | < > hex/bin/char), zero-page vs absolute auto-selection, branch range checks, listing + symbol table, line-numbered errors.
- `src/disasm.js` — disassembler with label-aware output, round-trips with assembler.
- `src/machine.js` — memory map: RAM, display at $0200-$05FF (32x32, 16-colour palette), keyboard at $FF, random at $FE (like the well-known easy6502 layout), frame/vblank handling.
- `src/debugger.js` — breakpoints, watchpoints, step/over/run-until, trace, per-opcode profiler.
- `cli.js` — `asm`, `dis`, `run`, `trace`, `prof` subcommands.
- `web/` — single-page UI: editor, assemble/run/step, canvas display, registers, flags, memory hexdump, disassembly view, breakpoints.
- `programs/` — snake.asm, fib.asm, primes.asm, bcd.asm, etc.

## Features
1. **[required] CPU core**: 151 official opcodes, all addressing modes, exact flags, decimal mode, JMP-indirect bug, zero-page wrap, interrupts, cycle counts incl. page-cross & branch penalties.
2. **[required] Assembler**: two-pass, labels, expressions, directives, auto zp/abs, errors with line numbers, listing, symbol table.
3. **[required] Disassembler** + round-trip guarantee (asm -> bytes -> dis -> asm -> identical bytes), all 151 opcodes.
4. **[required] Browser machine**: memory-mapped colour display + keyboard + RNG, runs Snake written in asm, assembled live in the browser.
5. **[stretch] Debugger/CLI**: breakpoints, watchpoints, trace output, step-over, per-opcode and per-address profiler.
6. **[stretch] Self-checking functional test program**: a 6502 assembly test suite (written in our assembler) exercising ALU/flags/branches/stack on the emulated CPU, reporting pass/fail via memory.
7. **[stretch] Cycle-exact timing report**: static cycle estimator for a routine vs measured.
