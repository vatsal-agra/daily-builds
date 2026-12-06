import { DECODE } from './opcodes.js';

export const FLAG = { C: 0x01, Z: 0x02, I: 0x04, D: 0x08, B: 0x10, U: 0x20, V: 0x40, N: 0x80 };
export const VEC = { NMI: 0xFFFA, RESET: 0xFFFC, IRQ: 0xFFFE };

export class IllegalOpcode extends Error {
  constructor(op, pc) { super(`illegal opcode $${op.toString(16).padStart(2, '0').toUpperCase()} at $${pc.toString(16).padStart(4, '0').toUpperCase()}`); this.op = op; this.pc = pc; }
}

export class CPU {
  /** @param bus {read(addr)->byte, write(addr, byte)} */
  constructor(bus) {
    this.bus = bus;
    this.a = 0; this.x = 0; this.y = 0; this.sp = 0xFD; this.pc = 0;
    this.p = FLAG.U | FLAG.I;
    this.cycles = 0;
    this.halted = false;
    this.nmiPending = false;
    this.irqLine = false;
    this.lastOp = null;
    this.fetching = false;
  }
  reset() {
    this.a = this.x = this.y = 0; this.sp = 0xFD; this.p = FLAG.U | FLAG.I;
    this.pc = this.read16(VEC.RESET); this.cycles += 7; this.halted = false;
    this.nmiPending = false;
  }
  read(a) { return this.bus.read(a & 0xFFFF) & 0xFF; }
  write(a, v) { this.bus.write(a & 0xFFFF, v & 0xFF); }
  read16(a) { return this.read(a) | (this.read(a + 1) << 8); }
  // flags
  get(f) { return (this.p & f) !== 0; }
  set(f, on) { this.p = on ? (this.p | f) : (this.p & ~f); }
  nz(v) { this.set(FLAG.Z, (v & 0xFF) === 0); this.set(FLAG.N, (v & 0x80) !== 0); return v & 0xFF; }
  push(v) { this.write(0x100 + this.sp, v); this.sp = (this.sp - 1) & 0xFF; }
  pull() { this.sp = (this.sp + 1) & 0xFF; return this.read(0x100 + this.sp); }
  // `fetching` lets the bus tell instruction/operand fetches apart from data reads (read-watchpoints)
  fetch() { this.fetching = true; const v = this.read(this.pc); this.fetching = false; this.pc = (this.pc + 1) & 0xFFFF; return v; }
  fetch16() { const lo = this.fetch(); return lo | (this.fetch() << 8); }

  nmi() { this.nmiPending = true; }

  /** Push PC and P, set I, jump through `vector`. BRK passes charge=false: its 7 cycles are its table cost. */
  interrupt(vector, brk, charge = true) {
    this.push(this.pc >> 8); this.push(this.pc & 0xFF);
    this.push((this.p | FLAG.U | (brk ? FLAG.B : 0)) & 0xFF);
    this.set(FLAG.I, true);
    this.pc = this.read16(vector);
    if (charge) this.cycles += 7;
  }

  /** Resolve an effective address. Returns address (or -1 for imp/acc); sets this.crossed. */
  ea(mode) {
    this.crossed = false;
    switch (mode) {
      case 'imp': case 'acc': return -1;
      case 'imm': { const a = this.pc; this.pc = (this.pc + 1) & 0xFFFF; return a; }
      case 'zp': return this.fetch();
      case 'zpx': return (this.fetch() + this.x) & 0xFF;
      case 'zpy': return (this.fetch() + this.y) & 0xFF;
      case 'abs': return this.fetch16();
      case 'abx': { const b = this.fetch16(), a = (b + this.x) & 0xFFFF; this.crossed = (b & 0xFF00) !== (a & 0xFF00); return a; }
      case 'aby': { const b = this.fetch16(), a = (b + this.y) & 0xFFFF; this.crossed = (b & 0xFF00) !== (a & 0xFF00); return a; }
      case 'ind': { // NMOS bug: high byte fetched without carry into the page
        const p = this.fetch16();
        const hi = (p & 0xFF00) | ((p + 1) & 0xFF);
        return this.read(p) | (this.read(hi) << 8);
      }
      case 'izx': { const z = (this.fetch() + this.x) & 0xFF; return this.read(z) | (this.read((z + 1) & 0xFF) << 8); }
      case 'izy': {
        const z = this.fetch(); const b = this.read(z) | (this.read((z + 1) & 0xFF) << 8);
        const a = (b + this.y) & 0xFFFF; this.crossed = (b & 0xFF00) !== (a & 0xFF00); return a;
      }
      case 'rel': { const off = this.fetch(); return (this.pc + (off & 0x80 ? off - 256 : off)) & 0xFFFF; }
    }
    throw new Error('bad mode ' + mode);
  }

