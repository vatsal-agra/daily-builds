import { DECODE } from './opcodes.js';

const h = (n, w) => '$' + (n & (w === 2 ? 0xFF : 0xFFFF)).toString(16).toUpperCase().padStart(w, '0');

/**
 * Disassemble one instruction.
 * @param read function(addr)->byte
 * @param symbols optional {addr -> name} map used for operands that are addresses
 */
export function disasmOne(read, addr, symbols = null) {
  const op = read(addr) & 0xFF;
  const d = DECODE[op];
  if (!d) return { addr, len: 1, bytes: [op], text: `.byte ${h(op, 2)}`, illegal: true, name: '???', mode: null };
  const b1 = read((addr + 1) & 0xFFFF) & 0xFF, b2 = read((addr + 2) & 0xFFFF) & 0xFF;
  const w = b1 | (b2 << 8);
  const sym = (a, width) => (symbols && symbols[a] !== undefined && width === 4 ? symbols[a] : h(a, width));
  let operand = '';
  switch (d.mode) {
    case 'imp': break;
    case 'acc': operand = 'A'; break;
    case 'imm': operand = '#' + h(b1, 2); break;
    case 'zp': operand = h(b1, 2); break;
    case 'zpx': operand = h(b1, 2) + ',X'; break;
    case 'zpy': operand = h(b1, 2) + ',Y'; break;
    case 'abs': operand = sym(w, 4); break;
    case 'abx': operand = sym(w, 4) + ',X'; break;
    case 'aby': operand = sym(w, 4) + ',Y'; break;
    case 'ind': operand = '(' + sym(w, 4) + ')'; break;
    case 'izx': operand = '(' + h(b1, 2) + ',X)'; break;
    case 'izy': operand = '(' + h(b1, 2) + '),Y'; break;
    case 'rel': { const t = (addr + 2 + (b1 & 0x80 ? b1 - 256 : b1)) & 0xFFFF; operand = sym(t, 4); break; }
  }
  const bytes = [op, b1, b2].slice(0, d.len);
  return { addr, len: d.len, bytes, text: operand ? `${d.name} ${operand}` : d.name, name: d.name, mode: d.mode, illegal: false };
}

/** Disassemble a range into lines. */
export function disasmRange(read, start, end, symbols = null) {
  const out = [];
  for (let a = start; a < end;) {
    const r = disasmOne(read, a, symbols);
    out.push(r); a += r.len;
  }
  return out;
}

export function formatLine(r) {
  return `${h(r.addr, 4).slice(1)}  ${r.bytes.map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ').padEnd(8)}  ${r.text}`;
}

/**
 * Produce re-assemblable source for a byte image region. Branch/jump targets inside the
 * region become labels (L_xxxx). Unknown opcodes are emitted as .byte.
 */
export function toSource(bytes, origin) {
  const read = (a) => bytes[a - origin] ?? 0;
  const end = origin + bytes.length;
  const insns = disasmRange(read, origin, end);
  const targets = new Set();
  for (const r of insns) {
    if (r.illegal || r.addr + r.len > end) continue;
    const d = DECODE[r.bytes[0]];
    let t = null;
    if (d.mode === 'rel') t = (r.addr + 2 + (r.bytes[1] & 0x80 ? r.bytes[1] - 256 : r.bytes[1])) & 0xFFFF;
    else if (['abs', 'abx', 'aby', 'ind'].includes(d.mode)) t = r.bytes[1] | (r.bytes[2] << 8);
    if (t !== null && t >= origin && t < end) targets.add(t);
  }
  const names = {};
  for (const t of targets) names[t] = 'L_' + t.toString(16).toUpperCase().padStart(4, '0');
  const lines = [`.org ${h(origin, 4)}`];
  for (const r of insns) {
    const label = names[r.addr] ? names[r.addr] + ':\n' : '';
    if (r.addr + r.len > end) { for (let a = r.addr; a < end; a++) lines.push(`.byte ${h(read(a), 2)}`); break; }
    const rr = r.illegal ? r : disasmOne(read, r.addr, names);
    lines.push(label + '  ' + rr.text);
  }
  return lines.join('\n') + '\n';
}
