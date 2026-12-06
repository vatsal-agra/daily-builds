import test from 'node:test';
import assert from 'node:assert/strict';
import { runBytes, runAsm } from './helpers.js';
import { DECODE, OPCODE_COUNT, INSTRUCTIONS } from '../src/opcodes.js';
import { FLAG, CPU, IllegalOpcode } from '../src/cpu.js';

const C = FLAG.C, Z = FLAG.Z, V = FLAG.V, N = FLAG.N, D = FLAG.D, I = FLAG.I;

test('opcode table has exactly the 151 official opcodes', () => {
  assert.equal(OPCODE_COUNT, 151);
  assert.equal(Object.keys(INSTRUCTIONS).length, 56);
});

test('binary ADC matches a signed/unsigned arithmetic oracle (all 131072 inputs)', () => {
  for (let a = 0; a < 256; a++) for (let m = 0; m < 256; m++) for (let c = 0; c < 2; c++) {
    const r = runBytes([0x69, m], 1, { a, p: 0x20 | c });
    const sum = a + m + c;
    const sa = (a << 24) >> 24, sm = (m << 24) >> 24, ss = sa + sm + c;
    assert.equal(r.cpu.a, sum & 0xFF);
    assert.equal(!!(r.cpu.p & C), sum > 255, `C a=${a} m=${m} c=${c}`);
    assert.equal(!!(r.cpu.p & V), ss < -128 || ss > 127, `V a=${a} m=${m} c=${c}`);
    assert.equal(!!(r.cpu.p & Z), (sum & 0xFF) === 0);
    assert.equal(!!(r.cpu.p & N), (sum & 0x80) !== 0);
  }
});

test('binary SBC matches oracle (all inputs); SBC == ADC of complement', () => {
  for (let a = 0; a < 256; a++) for (let m = 0; m < 256; m++) for (let c = 0; c < 2; c++) {
    const r = runBytes([0xE9, m], 1, { a, p: 0x20 | c });
    const diff = a - m - (1 - c);
    const sa = (a << 24) >> 24, sm = (m << 24) >> 24, sd = sa - sm - (1 - c);
    assert.equal(r.cpu.a, diff & 0xFF);
    assert.equal(!!(r.cpu.p & C), diff >= 0, `C a=${a} m=${m} c=${c}`);
    assert.equal(!!(r.cpu.p & V), sd < -128 || sd > 127, `V a=${a} m=${m} c=${c}`);
    const r2 = runBytes([0x69, m ^ 0xFF], 1, { a, p: 0x20 | c });
    assert.equal(r.cpu.a, r2.cpu.a); assert.equal(r.cpu.p, r2.cpu.p);
  }
});

const bcd = (n) => ((Math.floor(n / 10) << 4) | (n % 10));
test('decimal ADC is correct for every valid BCD pair (oracle: integer arithmetic)', () => {
  for (let x = 0; x < 100; x++) for (let y = 0; y < 100; y++) for (let c = 0; c < 2; c++) {
    const r = runBytes([0x69, bcd(y)], 1, { a: bcd(x), p: 0x20 | D | c });
    const s = x + y + c;
    assert.equal(r.cpu.a, bcd(s % 100), `${x}+${y}+${c}`);
    assert.equal(!!(r.cpu.p & C), s > 99);
  }
});
test('decimal SBC is correct for every valid BCD pair', () => {
  for (let x = 0; x < 100; x++) for (let y = 0; y < 100; y++) for (let c = 0; c < 2; c++) {
    const r = runBytes([0xE9, bcd(y)], 1, { a: bcd(x), p: 0x20 | D | c });
    const s = x - y - (1 - c);
    assert.equal(r.cpu.a, bcd(((s % 100) + 100) % 100), `${x}-${y}-${1 - c}`);
    assert.equal(!!(r.cpu.p & C), s >= 0);
  }
});
test('decimal mode on invalid BCD follows documented NMOS behaviour (Bruce Clark vectors)', () => {
  // A=$0F + $01, D=1, C=0 -> $16 ; A=$99 + $01 -> $00 with C ; A=$00 - $01 -> $99 with C clear
  let r = runBytes([0x69, 0x01], 1, { a: 0x0F, p: 0x20 | D }); assert.equal(r.cpu.a, 0x16);
  r = runBytes([0x69, 0x01], 1, { a: 0x99, p: 0x20 | D }); assert.equal(r.cpu.a, 0x00); assert.ok(r.cpu.p & C);
  r = runBytes([0xE9, 0x01], 1, { a: 0x00, p: 0x20 | D | C }); assert.equal(r.cpu.a, 0x99); assert.ok(!(r.cpu.p & C));
  // NMOS quirk: Z reflects the binary sum, so $99+$01 leaves Z clear although A==0
  r = runBytes([0x69, 0x01], 1, { a: 0x99, p: 0x20 | D }); assert.ok(!(r.cpu.p & Z));
  // $80 + $80 in decimal sets V (signed overflow on the high nibble), A=$60, C=1
  r = runBytes([0x69, 0x80], 1, { a: 0x80, p: 0x20 | D }); assert.equal(r.cpu.a, 0x60); assert.ok(r.cpu.p & V); assert.ok(r.cpu.p & C);
});

