import { INSTRUCTIONS, MODES, BRANCHES } from './opcodes.js';

export class AsmError extends Error {
  constructor(errors) {
    super(errors.map((e) => `line ${e.line}: ${e.message}`).join('\n'));
    this.errors = errors;
  }
}
class LineError extends Error {}
class Unresolved extends LineError {
  constructor(name) { super(`undefined symbol '${name}'`); this.symbol = name; }
}

// ---------- expression evaluator ----------
// precedence (low->high): | ^ , & , << >> , + - , * / % , unary
function evalExpr(src, ctx) {
  let i = 0;
  const s = src;
  const ws = () => { while (i < s.length && /\s/.test(s[i])) i++; };
  const peek = (t) => { ws(); return s.startsWith(t, i); };
  const eat = (t) => { if (peek(t)) { i += t.length; return true; } return false; };
  function primary() {
    ws();
    if (i >= s.length) throw new LineError('expected expression');
    const c = s[i];
    if (c === '(') { i++; const v = orExpr(); if (!eat(')')) throw new LineError("missing ')'"); return v; }
    if (c === '-') { i++; return -unary(); }
    if (c === '~') { i++; return (~unary()) & 0xFFFF; }
    if (c === '<') { i++; return unary() & 0xFF; }
    if (c === '>') { i++; return (unary() >> 8) & 0xFF; }
    if (c === '+') { i++; return unary(); }
    if (c === '$') { const m = /^\$([0-9a-fA-F]+)/.exec(s.slice(i)); if (!m) throw new LineError('bad hex literal'); i += m[0].length; return parseInt(m[1], 16); }
    if (c === '%') { const m = /^%([01]+)/.exec(s.slice(i)); if (!m) throw new LineError('bad binary literal'); i += m[0].length; return parseInt(m[1], 2); }
    if (c === "'") {
      const m = /^'(\\.|[^'\\])'/.exec(s.slice(i)); if (!m) throw new LineError('bad character literal');
      i += m[0].length; const ch = m[1];
      if (ch[0] === '\\') return { n: 10, t: 9, r: 13, '0': 0, '\\': 92, "'": 39 }[ch[1]] ?? ch.charCodeAt(1);
      return ch.charCodeAt(0);
    }
    if (c === '*') { i++; return ctx.pc; }
    if (/[0-9]/.test(c)) { const m = /^[0-9]+/.exec(s.slice(i)); i += m[0].length; return parseInt(m[0], 10); }
    if (/[A-Za-z_@.]/.test(c)) {
      const m = /^[@.]?[A-Za-z_][A-Za-z0-9_]*/.exec(s.slice(i)); if (!m) throw new LineError(`unexpected '${c}'`);
      i += m[0].length; return ctx.lookup(m[0]);
    }
    throw new LineError(`unexpected '${c}' in expression`);
  }
  function unary() { return primary(); }
  function mul() { let v = unary(); for (;;) { ws(); if (s[i] === '*' ) { i++; v *= unary(); } else if (s[i] === '/') { i++; const d = unary(); if (d === 0) throw new LineError('division by zero'); v = Math.trunc(v / d); } else if (s[i] === '%' && !/^%[01]/.test(s.slice(i)) ) { i++; const d = unary(); if (d === 0) throw new LineError('division by zero'); v %= d; } else return v; } }
  function add() { let v = mul(); for (;;) { ws(); if (s[i] === '+') { i++; v += mul(); } else if (s[i] === '-') { i++; v -= mul(); } else return v; } }
  function shift() { let v = add(); for (;;) { if (peek('<<')) { i += 2; v = v << add(); } else if (peek('>>')) { i += 2; v = v >> add(); } else return v; } }
  function andE() { let v = shift(); for (;;) { ws(); if (s[i] === '&') { i++; v &= shift(); } else return v; } }
  function orExpr() { let v = andE(); for (;;) { ws(); if (s[i] === '|') { i++; v |= andE(); } else if (s[i] === '^') { i++; v ^= andE(); } else return v; } }
  const v = orExpr(); ws();
  if (i < s.length) throw new LineError(`unexpected '${s.slice(i)}' in expression`);
  return v;
}

function stripComment(line) {
  let q = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '\\') i++; else if (c === q) q = null; }
    else if (c === '"' || c === "'") q = c;
    else if (c === ';') return line.slice(0, i);
  }
  return line;
}

