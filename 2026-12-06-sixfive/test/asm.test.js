import test from 'node:test';
import assert from 'node:assert/strict';
import { assemble, AsmError } from '../src/assembler.js';
import { disasmOne, toSource } from '../src/disasm.js';
import { DECODE } from '../src/opcodes.js';

const bytes = (src) => assemble(src).segments.flatMap((s) => s.bytes);
const err = (src) => { try { assemble(src); } catch (e) { if (e instanceof AsmError) return e.errors; throw e; } assert.fail('expected AsmError'); };

test('addressing modes encode correctly', () => {
  assert.deepEqual(bytes('LDA #$12'), [0xA9, 0x12]);
  assert.deepEqual(bytes('LDA $12'), [0xA5, 0x12]);
  assert.deepEqual(bytes('LDA $12,X'), [0xB5, 0x12]);
  assert.deepEqual(bytes('LDX $12,Y'), [0xB6, 0x12]);
  assert.deepEqual(bytes('LDA $1234'), [0xAD, 0x34, 0x12]);
  assert.deepEqual(bytes('LDA $1234,X'), [0xBD, 0x34, 0x12]);
  assert.deepEqual(bytes('LDA $1234,Y'), [0xB9, 0x34, 0x12]);
  assert.deepEqual(bytes('LDA ($12,X)'), [0xA1, 0x12]);
  assert.deepEqual(bytes('LDA ($12),Y'), [0xB1, 0x12]);
  assert.deepEqual(bytes('JMP ($1234)'), [0x6C, 0x34, 0x12]);
  assert.deepEqual(bytes('ASL A'), [0x0A]); assert.deepEqual(bytes('asl'), [0x0A]); assert.deepEqual(bytes('ROR $10'), [0x66, 0x10]);
  assert.deepEqual(bytes('nop'), [0xEA]);
});
test('zero page vs absolute selection, including forced-absolute 4-digit literal and forward refs', () => {
  assert.deepEqual(bytes('LDA $0012'), [0xAD, 0x12, 0x00]);
  assert.deepEqual(bytes('LDA 18'), [0xA5, 18]);
  assert.deepEqual(bytes('LDA later\nlater = $10'), [0xAD, 0x10, 0x00]); // forward ref -> absolute (documented)
  assert.deepEqual(bytes('zp = $10\nLDA zp'), [0xA5, 0x10]);
  assert.deepEqual(bytes('STA $100,X'), [0x9D, 0x00, 0x01]);
  assert.deepEqual(bytes('LDX $10,Y'), [0xB6, 0x10]); assert.deepEqual(bytes('LDA $10,Y'), [0xB9, 0x10, 0x00]); // no zp,Y for LDA
});
test('expressions: precedence, hex/bin/char, < > operators, * as PC, parentheses', () => {
  assert.deepEqual(bytes('LDA #1+2*3'), [0xA9, 7]);
  assert.deepEqual(bytes('LDA #(1+2)*3'), [0xA9, 9]);
  assert.deepEqual(bytes('LDA #%1010'), [0xA9, 10]);
  assert.deepEqual(bytes("LDA #'A'"), [0xA9, 65]);
  assert.deepEqual(bytes("LDA #'\\n'"), [0xA9, 10]);
  assert.deepEqual(bytes('X=$1234\nLDA #<X\nLDA #>X'), [0xA9, 0x34, 0xA9, 0x12]);
  assert.deepEqual(bytes('LDA #$F0 & $3C | 1'), [0xA9, 0x31]);
  assert.deepEqual(bytes('LDA #1<<4'), [0xA9, 16]);
  assert.deepEqual(bytes('.org $200\nJMP *'), [0x4C, 0x00, 0x02]);
  assert.deepEqual(bytes('LDA #-1'), [0xA9, 0xFF]);
  assert.deepEqual(bytes('LDA #10/3'), [0xA9, 3]);
  assert.deepEqual(bytes('LDA #10 % 4'), [0xA9, 2]);
});
test('directives: .org .byte .word .text .asciiz .fill .align .equ, multiple segments', () => {
  const r = assemble(`.org $0200\n.byte 1,2,$03, 'a'\n.word $1234, label\nlabel: .text "hi;"\n.asciiz "z"\n.fill 3, $AA\n.fill 2\n.align 4\n.org $0300\n.db 9\n.dw 7\n.equ K = 5\n.byte K`);
  assert.deepEqual(r.segments[0].bytes, [1, 2, 3, 97, 0x34, 0x12, 0x08, 0x02, 104, 105, 59, 122, 0, 0xAA, 0xAA, 0xAA, 0, 0, 0, 0]);
  assert.deepEqual(r.segments[1].bytes, [9, 7, 0, 5]);
  assert.equal(r.segments[1].origin, 0x300); assert.equal(r.symbols.K, 5);
});
test('labels: forward/backward, same-line, local @labels scoped by preceding global label', () => {
  const b = bytes(`.org $0600\nstart: LDX #3\n@l: DEX\n BNE @l\n JMP other\nother: LDY #1\n@l: DEY\n BNE @l`);
  assert.deepEqual(b, [0xA2, 3, 0xCA, 0xD0, 0xFD, 0x4C, 0x08, 0x06, 0xA0, 1, 0x88, 0xD0, 0xFD]);
});
test('branch offsets: boundaries +127 / -128 accepted, beyond rejected', () => {
  assert.doesNotThrow(() => assemble(`.org $600\nBEQ far\n.fill 127\nfar: NOP`));
  assert.throws(() => assemble(`.org $600\nBEQ far\n.fill 128\nfar: NOP`), /out of range/);
  assert.doesNotThrow(() => assemble(`.org $600\nback: .fill 126\nBEQ back`));
  assert.throws(() => assemble(`.org $600\nback: .fill 127\nBEQ back`), /out of range/);
});
test('errors carry correct line numbers and several errors are reported together', () => {
  const e = err('NOP\nFOO $10\nLDA #300\nSTA #1\nJMP nowhere\nx: NOP\nx: NOP\nLDA ($10),X\n.bogus 1\nLDA #1 +');
  assert.deepEqual(e.map((x) => x.line), [2, 3, 4, 5, 7, 8, 9, 10]);
  assert.match(e[0].message, /unknown mnemonic/); assert.match(e[1].message, /does not fit/);
  assert.match(e[2].message, /does not support/); assert.match(e[3].message, /undefined symbol 'nowhere'/);
  assert.match(e[4].message, /duplicate label/); assert.match(e[6].message, /unknown directive/);
});
test('more error cases: zp overflow, bad literals, unterminated string, div by zero, range', () => {
  assert.match(err('LDA ($100),Y')[0].message, /fit in a byte/);
  assert.match(err('LDA #$')[0].message, /hex/);
  assert.match(err('.text "abc')[0].message, /needs a "string"|unterminated/);
  assert.match(err('LDA #1/0')[0].message, /division by zero/);
  assert.match(err('.org $10000')[0].message, /out of range/);
  assert.match(err('.byte 256')[0].message, /out of range/);
  assert.match(err('.byte')[0].message, /at least one/);
  assert.match(err('.org $FFFF\nNOP\nNOP')[0].message, /past \$FFFF/);
  assert.match(err('.org $200\nNOP\n.org $200\nNOP').slice(-1)[0].message, /overlapping/);
  assert.match(err('LDA = 5')[0].message, /collides with a mnemonic/);
  assert.match(err('lda: nop')[0].message, /collides with a mnemonic/);
});
test('comments, case-insensitive mnemonics, blank lines, CRLF, quote-aware ; handling', () => {
  assert.deepEqual(bytes('; hi\n\r\n  lda #1 ; c\r\n .byte ";" ; x\n'), [0xA9, 1, 59]);
});
test('listing and symbols are produced', () => {
  const r = assemble('.org $600\nstart: LDA #1\nBRK');
  assert.equal(r.symbols.start, 0x600); assert.equal(r.listing.length, 3); assert.deepEqual(r.listing[1].bytes, [0xA9, 1]);
  assert.equal(r.image[0x600], 0xA9); assert.equal(r.size, 3);
});