test('loads/stores in all addressing modes', () => {
  const m = runAsm(`
    LDA #$11
    STA $10        ; zp
    LDX #$02
    STA $20,X      ; zpx -> $22
    LDY #$03
    LDX #$04
    STX $30,Y      ; zpy -> $33
    STA $0300      ; abs
    STA $0300,X    ; abx -> $0304
    STA $0300,Y    ; aby -> $0303
    LDA #$00
    STA $50
    LDA #$04
    STA $51        ; ptr $0400 at $50
    LDX #$00
    LDA #$77
    STA ($50,X)    ; izx -> $0400
    LDY #$05
    STA ($50),Y    ; izy -> $0405
    LDA $10
    STA $60
    LDA $0300,X
    STA $61
    LDA ($50),Y
    STA $62`);
  const g = (a) => m.mem[a];
  assert.deepEqual([g(0x10), g(0x22), g(0x33), g(0x300), g(0x304), g(0x303)], [0x11, 0x11, 0x04, 0x11, 0x11, 0x11]);
  assert.deepEqual([g(0x400), g(0x405), g(0x60), g(0x61), g(0x62)], [0x77, 0x77, 0x11, 0x11, 0x77]);
});

test('zero-page indexing wraps within page 0; (zp,X) pointer fetch wraps', () => {
  const m = runAsm(`
    LDX #$10
    LDA #$AB
    STA $F8,X      ; $108 wraps to $08
    LDA #$00
    STA $FF
    LDA #$05
    STA $00        ; pointer at $FF/$00 -> $0500
    LDX #$00
    LDA #$CD
    STA ($FF,X)`);
  assert.equal(m.mem[0x08], 0xAB); assert.equal(m.mem[0x108], 0);
  assert.equal(m.mem[0x0500], 0xCD);
});

test('JMP (ind) page-boundary bug: high byte read from start of same page', () => {
  const m = runAsm(`.org $0600
start: JMP ($02FF)
.org $02FF
.byte $00
.org $0200
.byte $07          ; the bug reads high byte from $0200, not $0300
.org $0300
.byte $09          ; correct 6502 would use this
.org $0700
LDA #$42
STA $10
BRK`);
  assert.equal(m.mem[0x10], 0x42);
});

test('stack: PHA/PLA/PHP/PLP, B and U flag behaviour, TSX/TXS', () => {
  let r = runBytes([0x08], 1, { p: 0x20 | C }); // PHP pushes with B and U set
  assert.equal(r.mem[0x1FD], 0x20 | 0x10 | C);
  r = runBytes([0xA9, 0xFF, 0x48, 0xA9, 0x00, 0x68], 4, {}); // LDA FF PHA LDA 0 PLA
  assert.equal(r.cpu.a, 0xFF); assert.ok(r.cpu.p & N); assert.equal(r.cpu.sp, 0xFD);
  r = runBytes([0xA9, 0xFF, 0x48, 0x28], 3, {}); // PLP of $FF -> B cleared, U set
  assert.equal(r.cpu.p, 0xEF);
  r = runBytes([0xA2, 0x00, 0x9A], 2, {}); assert.equal(r.cpu.sp, 0x00); assert.ok(r.cpu.p & Z); // TXS leaves flags from LDX
  r = runBytes([0xA2, 0x80, 0x9A, 0xA2, 0x01, 0xBA], 4, {}); assert.equal(r.cpu.x, 0x80); assert.ok(r.cpu.p & N);
});

