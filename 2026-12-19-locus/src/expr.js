// Parametric dimensions: a dimension's value may be an expression over named
// variables and other dimensions, e.g. `w/2`, `sqrt(a^2 + b^2)`, `k7 * 1.5`.
// Trigonometric functions work in degrees (the unit angle dimensions use).

import { CONSTRAINTS } from './constraints.js';

export class ExprError extends Error {}

const FUNCS = {
  sqrt: [1, (a) => Math.sqrt(a)], abs: [1, Math.abs],
  sin: [1, (a) => Math.sin((a * Math.PI) / 180)], cos: [1, (a) => Math.cos((a * Math.PI) / 180)],
  tan: [1, (a) => Math.tan((a * Math.PI) / 180)],
  asin: [1, (a) => (Math.asin(a) * 180) / Math.PI], acos: [1, (a) => (Math.acos(a) * 180) / Math.PI],
  atan: [1, (a) => (Math.atan(a) * 180) / Math.PI], atan2: [2, (y, x) => (Math.atan2(y, x) * 180) / Math.PI],
  min: [2, Math.min], max: [2, Math.max], round: [1, Math.round], floor: [1, Math.floor], ceil: [1, Math.ceil],
};
const CONSTS = { pi: Math.PI, e: Math.E };

function tokenize(src) {
  const toks = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) { i++; continue; }
    const num = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i));
    if (num) { toks.push({ t: 'num', v: parseFloat(num[0]), at: i }); i += num[0].length; continue; }
    const id = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i));
    if (id) { toks.push({ t: 'id', v: id[0], at: i }); i += id[0].length; continue; }
    if ('+-*/^(),'.includes(ch)) { toks.push({ t: ch, at: i }); i++; continue; }
    throw new ExprError(`unexpected character "${ch}" at position ${i + 1}`);
  }
  toks.push({ t: 'end', at: src.length });
  return toks;
}

// Parse to an AST: {num} | {id} | {call, args} | {op, a, b} | {neg}
export function parse(src) {
  if (typeof src !== 'string' || !src.trim()) throw new ExprError('empty expression');
  const toks = tokenize(src);
  let pos = 0;
  const peek = () => toks[pos];
  const eat = (t) => {
    if (toks[pos].t !== t) throw new ExprError(`expected "${t}" at position ${toks[pos].at + 1}${toks[pos].t === 'end' ? ' (end of input)' : ''}`);
    return toks[pos++];
  };
  function expr() {
    let a = term();
    while (peek().t === '+' || peek().t === '-') { const op = toks[pos++].t; a = { op, a, b: term() }; }
    return a;
  }
  function term() {
    let a = unary();
    while (peek().t === '*' || peek().t === '/') { const op = toks[pos++].t; a = { op, a, b: unary() }; }
    return a;
  }
  function unary() {
    if (peek().t === '-') { pos++; return { neg: unary() }; }
    if (peek().t === '+') { pos++; return unary(); }
    return power();
  }
  function power() {
    const a = atom();
    if (peek().t === '^') { pos++; return { op: '^', a, b: unary() }; }
    return a;
  }
  function atom() {
    const tk = peek();
    if (tk.t === 'num') { pos++; return { num: tk.v }; }
    if (tk.t === 'id') {
      pos++;
      if (peek().t === '(') {
        pos++;
        const args = [];
        if (peek().t !== ')') { args.push(expr()); while (peek().t === ',') { pos++; args.push(expr()); } }
        eat(')');
        const f = Object.hasOwn(FUNCS, tk.v) ? FUNCS[tk.v] : null;
        if (!f) throw new ExprError(`unknown function "${tk.v}"`);
        if (f[0] !== args.length) throw new ExprError(`${tk.v}() takes ${f[0]} argument${f[0] > 1 ? 's' : ''}, got ${args.length}`);
        return { call: tk.v, args };
      }
      return { id: tk.v };
    }
    if (tk.t === '(') { pos++; const e = expr(); eat(')'); return e; }
    throw new ExprError(tk.t === 'end' ? 'unexpected end of expression' : `unexpected "${tk.t}" at position ${tk.at + 1}`);
  }
  const ast = expr();
  if (peek().t !== 'end') throw new ExprError(`unexpected "${peek().v ?? peek().t}" at position ${peek().at + 1}`);
  return ast;
}

