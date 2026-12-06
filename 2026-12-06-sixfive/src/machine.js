import { CPU, VEC } from './cpu.js';
import { assemble } from './assembler.js';

// Memory map (compatible in spirit with the popular "easy6502" layout):
//   $00FE  random byte (every read returns a new value)
//   $00FF  last key pressed (ASCII code; written by host)
//   $0200-$05FF  32x32 display, one byte per pixel = palette index 0-15
//   $FFFA/B NMI, $FFFC/D RESET, $FFFE/F IRQ/BRK vectors
export const SCREEN_BASE = 0x0200, SCREEN_W = 32, SCREEN_H = 32, SCREEN_END = SCREEN_BASE + SCREEN_W * SCREEN_H;
export const ADDR_RANDOM = 0xFE, ADDR_KEY = 0xFF;
export const PALETTE = [
  '#000000', '#ffffff', '#880000', '#aaffee', '#cc44cc', '#00cc55', '#0000aa', '#eeee77',
  '#dd8855', '#664400', '#ff7777', '#333333', '#777777', '#aaff66', '#0088ff', '#bbbbbb',
];

// deterministic xorshift so runs are reproducible given a seed
function rng(seed) {
  let s = (seed >>> 0) || 0x2545F491;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s & 0xFF; };
}

export class Machine {
  constructor({ seed = 1 } = {}) {
    this.mem = new Uint8Array(0x10000);
    this.rand = rng(seed);
    this.seed = seed;
    this.onWrite = null;        // optional (addr, value) hook for watchpoints
    this.onRead = null;
    this.dirtyScreen = false;
    const self = this;
    this.cpu = new CPU({
      read(a) { const v = a === ADDR_RANDOM ? self.rand() : self.mem[a]; if (self.onRead && !self.cpu.fetching) self.onRead(a, v); return v; },
      write(a, v) { self.mem[a] = v; if (a >= SCREEN_BASE && a < SCREEN_END) self.dirtyScreen = true; if (self.onWrite) self.onWrite(a, v); },
    });
    this.symbols = {};
    this.stopOnBrk = true;
    this.brkHit = false;
  }
  /** Load an assembled program; sets reset vector to entry unless the program defined one. */
  load(asmResult, { setReset = true } = {}) {
    for (const seg of asmResult.segments) this.mem.set(seg.bytes, seg.origin);
    this.symbols = asmResult.symbols;
    const defined = asmResult.segments.some((s) => s.origin <= VEC.RESET && s.origin + s.bytes.length > VEC.RESET);
    if (setReset && !defined && asmResult.entry !== null) {
      const entry = asmResult.symbols.start ?? asmResult.symbols.main ?? asmResult.entry;
      this.mem[VEC.RESET] = entry & 0xFF; this.mem[VEC.RESET + 1] = entry >> 8;
    }
    this.cpu.reset();
  }
  loadSource(src, opts) { const r = assemble(src); this.load(r, opts); return r; }
  key(code) { this.mem[ADDR_KEY] = code & 0xFF; }
  pixel(x, y) { return this.mem[SCREEN_BASE + y * SCREEN_W + x] & 0xF; }
  /** Execute one instruction. Returns false if stopped on BRK (when stopOnBrk and IRQ vector is 0). */
  step() {
    const brkVec = this.mem[VEC.IRQ] | (this.mem[VEC.IRQ + 1] << 8);
    if (this.stopOnBrk && brkVec === 0 && this.mem[this.cpu.pc] === 0x00 && !this.cpu.nmiPending) {
      this.brkHit = true; this.cpu.halted = true; return false;
    }
    this.cpu.step();
    return true;
  }
  /** Run up to maxCycles CPU cycles or until halted. Returns cycles used. */
  run(maxCycles) {
    const start = this.cpu.cycles;
    while (!this.cpu.halted && this.cpu.cycles - start < maxCycles) { if (!this.step()) break; }
    return this.cpu.cycles - start;
  }
  screenText() {
    const rows = [];
    for (let y = 0; y < SCREEN_H; y++) { let r = ''; for (let x = 0; x < SCREEN_W; x++) r += ' .:+*#%@XXXXXXXX'[this.pixel(x, y)]; rows.push(r); }
    return rows.join('\n');
  }
}