test('JSR/RTS push return-1; nested calls; RTI restores flags and PC', () => {
  const m = runAsm(`.org $0600
start: JSR a
 LDA #$01
 STA $10
 BRK
a: JSR b
 LDX #$02
 STX $11
 RTS
b: LDY #$03
 STY $12
 RTS`);
  assert.deepEqual([m.mem[0x10], m.mem[0x11], m.mem[0x12]], [1, 2, 3]);
  assert.equal(m.cpu.sp, 0xFD);
  const r = runBytes([0x20, 0x00, 0x07], 1); assert.equal(r.mem[0x1FD], 0x06); assert.equal(r.mem[0x1FC], 0x02);
});

test('BRK pushes PC+2 and P|B, sets I, vectors via $FFFE; RTI returns after the padding byte', () => {
  const m = runAsm(`.org $0600
start: LDA #$05
 BRK                ; at $0602
 .byte $EA          ; padding/signature byte at $0603
 LDX #$09           ; $0604: execution resumes here after RTI
 STX $10
 JMP done
handler: PLA        ; stacked P
 STA $11
 PLA                ; return address low
 STA $12
 PLA                ; return address high
 STA $13
 LDA $11            ; rebuild the frame so RTI can return
 PHA
 LDA $13
 PHA
 LDA $12
 PHA
 LDA $11
 PHA
 LDA #$77
 STA $14
 RTI
done: JMP done
.org $FFFE
.word handler`, { cycles: 2000 });
  // handler stored the stacked P and return address
  assert.equal(m.mem[0x11] & 0x30, 0x30, 'stacked P has B and U set');
  assert.equal(m.mem[0x12] | (m.mem[0x13] << 8), 0x0604, 'return address is BRK address + 2');
  assert.equal(m.mem[0x14], 0x77, 'handler body ran');
  assert.equal(m.mem[0x10], 0x09, 'RTI resumed after the padding byte');
});

test('interrupts: NMI always taken, IRQ masked by I; B clear on hardware interrupts', () => {
  const m = runAsm(`.org $0600
start: CLI
loop: INX
 JMP loop
nmih: LDA #$11
 STA $10
 RTI
irqh: LDA #$22
 STA $11
 RTI
.org $FFFA
.word nmih
.word start
.word irqh`, { cycles: 50 });
  m.cpu.nmi(); m.cpu.step();
  assert.equal(m.cpu.pc, m.mem[0xFFFA] | (m.mem[0xFFFB] << 8));
  assert.equal(m.mem[0x1FB] & 0x10, 0, 'B flag clear on stacked P for NMI');
  assert.ok(m.cpu.p & I);
  m.cpu.step(); m.cpu.step(); m.cpu.step(); // LDA STA RTI
  assert.equal(m.mem[0x10], 0x11); assert.ok(!(m.cpu.p & I), 'RTI restored I=0');
  m.cpu.irqLine = true; m.cpu.step();
  assert.equal(m.cpu.pc, m.mem[0xFFFE] | (m.mem[0xFFFF] << 8));
  assert.equal(m.mem[0x1FB] & 0x10, 0, 'B flag clear on stacked P for IRQ');
  m.cpu.irqLine = false; m.cpu.step(); m.cpu.step(); m.cpu.step();
  assert.equal(m.mem[0x11], 0x22);
  // with I set an asserted IRQ line is ignored: the next instruction executes normally
  m.cpu.set(I, true); m.cpu.irqLine = true;
  const pc = m.cpu.pc; const x = m.cpu.x;
  m.cpu.step();
  assert.equal(m.cpu.pc, pc + 1, 'INX executed, no interrupt taken'); assert.equal(m.cpu.x, (x + 1) & 0xFF);
});