  adc(m) {
    const a = this.a, c = this.get(FLAG.C) ? 1 : 0;
    const bin = a + m + c;
    if (this.get(FLAG.D)) {
      let al = (a & 0xF) + (m & 0xF) + c;
      if (al >= 0xA) al = ((al + 6) & 0xF) + 0x10;
      let s = (a & 0xF0) + (m & 0xF0) + al; // for N/V: signed high nibble arithmetic
      const sv = ((a & 0xF0) << 24 >> 24) + ((m & 0xF0) << 24 >> 24) + al;
      this.set(FLAG.N, (sv & 0x80) !== 0);
      this.set(FLAG.V, sv < -128 || sv > 127);
      if (s >= 0xA0) s += 0x60;
      this.set(FLAG.C, s >= 0x100);
      this.set(FLAG.Z, (bin & 0xFF) === 0); // NMOS: Z from binary result
      this.a = s & 0xFF;
    } else {
      this.set(FLAG.C, bin > 0xFF);
      this.set(FLAG.V, ((a ^ bin) & (m ^ bin) & 0x80) !== 0);
      this.a = this.nz(bin);
    }
  }
  sbc(m) {
    const a = this.a, c = this.get(FLAG.C) ? 1 : 0;
    const bin = a - m - (1 - c);
    // N,V,Z,C all come from the binary computation on NMOS parts
    const r = bin & 0xFF;
    this.set(FLAG.V, ((a ^ m) & (a ^ r) & 0x80) !== 0);
    this.set(FLAG.C, bin >= 0);
    this.set(FLAG.Z, r === 0); this.set(FLAG.N, (r & 0x80) !== 0);
    if (this.get(FLAG.D)) {
      let al = (a & 0xF) - (m & 0xF) + c - 1;
      if (al < 0) al = ((al - 6) & 0xF) - 0x10;
      let s = (a & 0xF0) - (m & 0xF0) + al;
      if (s < 0) s -= 0x60;
      this.a = s & 0xFF;
    } else this.a = r;
  }
  cmp(r, m) { const d = r - m; this.set(FLAG.C, d >= 0); this.nz(d); }