function splitArgs(s) { // split on commas outside quotes/parens
  const out = []; let cur = '', q = null, depth = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { cur += c; if (c === '\\') cur += s[++i] ?? ''; else if (c === q) q = null; continue; }
    if (c === '"' || c === "'") { q = c; cur += c; continue; }
    if (c === '(') depth++; if (c === ')') depth--;
    if (c === ',' && depth === 0) { out.push(cur.trim()); cur = ''; continue; }
    cur += c;
  }
  if (q) throw new LineError('unterminated string');
  if (cur.trim() !== '' || out.length) out.push(cur.trim());
  return out;
}

function parseString(arg) {
  const m = /^"((?:\\.|[^"\\])*)"$/.exec(arg); if (!m) return null;
  const bytes = [];
  for (let k = 0; k < m[1].length; k++) {
    let ch = m[1][k];
    if (ch === '\\') { ch = m[1][++k]; bytes.push({ n: 10, t: 9, r: 13, '0': 0 }[ch] ?? ch.charCodeAt(0)); } else bytes.push(ch.charCodeAt(0) & 0xFF);
  }
  return bytes;
}

/** Decide addressing mode syntax for an operand string. Returns {mode, expr}. */
function parseOperand(mn, text) {
  const t = text.trim();
  if (t === '') return { mode: 'imp' };
  if (/^a$/i.test(t) && INSTRUCTIONS[mn]?.acc) return { mode: 'acc' }; // 'A' is only the register for shifts/rotates; elsewhere it is an ordinary symbol
  if (t[0] === '#') return { mode: 'imm', expr: t.slice(1) };
  let m;
  if ((m = /^\((.*)\)\s*,\s*[yY]$/.exec(t))) return { mode: 'izy', expr: m[1] };
  if ((m = /^\((.*)\s*,\s*[xX]\s*\)$/.exec(t))) return { mode: 'izx', expr: m[1] };
  if (mn === 'JMP' && (m = /^\((.*)\)$/.exec(t))) return { mode: 'ind', expr: m[1] };
  // a fully parenthesised operand is indirect syntax; the forms above are the only legal ones
  const wholeParen = (e) => { if (e[0] !== '(' || e[e.length - 1] !== ')') return false; let d = 0; for (let i = 0; i < e.length; i++) { if (e[i] === '(') d++; else if (e[i] === ')' && --d === 0 && i < e.length - 1) return false; } return true; };
  const base = t.replace(/\s*,\s*[xXyY]$/, '');
  if (wholeParen(base)) throw new LineError(`${mn} does not support this indirect addressing form (${t})`);
  if ((m = /^(.*?)\s*,\s*[xX]$/.exec(t))) return { mode: 'x', expr: m[1] };
  if ((m = /^(.*?)\s*,\s*[yY]$/.exec(t))) return { mode: 'y', expr: m[1] };
  return { mode: 'm', expr: t };
}

/**
 * Assemble source text.
 * @returns {{segments:{origin:number,bytes:number[]}[], symbols:Object, listing:Object[], image:Uint8Array, entry:number|null, size:number}}
 */