test('shifts and rotates (accumulator and memory) set C/N/Z correctly', () => {
  let r = runBytes([0x0A], 1, { a: 0x81 }); assert.equal(r.cpu.a, 0x02); assert.ok(r.cpu.p & C);
  r = runBytes([0x4A], 1, { a: 0x01 }); assert.equal(r.cpu.a, 0); assert.ok(r.cpu.p & C); assert.ok(r.cpu.p & Z);
  r = runBytes([0x2A], 1, { a: 0x80, p: 0x20 | C }); assert.equal(r.cpu.a, 0x01); assert.ok(r.cpu.p & C);
  r = runBytes([0x6A], 1, { a: 0x01, p: 0x20 }); assert.equal(r.cpu.a, 0); assert.ok(r.cpu.p & C); assert.ok(r.cpu.p & Z);
  r = runBytes([0x6A], 1, { a: 0x00, p: 0x20 | C }); assert.equal(r.cpu.a, 0x80); assert.ok(r.cpu.p & N);
  const m = runAsm(`LDA #$40\n STA $10\n ASL $10\n LDA #$03\n STA $0310\n LDX #$00\n ROR $0310,X\n`);
  assert.equal(m.mem[0x10], 0x80); assert.equal(m.mem[0x310], 0x01); assert.ok(m.cpu.p & C);
});

test('compare instructions: C = reg >= operand, Z = equal, N from difference', () => {
  for (const [op, reg] of [[0xC9, 'a'], [0xE0, 'x'], [0xC0, 'y']]) {
    for (const [rv, mv] of [[5, 5], [5, 4], [4, 5], [0, 255], [255, 0], [0x80, 0x01]]) {
      const r = runBytes([op, mv], 1, { [reg]: rv });
      assert.equal(!!(r.cpu.p & C), rv >= mv); assert.equal(!!(r.cpu.p & Z), rv === mv);
      assert.equal(!!(r.cpu.p & N), ((rv - mv) & 0x80) !== 0);
      assert.equal(r.cpu[reg], rv, 'compare does not modify the register');
    }
  }
});

test('BIT copies bits 7/6 of memory into N/V and sets Z from A&M', () => {
  const m = runAsm(`LDA #$C0\n STA $10\n LDA #$01\n BIT $10`);
  assert.ok(m.cpu.p & N); assert.ok(m.cpu.p & V); assert.ok(m.cpu.p & Z);
  assert.equal(m.cpu.a, 1);
});

test('INC/DEC memory + INX/INY/DEX/DEY wrap and set flags', () => {
  const m = runAsm(`LDA #$FF\n STA $10\n INC $10\n LDX #$00\n DEX\n LDY #$7F\n INY\n LDA #$00\n STA $11\n DEC $11`);
  assert.equal(m.mem[0x10], 0); assert.equal(m.cpu.x, 0xFF); assert.equal(m.cpu.y, 0x80); assert.equal(m.mem[0x11], 0xFF);
});

test('logical ops and transfers', () => {
  const m = runAsm(`LDA #$F0\n AND #$3C\n STA $10\n ORA #$03\n STA $11\n EOR #$FF\n STA $12\n TAX\n TAY\n TXA\n TYA`);
  assert.deepEqual([m.mem[0x10], m.mem[0x11], m.mem[0x12]], [0x30, 0x33, 0xCC]);
  assert.equal(m.cpu.x, 0xCC);
});

test('flag set/clear instructions', () => {
  const m = runAsm(`SEC\n SED\n SEI\n CLC\n CLI\n CLD\n SEC\n CLV`);
  assert.ok(m.cpu.p & C); assert.ok(!(m.cpu.p & D)); assert.ok(!(m.cpu.p & I)); assert.ok(!(m.cpu.p & V));
});

test('all eight branches taken/not taken correctly', () => {
  const cases = [['BCC', C, false], ['BCS', C, true], ['BNE', Z, false], ['BEQ', Z, true], ['BPL', N, false], ['BMI', N, true], ['BVC', V, false], ['BVS', V, true]];
  for (const [mn, flag, takenWhenSet] of cases) {
    for (const set of [false, true]) {
      const m = runAsm(`.org $0600\nstart: ${mn} yes\n LDA #1\n BRK\nyes: LDA #2\n BRK`, { setup: (mm) => { mm.cpu.p = 0x20 | (set ? flag : 0); } });
      // setup runs after load (reset) so P is ours
      assert.equal(m.cpu.a, set === takenWhenSet ? 2 : 1, `${mn} flag=${set}`);
    }
  }
});

test('negative branch offsets (backward loop)', () => {
  const m = runAsm(`LDX #$05\n LDA #$00\nl: CLC\n ADC #$03\n DEX\n BNE l\n STA $10`);
  assert.equal(m.mem[0x10], 15);
});