  /** Execute one instruction (or take a pending interrupt). Returns cycles consumed. */
  step() {
    const start = this.cycles;
    if (this.nmiPending) { this.nmiPending = false; this.interrupt(VEC.NMI, false); return this.cycles - start; }
    if (this.irqLine && !this.get(FLAG.I)) { this.interrupt(VEC.IRQ, false); return this.cycles - start; }
    const pc0 = this.pc;
    const opc = this.fetch();
    const d = DECODE[opc];
    if (!d) { this.pc = pc0; this.halted = true; throw new IllegalOpcode(opc, pc0); }
    this.lastOp = d; this.lastPC = pc0;
    const mode = d.mode;
    const addr = this.ea(mode);
    this.cycles += d.cycles + (d.cross && this.crossed ? 1 : 0);
    const rd = () => this.read(addr);
    const branch = (cond) => {
      if (cond) { this.cycles += 1; if ((this.pc & 0xFF00) !== (addr & 0xFF00)) this.cycles += 1; this.pc = addr; }
    };
    const rmw = (fn) => {
      if (mode === 'acc') this.a = fn(this.a); else this.write(addr, fn(rd()));
    };
    switch (d.name) {
      case 'ADC': this.adc(rd()); break;
      case 'SBC': this.sbc(rd()); break;
      case 'AND': this.a = this.nz(this.a & rd()); break;
      case 'ORA': this.a = this.nz(this.a | rd()); break;
      case 'EOR': this.a = this.nz(this.a ^ rd()); break;
      case 'ASL': rmw((v) => { this.set(FLAG.C, (v & 0x80) !== 0); return this.nz(v << 1); }); break;
      case 'LSR': rmw((v) => { this.set(FLAG.C, (v & 1) !== 0); return this.nz(v >> 1); }); break;
      case 'ROL': rmw((v) => { const c = this.get(FLAG.C) ? 1 : 0; this.set(FLAG.C, (v & 0x80) !== 0); return this.nz((v << 1) | c); }); break;
      case 'ROR': rmw((v) => { const c = this.get(FLAG.C) ? 0x80 : 0; this.set(FLAG.C, (v & 1) !== 0); return this.nz((v >> 1) | c); }); break;
      case 'BCC': branch(!this.get(FLAG.C)); break;
      case 'BCS': branch(this.get(FLAG.C)); break;
      case 'BEQ': branch(this.get(FLAG.Z)); break;
      case 'BNE': branch(!this.get(FLAG.Z)); break;
      case 'BMI': branch(this.get(FLAG.N)); break;
      case 'BPL': branch(!this.get(FLAG.N)); break;
      case 'BVS': branch(this.get(FLAG.V)); break;
      case 'BVC': branch(!this.get(FLAG.V)); break;
      case 'BIT': { const m = rd(); this.set(FLAG.Z, (this.a & m) === 0); this.set(FLAG.N, (m & 0x80) !== 0); this.set(FLAG.V, (m & 0x40) !== 0); break; }
      case 'BRK': this.pc = (this.pc + 1) & 0xFFFF; /* skip padding byte */ this.interrupt(VEC.IRQ, true, false); break;
      case 'CLC': this.set(FLAG.C, false); break;
      case 'CLD': this.set(FLAG.D, false); break;
      case 'CLI': this.set(FLAG.I, false); break;
      case 'CLV': this.set(FLAG.V, false); break;
      case 'SEC': this.set(FLAG.C, true); break;
      case 'SED': this.set(FLAG.D, true); break;
      case 'SEI': this.set(FLAG.I, true); break;
      case 'CMP': this.cmp(this.a, rd()); break;
      case 'CPX': this.cmp(this.x, rd()); break;
      case 'CPY': this.cmp(this.y, rd()); break;
      case 'DEC': this.write(addr, this.nz(rd() - 1)); break;
      case 'INC': this.write(addr, this.nz(rd() + 1)); break;
      case 'DEX': this.x = this.nz(this.x - 1); break;
      case 'DEY': this.y = this.nz(this.y - 1); break;
      case 'INX': this.x = this.nz(this.x + 1); break;
      case 'INY': this.y = this.nz(this.y + 1); break;
      case 'JMP': this.pc = addr; break;
      case 'JSR': { const ret = (this.pc - 1) & 0xFFFF; this.push(ret >> 8); this.push(ret & 0xFF); this.pc = addr; break; }
      case 'RTS': { const lo = this.pull(); const hi = this.pull(); this.pc = (((hi << 8) | lo) + 1) & 0xFFFF; break; }
      case 'RTI': { this.p = (this.pull() & ~FLAG.B) | FLAG.U; const lo = this.pull(); this.pc = lo | (this.pull() << 8); break; }
      case 'LDA': this.a = this.nz(rd()); break;
      case 'LDX': this.x = this.nz(rd()); break;
      case 'LDY': this.y = this.nz(rd()); break;
      case 'STA': this.write(addr, this.a); break;
      case 'STX': this.write(addr, this.x); break;
      case 'STY': this.write(addr, this.y); break;
      case 'NOP': break;
      case 'PHA': this.push(this.a); break;
      case 'PHP': this.push(this.p | FLAG.B | FLAG.U); break;
      case 'PLA': this.a = this.nz(this.pull()); break;
      case 'PLP': this.p = (this.pull() & ~FLAG.B) | FLAG.U; break;
      case 'TAX': this.x = this.nz(this.a); break;
      case 'TAY': this.y = this.nz(this.a); break;
      case 'TXA': this.a = this.nz(this.x); break;
      case 'TYA': this.a = this.nz(this.y); break;
      case 'TSX': this.x = this.nz(this.sp); break;
      case 'TXS': this.sp = this.x; break;
      default: throw new Error('unimplemented ' + d.name);
    }
    return this.cycles - start;
  }
}