export function assemble(source) {
  const lines = source.split(/\r?\n/);
  const symbols = new Map();      // global symbols (name -> value)
  const sizeOf = new Map();       // line index -> chosen mode (decided in pass 1)
  let result;
  const failed = new Set();   // lines that already failed in pass 1 (skipped in pass 2 so errors are not duplicated)
  const allErrors = [];

  for (let pass = 1; pass <= 2; pass++) {
    const segments = [];
    const listing = [];
    let pc = 0, seg = null, scope = '', origin0 = null;
    const emit = (bytes, ln) => {
      if (!seg || seg.origin + seg.bytes.length !== pc) { seg = { origin: pc, bytes: [] }; segments.push(seg); }
      for (const b of bytes) seg.bytes.push(b & 0xFF);
      pc += bytes.length;
      if (pc > 0x10000) throw new LineError('program runs past $FFFF');
    };
    const qualify = (n) => (n[0] === '@' ? `${scope}${n}` : n);
    const ctxFor = (lineIdx) => ({
      get pc() { return pc; },
      lookup(name) {
        const q = qualify(name);
        if (symbols.has(q)) return symbols.get(q);
        if (pass === 1) throw new Unresolved(name);
        throw new LineError(`undefined symbol '${name}'`);
      },
    });
    for (let li = 0; li < lines.length; li++) {
      const lineNo = li + 1;
      const raw = lines[li];
      if (pass === 2 && failed.has(li)) { listing.push({ line: lineNo, addr: pc, bytes: [], src: raw }); continue; }
      const startPc = pc;
      let emitted = [];
      try {
        let text = stripComment(raw).trim();
        // label(s)
        let m;
        while ((m = /^(@?[A-Za-z_][A-Za-z0-9_]*):\s*(.*)$/.exec(text))) {
          const name = m[1];
          if (!name.startsWith('@')) scope = name;
          const q = qualify(name);
          if (pass === 1) {
            if (symbols.has(q)) throw new LineError(`duplicate label '${name}'`);
            if (BRANCHES.has(name.toUpperCase()) || INSTRUCTIONS[name.toUpperCase()]) throw new LineError(`label '${name}' collides with a mnemonic`);
            symbols.set(q, pc);
          }
          text = m[2].trim();
        }
        if (!text) { listing.push({ line: lineNo, addr: startPc, bytes: [], src: raw }); continue; }
        // NAME = expr
        if ((m = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+)$/.exec(text))) {
          if (INSTRUCTIONS[m[1].toUpperCase()]) throw new LineError(`symbol '${m[1]}' collides with a mnemonic`);
          const v = evalExpr(m[2], ctxFor(li));
          if (pass === 1) { if (symbols.has(m[1])) throw new LineError(`duplicate symbol '${m[1]}'`); symbols.set(m[1], v); }
          listing.push({ line: lineNo, addr: startPc, bytes: [], src: raw }); continue;
        }
        const sp = text.search(/\s/);
        const head = (sp < 0 ? text : text.slice(0, sp));
        const rest = sp < 0 ? '' : text.slice(sp).trim();
        if (head[0] === '.') {
          const d = head.toLowerCase();
          const ev = (e) => {
            try { return evalExpr(e, ctxFor(li)); } catch (e2) { if (pass === 1 && e2 instanceof Unresolved) return 0; throw e2; }
          };
          if (d === '.org') {
            const v = evalExpr(rest, ctxFor(li));
            if (v < 0 || v > 0xFFFF) throw new LineError(`.org address out of range: ${v}`);
            pc = v; seg = null;
          } else if (d === '.equ') {
            const mm = /^([A-Za-z_][A-Za-z0-9_]*)\s*(?:=|,)?\s*(.+)$/.exec(rest); if (!mm) throw new LineError('usage: .equ NAME = value');
            if (INSTRUCTIONS[mm[1].toUpperCase()]) throw new LineError(`symbol '${mm[1]}' collides with a mnemonic`);
            const v = evalExpr(mm[2], ctxFor(li));
            if (pass === 1) { if (symbols.has(mm[1])) throw new LineError(`duplicate symbol '${mm[1]}'`); symbols.set(mm[1], v); }
          } else if (d === '.byte' || d === '.db') {
            const out = [];
            for (const a of splitArgs(rest)) {
              const str = parseString(a);
              if (str) out.push(...str);
              else { const v = ev(a); if (pass === 2 && (v < -128 || v > 255)) throw new LineError(`byte value out of range: ${v}`); out.push(v); }
            }
            if (!out.length) throw new LineError('.byte needs at least one value');
            emitted = out; emit(out, lineNo);
          } else if (d === '.word' || d === '.dw') {
            const out = [];
            for (const a of splitArgs(rest)) { const v = ev(a); if (pass === 2 && (v < -32768 || v > 65535)) throw new LineError(`word value out of range: ${v}`); out.push(v & 0xFF, (v >> 8) & 0xFF); }
            if (!out.length) throw new LineError('.word needs at least one value');
            emitted = out; emit(out, lineNo);
          } else if (d === '.text' || d === '.ascii' || d === '.asciiz') {
            const str = parseString(rest); if (!str) throw new LineError(`${d} needs a "string"`);
            if (d === '.asciiz') str.push(0);
            emitted = str; emit(str, lineNo);
          } else if (d === '.fill') {
            const a = splitArgs(rest); if (a.length < 1 || a.length > 2) throw new LineError('usage: .fill count[, value]');
            const n = evalExpr(a[0], ctxFor(li)); const v = a[1] !== undefined ? ev(a[1]) : 0;
            if (n < 0 || n > 0x10000) throw new LineError(`bad .fill count ${n}`);
            emitted = new Array(n).fill(v & 0xFF); emit(emitted, lineNo);
          } else if (d === '.align') {
            const n = evalExpr(rest, ctxFor(li)); if (n < 1 || (n & (n - 1))) throw new LineError('.align needs a power of two');
            const pad = (n - (pc % n)) % n; emitted = new Array(pad).fill(0); if (pad) emit(emitted, lineNo);
          } else throw new LineError(`unknown directive '${head}'`);
          listing.push({ line: lineNo, addr: startPc, bytes: emitted, src: raw }); continue;
        }
        // instruction
        const mn = head.toUpperCase();
        const table = INSTRUCTIONS[mn];
        if (!table) throw new LineError(`unknown mnemonic '${head}'`);
        const op = parseOperand(mn, rest);
        let value = 0, unresolved = false;
        // a bare 4-digit hex literal ($0010) forces absolute addressing, so disassembly round-trips
        const forceAbs = op.expr !== undefined && /^\$[0-9a-fA-F]{4}$/.test(op.expr.trim());
        if (op.expr !== undefined) {
          try { value = evalExpr(op.expr, ctxFor(li)); } catch (e) { if (pass === 1 && e instanceof Unresolved) unresolved = true; else throw e; }
        }
        let mode;
        if (op.mode === 'imp') mode = table.imp ? 'imp' : table.acc ? 'acc' : null;
        else if (op.mode === 'acc') mode = table.acc ? 'acc' : null;
        else if (op.mode === 'm') {
          if (table.rel) mode = 'rel';
          else if (pass === 2) mode = sizeOf.get(li);
          else mode = (table.zp && !forceAbs && !unresolved && value >= 0 && value <= 0xFF) ? 'zp' : table.abs ? 'abs' : table.zp ? 'zp' : null;
          if (pass === 1 && mode === 'zp' && !table.zp) mode = null;
        } else if (op.mode === 'x' || op.mode === 'y') {
          const z = 'zp' + op.mode, a = 'ab' + op.mode;
          if (pass === 2) mode = sizeOf.get(li);
          else mode = (table[z] && !forceAbs && !unresolved && value >= 0 && value <= 0xFF) ? z : table[a] ? a : table[z] ? z : null;
        } else mode = table[op.mode] ? op.mode : null;
        if (!mode || !table[mode]) throw new LineError(`${mn} does not support this addressing mode (${rest || 'implied'})`);
        if (pass === 1) sizeOf.set(li, mode);
        const [opcode] = table[mode];
        const bytes = [opcode];
        const len = MODES[mode].len;
        if (mode === 'rel') {
          const target = value;
          const off = target - (pc + 2);
          if (pass === 2 && (off < -128 || off > 127)) throw new LineError(`branch target out of range (${off} bytes)`);
          bytes.push(off & 0xFF);
        } else if (len === 2) {
          if (pass === 2 && (mode === 'imm' ? (value < -128 || value > 255) : (value < 0 || value > 255))) throw new LineError(`operand ${value} does not fit in a byte${mode === 'imm' ? '' : ' (zero page)'}`);
          bytes.push(value & 0xFF);
        } else if (len === 3) {
          if (pass === 2 && (value < 0 || value > 0xFFFF)) throw new LineError(`address ${value} out of range`);
          bytes.push(value & 0xFF, (value >> 8) & 0xFF);
        }
        emitted = bytes; emit(bytes, lineNo);
        listing.push({ line: lineNo, addr: startPc, bytes, src: raw });
      } catch (e) {
        if (!(e instanceof LineError)) throw e;
        allErrors.push({ line: lineNo, message: e.message }); failed.add(li);
        listing.push({ line: lineNo, addr: startPc, bytes: [], src: raw });
      }
    }
    result = { segments, listing };
  }
  if (allErrors.length) throw new AsmError(allErrors.sort((a, b) => a.line - b.line));
  const image = new Uint8Array(0x10000);
  const used = [];
  let size = 0;
  for (const s of result.segments) {
    if (!s.bytes.length) continue;
    for (let k = 0; k < s.bytes.length; k++) {
      if (used[s.origin + k]) throw new AsmError([{ line: 0, message: `overlapping output at $${(s.origin + k).toString(16)}` }]);
      used[s.origin + k] = true; image[s.origin + k] = s.bytes[k];
    }
    size += s.bytes.length;
  }
  const segments = result.segments.filter((s) => s.bytes.length);
  return { segments, symbols: Object.fromEntries(symbols), listing: result.listing, image, entry: segments.length ? segments[0].origin : null, size };
}

export function formatListing(res) {
  const hex = (n, w) => n.toString(16).toUpperCase().padStart(w, '0');
  return res.listing.map((l) => {
    const b = l.bytes.slice(0, 3).map((x) => hex(x, 2)).join(' ');
    return `${String(l.line).padStart(4)}  ${l.bytes.length || /\S/.test(l.src) ? hex(l.addr, 4) : '    '}  ${b.padEnd(9)} ${l.bytes.length > 3 ? '+' : ' '} ${l.src}`;
  }).join('\n');
}