export function identifiers(ast, out = new Set()) {
  if (ast.id && !Object.hasOwn(CONSTS, ast.id)) out.add(ast.id);
  if (ast.args) ast.args.forEach((a) => identifiers(a, out));
  if (ast.a) identifiers(ast.a, out);
  if (ast.b) identifiers(ast.b, out);
  if (ast.neg) identifiers(ast.neg, out);
  return out;
}

export function evaluate(ast, lookup) {
  if ('num' in ast) return ast.num;
  if (ast.id) return Object.hasOwn(CONSTS, ast.id) ? CONSTS[ast.id] : lookup(ast.id);
  if (ast.neg) return -evaluate(ast.neg, lookup);
  if (ast.call) return FUNCS[ast.call][1](...ast.args.map((a) => evaluate(a, lookup)));
  const a = evaluate(ast.a, lookup), b = evaluate(ast.b, lookup);
  switch (ast.op) {
    case '+': return a + b;
    case '-': return a - b;
    case '*': return a * b;
    case '/': return a / b;
    case '^': return Math.pow(a, b);
  }
  throw new ExprError('bad expression tree');
}

export const VAR_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

// Evaluate every variable and expression-driven dimension of a sketch, writing
// results into constraint.value. Detects unknown names and dependency cycles.
// Returns {ok, values: Map(name -> number), error?}.
export function applyExpressions(sketch) {
  const nodes = new Map(); // name -> {ast | value}
  try {
    for (const [name, src] of sketch.variables) {
      if (!VAR_NAME.test(name)) throw new ExprError(`invalid variable name "${name}"`);
      if (Object.hasOwn(CONSTS, name) || Object.hasOwn(FUNCS, name)) throw new ExprError(`"${name}" is a built-in name; pick another variable name`);
      if (sketch.constraints.has(name) || sketch.entities.has(name)) throw new ExprError(`variable "${name}" clashes with a sketch id`);
      nodes.set(name, { ast: parseWith(src, `variable ${name}`) });
    }
    for (const c of sketch.constraints.values()) {
      if (c.value === undefined && c.expr == null) continue;
      nodes.set(c.id, c.expr != null ? { ast: parseWith(c.expr, `dimension ${c.id}`), c } : { value: c.value });
    }
  } catch (err) {
    return { ok: false, error: err.message };
  }
  const values = new Map();
  const state = new Map(); // name -> 'visiting' | 'done'
  const resolve = (name, path) => {
    if (state.get(name) === 'done') return values.get(name);
    const node = nodes.get(name);
    if (!node) throw new ExprError(`unknown name "${name}" in ${path[path.length - 1] ?? 'expression'}`);
    if (state.get(name) === 'visiting') {
      const cyc = [...path.slice(path.indexOf(name)), name];
      throw new ExprError(`circular reference: ${cyc.join(' → ')}`);
    }
    state.set(name, 'visiting');
    let v;
    if ('value' in node) v = node.value;
    else v = evaluate(node.ast, (id) => resolve(id, [...path, name]));
    if (!Number.isFinite(v)) throw new ExprError(`${name} evaluates to ${v}`);
    state.set(name, 'done');
    values.set(name, v);
    return v;
  };
  try {
    for (const name of nodes.keys()) resolve(name, []);
    for (const node of nodes.values()) {
      if (!node.c) continue;
      const v = values.get(node.c.id);
      const def = CONSTRAINTS[node.c.kind];
      if (v < 0 && def.value === 'length') throw new ExprError(`dimension ${node.c.id} = ${node.c.expr} evaluates to a negative length (${v})`);
      if (v === 0 && def.positive) throw new ExprError(`dimension ${node.c.id} = ${node.c.expr} evaluates to zero, but a ${def.label.toLowerCase()} must be greater than zero`);
    }
    // all validated: only now write (so a failure leaves every value untouched)
    for (const node of nodes.values()) if (node.c) node.c.value = values.get(node.c.id);
  } catch (err) {
    return { ok: false, error: err.message };
  }
  return { ok: true, values };
}

function parseWith(src, what) {
  try { return parse(src); } catch (err) { throw new ExprError(`${what}: ${err.message}`); }
}