test('round trip: every official opcode disassembles to text that assembles back to the same bytes', () => {
  for (const d of DECODE) {
    if (!d) continue;
    const org = 0x0600;
    const mem = [d.op, 0x34, 0x12];
    const r = disasmOne((a) => mem[a - org] ?? 0, org);
    assert.equal(r.len, d.len);
    const back = bytes(`.org $0600\n${r.text}`);
    assert.deepEqual(back, mem.slice(0, d.len), `${d.name} ${d.mode}: "${r.text}"`);
  }
});
test('round trip with varied operands (zp/abs edge values)', () => {
  for (const d of DECODE) {
    if (!d) continue;
    for (const [b1, b2] of [[0x00, 0x00], [0xFF, 0x00], [0x00, 0xFF], [0x80, 0x7F], [0x7F, 0x80]]) {
      const mem = [d.op, b1, b2];
      const r = disasmOne((a) => mem[a - 0x0600] ?? 0, 0x0600);
      assert.deepEqual(bytes(`.org $0600\n${r.text}`), mem.slice(0, d.len), `${r.text}`);
    }
  }
});
test('toSource: label-aware re-assemblable output for a whole program', () => {
  const src = `.org $0600\nstart: LDX #5\nl: DEX\n BNE l\n JSR s\n JMP start\ns: RTS\n.byte $02\n`;
  const orig = assemble(src).segments[0].bytes;
  const back = toSource(orig, 0x0600);
  assert.match(back, /L_0602:/);
  assert.deepEqual(assemble(back).segments[0].bytes, orig);
});
