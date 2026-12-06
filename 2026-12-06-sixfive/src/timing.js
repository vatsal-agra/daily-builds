import { DECODE, BRANCHES } from './opcodes.js';

/**
 * Static cycle analysis of a routine entered with JSR and left with RTS.
 * Walks the control-flow graph; branch costs are exact (target page is known statically),
 * indexed reads contribute +0 / +1 page-cross cycles to min / max, JSR adds the callee's cost.
 * Returns { bounded, min, max, reason }. A loop, recursion, JMP (ind), RTI/BRK or an illegal opcode
 * makes the cost unbounded (reported, never guessed).
 */
export function analyzeCycles(read, entry) {
  const memo = new Map();
  const inProgress = new Set();
  const fail = (reason) => ({ bounded: false, reason });

  function walk(addr) {
    if (memo.has(addr)) return memo.get(addr);
    if (inProgress.has(addr)) return fail(`loop or recursion through $${addr.toString(16).toUpperCase().padStart(4, '0')}`);
    inProgress.add(addr);
    const r = step(addr);
    inProgress.delete(addr);
    memo.set(addr, r);
    return r;
  }
  function step(addr) {
    const d = DECODE[read(addr) & 0xFF];
    if (!d) return fail(`illegal opcode at $${addr.toString(16)}`);
    const b1 = read((addr + 1) & 0xFFFF) & 0xFF, b2 = read((addr + 2) & 0xFFFF) & 0xFF;
    const next = (addr + d.len) & 0xFFFF;
    const extraMax = d.cross ? 1 : 0;
    const seq = (cmin, cmax, to) => {
      const t = walk(to); if (!t.bounded) return t;
      return { bounded: true, min: cmin + t.min, max: cmax + t.max };
    };
    if (d.name === 'RTS') return { bounded: true, min: d.cycles, max: d.cycles };
    if (d.name === 'RTI' || d.name === 'BRK') return fail(`${d.name} inside routine`);
    if (d.name === 'JMP') { if (d.mode === 'ind') return fail('JMP (indirect) target is dynamic'); return seq(d.cycles, d.cycles, b1 | (b2 << 8)); }
    if (d.name === 'JSR') {
      const callee = walk(b1 | (b2 << 8)); if (!callee.bounded) return callee;
      const rest = walk(next); if (!rest.bounded) return rest;
      return { bounded: true, min: d.cycles + callee.min + rest.min, max: d.cycles + callee.max + rest.max };
    }
    if (BRANCHES.has(d.name)) {
      const target = (next + (b1 & 0x80 ? b1 - 256 : b1)) & 0xFFFF;
      const takenCost = 3 + ((next & 0xFF00) !== (target & 0xFF00) ? 1 : 0);
      const a = walk(next), t = walk(target);
      if (!a.bounded) return a; if (!t.bounded) return t;
      return { bounded: true, min: Math.min(2 + a.min, takenCost + t.min), max: Math.max(2 + a.max, takenCost + t.max) };
    }
    return seq(d.cycles, d.cycles + extraMax, next);
  }
  return walk(entry);
}

/** Measure the real cost of calling `entry` as a subroutine (JSR..RTS inclusive of RTS, excluding the JSR). */
export function measureCycles(machine, entry, { maxCycles = 5_000_000 } = {}) {
  const cpu = machine.cpu;
  const sentinel = 0xFFF8;                  // a harmless return address nobody executes
  const ret = (sentinel - 1) & 0xFFFF;
  cpu.push(ret >> 8); cpu.push(ret & 0xFF);
  cpu.pc = entry;
  const start = cpu.cycles;
  while (cpu.pc !== sentinel) {
    if (cpu.cycles - start > maxCycles) throw new Error('routine did not return within the cycle limit');
    machine.step();
    if (cpu.halted) throw new Error('CPU halted inside routine');
  }
  return cpu.cycles - start;
}