test('cycle counts: base, page-cross penalty, branch taken / page cross', () => {
  const cyc = (bytes, init = {}) => { const r = runBytes(bytes, 1, init); return r.cpu.cycles; };
  assert.equal(cyc([0xA9, 1]), 2);                       // LDA #
  assert.equal(cyc([0xA5, 1]), 3);                       // LDA zp
  assert.equal(cyc([0xB5, 1]), 4);                       // LDA zp,X
  assert.equal(cyc([0xAD, 0, 2]), 4);                    // LDA abs
  assert.equal(cyc([0xBD, 0x00, 0x02], { x: 0x10 }), 4); // abs,X no cross
  assert.equal(cyc([0xBD, 0xF8, 0x02], { x: 0x10 }), 5); // abs,X cross
  assert.equal(cyc([0xB9, 0xF8, 0x02], { y: 0x10 }), 5); // abs,Y cross
  assert.equal(cyc([0x9D, 0xF8, 0x02], { x: 0x10 }), 5); // STA abs,X always 5 (no extra on cross)
  assert.equal(cyc([0x9D, 0x00, 0x02], { x: 0x10 }), 5);
  assert.equal(cyc([0xB1, 0x10], { y: 0 }), 5);          // (zp),Y no cross (mem zeros)
  const m = runBytes([0xB1, 0x10], 0); m.mem[0x10] = 0xF8; m.mem[0x11] = 0x02; m.cpu.y = 0x10; m.cpu.step();
  assert.equal(m.cpu.cycles, 6);                         // (zp),Y with cross
  assert.equal(cyc([0x91, 0x10]), 6);                    // STA (zp),Y
  assert.equal(cyc([0x61, 0x10]), 6);                    // ADC (zp,X)
  assert.equal(cyc([0xE6, 0x10]), 5);                    // INC zp
  assert.equal(cyc([0xFE, 0, 2]), 7);                    // INC abs,X
  assert.equal(cyc([0x0A]), 2);                          // ASL A
  assert.equal(cyc([0x20, 0, 7]), 6); assert.equal(cyc([0x60]), 6); assert.equal(cyc([0x40]), 6);
  assert.equal(cyc([0x4C, 0, 7]), 3); assert.equal(cyc([0x6C, 0, 2]), 5);
  assert.equal(cyc([0x48]), 3); assert.equal(cyc([0x68]), 4); assert.equal(cyc([0x00]), 7);
  assert.equal(cyc([0xF0, 0x10], { p: 0x20 }), 2);                    // not taken
  assert.equal(cyc([0xF0, 0x10], { p: 0x20 | Z }), 3);                // taken same page
  // branch from $06F0 forward past $0700 -> +2
  const b = runBytes([], 0); b.mem[0x06F0] = 0xF0; b.mem[0x06F1] = 0x20; b.cpu.pc = 0x06F0; b.cpu.p = 0x20 | Z; b.cpu.step();
  assert.equal(b.cpu.cycles, 4); assert.equal(b.cpu.pc, 0x0712);
});

test('illegal opcode throws and halts', () => {
  const r = runBytes([], 0); r.mem[0x600] = 0x02; r.cpu.pc = 0x600;
  assert.throws(() => r.cpu.step(), IllegalOpcode);
  assert.ok(r.cpu.halted);
});

test('every official opcode executes with the documented length and cycle count', () => {
  for (const d of DECODE) {
    if (!d || d.name === 'BRK') continue;
    const m = runBytes([], 0);
    m.mem.set([d.op, 0x10, 0x03], 0x0600); m.cpu.pc = 0x0600; m.cpu.x = 0; m.cpu.y = 0; m.cpu.p = 0x20; m.cpu.sp = 0xF0;
    const pc0 = m.cpu.pc; m.cpu.step();
    const jumps = ['JMP', 'JSR', 'RTS', 'RTI'].includes(d.name) || d.mode === 'rel';
    if (!jumps) assert.equal(m.cpu.pc, pc0 + d.len, `${d.name} ${d.mode} length`);
    if (d.mode !== 'rel') assert.equal(m.cpu.cycles, d.cycles, `${d.name} ${d.mode} cycles`);
  }
});
