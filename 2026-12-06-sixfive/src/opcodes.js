// Single source of truth for the official 6502 instruction set.
// Each entry: mnemonic -> { mode: [opcode, baseCycles, pageCrossPenalty] }
export const MODES = {
  imp: { len: 1 }, acc: { len: 1 }, imm: { len: 2 }, zp: { len: 2 }, zpx: { len: 2 },
  zpy: { len: 2 }, abs: { len: 3 }, abx: { len: 3 }, aby: { len: 3 }, ind: { len: 3 },
  izx: { len: 2 }, izy: { len: 2 }, rel: { len: 2 },
};

const R = 1; // adds a cycle when indexing crosses a page
const ALU = (imm, zp, zpx, abs, abx, aby, izx, izy) => ({
  imm: [imm, 2], zp: [zp, 3], zpx: [zpx, 4], abs: [abs, 4],
  abx: [abx, 4, R], aby: [aby, 4, R], izx: [izx, 6], izy: [izy, 5, R],
});
const RMW = (zp, zpx, abs, abx, acc) => {
  const o = { zp: [zp, 5], zpx: [zpx, 6], abs: [abs, 6], abx: [abx, 7] };
  if (acc != null) o.acc = [acc, 2];
  return o;
};
const IMP = (op, c = 2) => ({ imp: [op, c] });
const BR = (op) => ({ rel: [op, 2] });

export const INSTRUCTIONS = {
  ADC: ALU(0x69, 0x65, 0x75, 0x6D, 0x7D, 0x79, 0x61, 0x71),
  AND: ALU(0x29, 0x25, 0x35, 0x2D, 0x3D, 0x39, 0x21, 0x31),
  ASL: RMW(0x06, 0x16, 0x0E, 0x1E, 0x0A),
  BCC: BR(0x90), BCS: BR(0xB0), BEQ: BR(0xF0), BMI: BR(0x30),
  BNE: BR(0xD0), BPL: BR(0x10), BVC: BR(0x50), BVS: BR(0x70),
  BIT: { zp: [0x24, 3], abs: [0x2C, 4] },
  BRK: IMP(0x00, 7),
  CLC: IMP(0x18), CLD: IMP(0xD8), CLI: IMP(0x58), CLV: IMP(0xB8),
  CMP: ALU(0xC9, 0xC5, 0xD5, 0xCD, 0xDD, 0xD9, 0xC1, 0xD1),
  CPX: { imm: [0xE0, 2], zp: [0xE4, 3], abs: [0xEC, 4] },
  CPY: { imm: [0xC0, 2], zp: [0xC4, 3], abs: [0xCC, 4] },
  DEC: RMW(0xC6, 0xD6, 0xCE, 0xDE),
  DEX: IMP(0xCA), DEY: IMP(0x88),
  EOR: ALU(0x49, 0x45, 0x55, 0x4D, 0x5D, 0x59, 0x41, 0x51),
  INC: RMW(0xE6, 0xF6, 0xEE, 0xFE),
  INX: IMP(0xE8), INY: IMP(0xC8),
  JMP: { abs: [0x4C, 3], ind: [0x6C, 5] },
  JSR: { abs: [0x20, 6] },
  LDA: ALU(0xA9, 0xA5, 0xB5, 0xAD, 0xBD, 0xB9, 0xA1, 0xB1),
  LDX: { imm: [0xA2, 2], zp: [0xA6, 3], zpy: [0xB6, 4], abs: [0xAE, 4], aby: [0xBE, 4, R] },
  LDY: { imm: [0xA0, 2], zp: [0xA4, 3], zpx: [0xB4, 4], abs: [0xAC, 4], abx: [0xBC, 4, R] },
  LSR: RMW(0x46, 0x56, 0x4E, 0x5E, 0x4A),
  NOP: IMP(0xEA),
  ORA: ALU(0x09, 0x05, 0x15, 0x0D, 0x1D, 0x19, 0x01, 0x11),
  PHA: IMP(0x48, 3), PHP: IMP(0x08, 3), PLA: IMP(0x68, 4), PLP: IMP(0x28, 4),
  ROL: RMW(0x26, 0x36, 0x2E, 0x3E, 0x2A),
  ROR: RMW(0x66, 0x76, 0x6E, 0x7E, 0x6A),
  RTI: IMP(0x40, 6), RTS: IMP(0x60, 6),
  SBC: ALU(0xE9, 0xE5, 0xF5, 0xED, 0xFD, 0xF9, 0xE1, 0xF1),
  SEC: IMP(0x38), SED: IMP(0xF8), SEI: IMP(0x78),
  STA: { zp: [0x85, 3], zpx: [0x95, 4], abs: [0x8D, 4], abx: [0x9D, 5], aby: [0x99, 5], izx: [0x81, 6], izy: [0x91, 6] },
  STX: { zp: [0x86, 3], zpy: [0x96, 4], abs: [0x8E, 4] },
  STY: { zp: [0x84, 3], zpx: [0x94, 4], abs: [0x8C, 4] },
  TAX: IMP(0xAA), TAY: IMP(0xA8), TSX: IMP(0xBA), TXA: IMP(0x8A), TXS: IMP(0x9A), TYA: IMP(0x98),
};

// Decode table indexed by opcode: { op, name, mode, cycles, cross, len } or undefined (illegal).
export const DECODE = new Array(256).fill(undefined);
for (const [name, modes] of Object.entries(INSTRUCTIONS)) {
  for (const [mode, [op, cycles, cross]] of Object.entries(modes)) {
    if (DECODE[op]) throw new Error(`duplicate opcode ${op.toString(16)}`);
    DECODE[op] = { op, name, mode, cycles, cross: !!cross, len: MODES[mode].len };
  }
}
export const OPCODE_COUNT = DECODE.filter(Boolean).length;
export const BRANCHES = new Set(['BCC', 'BCS', 'BEQ', 'BMI', 'BNE', 'BPL', 'BVC', 'BVS']);
