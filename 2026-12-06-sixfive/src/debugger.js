import { disasmOne, formatLine } from './disasm.js';
import { FLAG } from './cpu.js';

const hex = (n, w = 4) => n.toString(16).toUpperCase().padStart(w, '0');
export function flagString(p) { return 'NV-BDIZC'.split('').map((ch, i) => (p & (0x80 >> i)) ? ch : ch.toLowerCase()).join(''); }

export class Debugger {
  constructor(machine) {
    this.m = machine;
    this.breakpoints = new Set();
    this.watchpoints = new Map(); // addr -> 'r'|'w'|'rw'
    this.stopReason = '';
    this.opCounts = {};      // mnemonic -> {count, cycles}
    this.addrCycles = new Map(); // pc -> cycles
    this._hit = null;
    this.skipBpAt = -1;      // PC we last stopped at: exempt once so resuming steps off it
    machine.onWrite = (a, v) => { const w = this.watchpoints.get(a); if (w && w.includes('w') && !this._hit) this._hit = `write $${hex(v, 2)} to $${hex(a)}`; };
    machine.onRead = (a) => { const w = this.watchpoints.get(a); if (w && w.includes('r') && !this._hit) this._hit = `read of $${hex(a)}`; };
  }
  addBreakpoint(a) { if (!Number.isInteger(a) || a < 0 || a > 0xFFFF) throw new Error(`bad breakpoint address ${a}`); this.breakpoints.add(a); }
  removeBreakpoint(a) { this.breakpoints.delete(a); }
  addWatch(a, kind = 'w') { if (!['r', 'w', 'rw'].includes(kind)) throw new Error('watch kind must be r, w or rw'); this.watchpoints.set(a, kind); }
  state() { const c = this.m.cpu; return `PC=${hex(c.pc)} A=${hex(c.a, 2)} X=${hex(c.x, 2)} Y=${hex(c.y, 2)} SP=${hex(c.sp, 2)} ${flagString(c.p)} CYC=${c.cycles}`; }
  /** Execute a single instruction, recording profile data. Returns false if the machine stopped. */
  stepOnce() {
    const c = this.m.cpu, pc = c.pc;
    const before = c.cycles;
    this._hit = null;
    const ok = this.m.step();
    if (!ok) { this.stopReason = 'BRK reached'; return false; }
    const d = c.lastOp, used = c.cycles - before;
    const e = (this.opCounts[d.name] ||= { count: 0, cycles: 0 });
    e.count++; e.cycles += used;
    this.addrCycles.set(pc, (this.addrCycles.get(pc) || 0) + used);
    return true;
  }
  /** Step over: run until the instruction after the current one (skipping JSR bodies). */
  stepOver() {
    const c = this.m.cpu;
    const d = disasmOne((a) => this.m.mem[a], c.pc);
    if (d.name !== 'JSR') return this.stepOnce();
    const target = (c.pc + 3) & 0xFFFF, depth = c.sp;
    let guard = 0;
    while (guard++ < 5_000_000) {
      if (!this.stepOnce()) return false;
      if (c.pc === target && c.sp >= depth) return true;
      if (this._hit) { this.stopReason = this._hit; return false; }
      if (this.breakpoints.has(c.pc)) { this.stopReason = `breakpoint at $${hex(c.pc)}`; this.skipBpAt = c.pc; return false; }
    }
    this.stopReason = 'step-over limit'; return false;
  }
  /** Run until breakpoint/watch/BRK/cycle limit. */
  run(maxCycles) {
    const c = this.m.cpu, start = c.cycles;
    while (c.cycles - start < maxCycles) {
      if (this.breakpoints.has(c.pc) && c.pc !== this.skipBpAt) { this.stopReason = `breakpoint at $${hex(c.pc)}`; this.skipBpAt = c.pc; return this.stopReason; }
      this.skipBpAt = -1;
      try { if (!this.stepOnce()) return this.stopReason; } catch (e) { this.stopReason = e.message; return this.stopReason; }
      if (this._hit) { this.stopReason = `watchpoint: ${this._hit}`; return this.stopReason; }
    }
    this.stopReason = 'cycle limit'; return this.stopReason;
  }
  /** Produce a trace (one line per instruction) until a stop condition or maxLines. */
  trace(maxCycles, maxLines = 1000) {
    const c = this.m.cpu, start = c.cycles, lines = [];
    this.stopReason = 'cycle limit';
    while (c.cycles - start < maxCycles) {
      if (this.breakpoints.has(c.pc) && c.pc !== this.skipBpAt) { this.stopReason = `breakpoint at $${hex(c.pc)}`; this.skipBpAt = c.pc; break; }
      this.skipBpAt = -1;
      if (lines.length >= maxLines) { this.stopReason = `trace truncated at ${maxLines} lines`; break; }
      const d = disasmOne((a) => this.m.mem[a], c.pc);
      const pre = this.state();
      lines.push(`${formatLine(d).padEnd(26)} ${pre}`);
      try { if (!this.stepOnce()) break; } catch (e) { this.stopReason = e.message; break; }
      if (this._hit) { this.stopReason = `watchpoint: ${this._hit}`; break; }
    }
    return lines;
  }
  profileRun(maxCycles) { return this.run(maxCycles); }
  profileReport(symbols = {}, top = 8) {
    const total = Object.values(this.opCounts).reduce((s, e) => s + e.cycles, 0) || 1;
    const insns = Object.values(this.opCounts).reduce((s, e) => s + e.count, 0);
    const rows = Object.entries(this.opCounts).sort((a, b) => b[1].cycles - a[1].cycles);
    const lines = [`${insns} instructions, ${total} cycles (CPI ${(total / Math.max(insns, 1)).toFixed(2)}), stop: ${this.stopReason}`, '', 'opcode   count    cycles   share'];
    for (const [n, e] of rows) lines.push(`${n.padEnd(6)} ${String(e.count).padStart(8)} ${String(e.cycles).padStart(9)} ${(100 * e.cycles / total).toFixed(1).padStart(6)}%`);
    const byAddr = [...this.addrCycles.entries()].sort((a, b) => b[1] - a[1]).slice(0, top);
    const rev = {}; for (const [k, v] of Object.entries(symbols)) rev[v] = k;
    lines.push('', 'hottest addresses:');
    for (const [a, cy] of byAddr) { const d = disasmOne((x) => this.m.mem[x], a); lines.push(`$${hex(a)} ${(rev[a] || '').padEnd(10)} ${d.text.padEnd(16)} ${String(cy).padStart(9)} cycles ${(100 * cy / total).toFixed(1)}%`); }
    return lines.join('\n');
  }
}
