// Expression language: tokenizer, parser, printer, evaluator, derivative, rewriting.
// Nodes: {k:'num',v} {k:'var',n} {k:'+'|'-'|'*'|'/'|'^',a,b} {k:'neg',a} {k:'fn',f,a}

export class FormulaError extends Error {
  constructor(msg, pos) { super(msg); this.name = 'FormulaError'; this.pos = pos; }
}
const D = Math.PI / 180;
// name: [value, derivative as a function of the argument node, inverse name or builder]
const N = v => ({ k: 'num', v });
const V = n => ({ k: 'var', n });
const FN = (f, a) => ({ k: 'fn', f, a });
export const FUNCS = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan,
  asin: Math.asin, acos: Math.acos, atan: Math.atan,
  sind: x => Math.sin(x * D), cosd: x => Math.cos(x * D), tand: x => Math.tan(x * D),
  asind: x => Math.asin(x) / D, acosd: x => Math.acos(x) / D, atand: x => Math.atan(x) / D,
  sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh,
  asinh: Math.asinh, acosh: Math.acosh, atanh: Math.atanh,
  exp: Math.exp, ln: Math.log, log: Math.log10, sqrt: Math.sqrt, cbrt: Math.cbrt, abs: Math.abs,
};
const ALIAS = { log10: 'log', arcsin: 'asin', arccos: 'acos', arctan: 'atan' };
const INVERSE = {
  sin: 'asin', cos: 'acos', tan: 'atan', asin: 'sin', acos: 'cos', atan: 'tan',
  sind: 'asind', cosd: 'acosd', tand: 'atand', asind: 'sind', acosd: 'cosd', atand: 'tand',
  sinh: 'asinh', tanh: 'atanh', asinh: 'sinh', acosh: 'cosh', atanh: 'tanh', exp: 'ln', ln: 'exp',
};

function tokenize(s) {
  const out = []; let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    let m;
    if ((m = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(s.slice(i)))) { out.push({ t: 'num', v: parseFloat(m[0]), i }); i += m[0].length; continue; }
    if ((m = /^[\p{L}_][\p{L}\p{Nd}_]*/u.exec(s.slice(i)))) { out.push({ t: 'id', v: m[0], i }); i += m[0].length; continue; }
    if (s.startsWith('**', i)) { out.push({ t: '^', i }); i += 2; continue; }
    const alt = { '·': '*', '×': '*', '÷': '/', '−': '-' }[c] || c;
    if ('+-*/^()='.includes(alt)) { out.push({ t: alt, i }); i++; continue; }
    if (c === '²') { out.push({ t: '^', i }, { t: 'num', v: 2, i }); i++; continue; }
    if (c === '³') { out.push({ t: '^', i }, { t: 'num', v: 3, i }); i++; continue; }
    if (c === '[' || c === ']' || c === '{' || c === '}') throw new FormulaError(`use round brackets ( ) instead of "${c}"`, i);
    throw new FormulaError(`unexpected character "${c}"`, i);
  }
  out.push({ t: 'end', i: s.length });
  return out;
}

/** Parse "lhs = rhs" into {lhs, rhs}. A formula with no "=" is rejected. */
export function parseEquation(s) {
  const toks = tokenize(s); let p = 0;
  const peek = () => toks[p];
  const name = t => t.t === 'end' ? 'the end of the formula' : `"${t.v ?? t.t}"`;
  const eat = t => { if (peek().t !== t) throw new FormulaError(`expected "${t}" but found ${name(peek())}`, peek().i); return toks[p++]; };
  function sum() {
    let a = term();
    while (peek().t === '+' || peek().t === '-') { const k = toks[p++].t; a = { k, a, b: term() }; }
    return a;
  }
  function term() {
    let a = unary();
    for (;;) {
      const t = peek().t;
      if (t === '*' || t === '/') { p++; a = { k: t, a, b: unary() }; }
      else if (t === '(' || t === 'id' || t === 'num') a = { k: '*', a, b: power() }; // implicit product
      else return a;
    }
  }
  function unary() {
    if (peek().t === '-') { p++; return { k: 'neg', a: unary() }; }
    if (peek().t === '+') { p++; return unary(); }
    return power();
  }
  function power() {
    const a = atom();
    if (peek().t === '^') { p++; return { k: '^', a, b: unary() }; }
    return a;
  }
  function atom() {
    const t = toks[p];
    if (t.t === 'num') { p++; return N(t.v); }
    if (t.t === '(') { p++; const e = sum(); eat(')'); return e; }
    if (t.t === 'id') {
      p++;
      const f = ALIAS[t.v] || t.v;
      if (Object.hasOwn(FUNCS, f)) {
        if (peek().t !== '(') throw new FormulaError(`${t.v} needs brackets, e.g. ${t.v}(x)`, t.i);
        p++; const e = sum(); eat(')'); return FN(f, e);
      }
      if (peek().t === '(' && t.v.length > 1 && t.v !== 'pi' && peek().i === t.i + t.v.length)
        throw new FormulaError(`unknown function "${t.v}" (for a product write ${t.v}*(...))`, t.i);
      if (t.v === 'pi' || t.v === 'π') return N(Math.PI);
      return V(t.v);
    }
    throw new FormulaError(`expected a value but found ${name(t)}`, t.i);
  }
  const lhs = sum();
  if (peek().t !== '=') throw new FormulaError(peek().t === 'end' ? 'this needs to be an equation, e.g. "w = u*v"' : `unexpected ${name(peek())}`, peek().i);
  p++;
  const rhs = sum();
  if (peek().t !== 'end') throw new FormulaError(`unexpected ${name(peek())}`, peek().i);
  return { lhs, rhs };
}

// ---------- structure ----------
export function vars(e, s = new Set()) {
  if (e.k === 'var') s.add(e.n);
  if (e.a) vars(e.a, s); if (e.b) vars(e.b, s);
  return s;
}
const isN = (e, v) => e.k === 'num' && (v === undefined || e.v === v);
export function add(a, b) { if (isN(a, 0)) return b; if (isN(b, 0)) return a; if (isN(a) && isN(b)) return N(a.v + b.v); return { k: '+', a, b }; }
export function sub(a, b) { if (isN(b, 0)) return a; if (isN(a, 0)) return neg(b); if (isN(a) && isN(b)) return N(a.v - b.v); return { k: '-', a, b }; }
export function mul(a, b) { if (isN(a, 0) || isN(b, 0)) return N(0); if (isN(a, 1)) return b; if (isN(b, 1)) return a; if (isN(a) && isN(b)) return N(a.v * b.v); return { k: '*', a, b }; }
export function div(a, b) { if (isN(a, 0)) return N(0); if (isN(b, 1)) return a; if (isN(a) && isN(b)) return N(a.v / b.v); return { k: '/', a, b }; }
export function pow(a, b) { if (isN(b, 1)) return a; if (isN(b, 0)) return N(1); if (isN(a) && isN(b)) return N(a.v ** b.v); return { k: '^', a, b }; }
export function neg(a) { if (isN(a)) return N(-a.v); if (a.k === 'neg') return a.a; return { k: 'neg', a }; }
export const num = N, variable = V, fn = FN;

/** Substitute constants and fold. */
export function subst(e, env) {
  switch (e.k) {
    case 'num': return e;
    case 'var': return Object.hasOwn(env, e.n) ? N(env[e.n]) : e;
    case 'neg': return neg(subst(e.a, env));
    case 'fn': { const a = subst(e.a, env); return isN(a) ? N(FUNCS[e.f](a.v)) : FN(e.f, a); }
    default: return { '+': add, '-': sub, '*': mul, '/': div, '^': pow }[e.k](subst(e.a, env), subst(e.b, env));
  }
}

/** Compile to a function of a positional array, names giving the order. */
export function compile(e, names) {
  const slow = closures(e, names); // also checks every variable is known
  try { return new Function('F', 'sq', 'pow', `return x=>${source(e, names)}`)(FUNCS, t => t * t, Math.pow); } catch { return slow; } // pages may forbid generated code
}
/** JavaScript text built only from numbers, x[i] and our own function names, never from user text. */
function source(e, names) {
  switch (e.k) {
    case 'num': return `(${e.v})`;
    case 'var': return `x[${names.indexOf(e.n)}]`;
    case 'neg': return `(-${source(e.a, names)})`;
    case 'fn': return `F.${e.f}(${source(e.a, names)})`;
    case '^': return isN(e.b, 2) ? `sq(${source(e.a, names)})` : `pow(${source(e.a, names)},${source(e.b, names)})`;
    default: return `(${source(e.a, names)}${e.k}${source(e.b, names)})`;
  }
}
function closures(e, names) {
  switch (e.k) {
    case 'num': { const v = e.v; return () => v; }
    case 'var': { const i = names.indexOf(e.n); if (i < 0) throw new FormulaError(`unknown variable "${e.n}"`); return x => x[i]; }
    case 'neg': { const a = closures(e.a, names); return x => -a(x); }
    case 'fn': { const a = closures(e.a, names), f = FUNCS[e.f]; return x => f(a(x)); }
  }
  const a = closures(e.a, names), b = closures(e.b, names);
  switch (e.k) {
    case '+': return x => a(x) + b(x);
    case '-': return x => a(x) - b(x);
    case '*': return x => a(x) * b(x);
    case '/': return x => a(x) / b(x);
    case '^': if (isN(e.b, 2)) return x => { const t = a(x); return t * t; };
      return x => Math.pow(a(x), b(x));
  }
}

export function diff(e, v) {
  switch (e.k) {
    case 'num': return N(0);
    case 'var': return N(e.n === v ? 1 : 0);
    case 'neg': return neg(diff(e.a, v));
    case '+': return add(diff(e.a, v), diff(e.b, v));
    case '-': return sub(diff(e.a, v), diff(e.b, v));
    case '*': return add(mul(diff(e.a, v), e.b), mul(e.a, diff(e.b, v)));
    case '/': return div(sub(mul(diff(e.a, v), e.b), mul(e.a, diff(e.b, v))), pow(e.b, N(2)));
    case '^': {
      const da = diff(e.a, v), db = diff(e.b, v);
      if (isN(db, 0)) return mul(mul(e.b, pow(e.a, sub(e.b, N(1)))), da);
      return mul(e, add(mul(db, FN('ln', e.a)), mul(e.b, div(da, e.a))));
    }
    case 'fn': {
      const a = e.a, da = diff(a, v); if (isN(da, 0)) return N(0);
      const one = N(1), sq = x => pow(x, N(2));
      const d = {
        sin: () => FN('cos', a), cos: () => neg(FN('sin', a)), tan: () => add(one, sq(FN('tan', a))),
        asin: () => div(one, FN('sqrt', sub(one, sq(a)))), acos: () => div(N(-1), FN('sqrt', sub(one, sq(a)))), atan: () => div(one, add(one, sq(a))),
        sind: () => mul(N(D), FN('cosd', a)), cosd: () => mul(N(-D), FN('sind', a)), tand: () => mul(N(D), add(one, sq(FN('tand', a)))),
        asind: () => div(N(1 / D), FN('sqrt', sub(one, sq(a)))), acosd: () => div(N(-1 / D), FN('sqrt', sub(one, sq(a)))), atand: () => div(N(1 / D), add(one, sq(a))),
        sinh: () => FN('cosh', a), cosh: () => FN('sinh', a), tanh: () => sub(one, sq(FN('tanh', a))),
        asinh: () => div(one, FN('sqrt', add(sq(a), one))), acosh: () => div(one, FN('sqrt', sub(sq(a), one))), atanh: () => div(one, sub(one, sq(a))),
        exp: () => e, ln: () => div(one, a), log: () => div(N(1 / Math.LN10), a),
        sqrt: () => div(N(0.5), e), cbrt: () => div(N(1 / 3), sq(e)), abs: () => div(a, e),
      }[e.f]();
      return mul(d, da);
    }
  }
}

// ---------- printing ----------
export function fmt(v, digits = 6) {
  if (!Number.isFinite(v)) return String(v);
  if (v === 0) return '0';
  const r = Number(v.toPrecision(digits));
  const s = String(r);
  return s.includes('e') ? s.replace('e+', 'e') : s;
}
const PREC = { '+': 1, '-': 1, neg: 2, '*': 3, '/': 3, '^': 5 };
export function show(e, digits = 6) {
  const p = x => x.k === 'num' ? (x.v < 0 ? 2 : 9) : PREC[x.k] ?? 9;
  const w = (x, min) => p(x) < min ? `(${show(x, digits)})` : show(x, digits);
  switch (e.k) {
    case 'num': return fmt(e.v, digits);
    case 'var': return e.n;
    case 'neg': return '-' + w(e.a, 3);
    case 'fn': return `${e.f}(${show(e.a, digits)})`;
    case '+': return `${w(e.a, 1)} + ${w(e.b, 3)}`;
    case '-': return `${w(e.a, 1)} - ${w(e.b, 3)}`;
    case '*': return `${w(e.a, 2)}*${w(e.b, 4)}`;
    case '/': return `${w(e.a, 3)}/${w(e.b, 4)}`;
    case '^': return `${w(e.a, 6)}^${w(e.b, 6)}`;
  }
}

// ---------- rewriting ----------
/** Expression as numerator/denominator, clearing nested fractions. */
export function fraction(e) {
  switch (e.k) {
    case 'neg': { const f = fraction(e.a); return { n: neg(f.n), d: f.d }; }
    case '+': case '-': {
      const x = fraction(e.a), y = fraction(e.b), op = e.k === '+' ? add : sub;
      if (show(x.d, 17) === show(y.d, 17)) return { n: op(x.n, y.n), d: x.d };
      return { n: op(mul(x.n, y.d), mul(y.n, x.d)), d: mul(x.d, y.d) };
    }
    case '*': { const x = fraction(e.a), y = fraction(e.b); return { n: mul(x.n, y.n), d: mul(x.d, y.d) }; }
    case '/': { const x = fraction(e.a), y = fraction(e.b); return { n: mul(x.n, y.d), d: mul(x.d, y.n) }; }
    case '^': if (isN(e.b) && Number.isInteger(e.b.v)) {
      const x = fraction(e.a);
      return e.b.v < 0 ? { n: pow(x.d, N(-e.b.v)), d: pow(x.n, N(-e.b.v)) } : { n: pow(x.n, e.b), d: pow(x.d, e.b) };
    }
  }
  return { n: e, d: N(1) };
}
export const clearFractions = ({ lhs, rhs }) => {
  const l = fraction(lhs), r = fraction(rhs);
  if (show(l.d, 17) === show(r.d, 17)) return sub(l.n, r.n);
  return sub(mul(l.n, r.d), mul(r.n, l.d));
};

/** Undo the outermost operation of the many-variable side; null when nothing can be peeled. */
export function peel({ lhs, rhs }) {
  const nl = vars(lhs).size, nr = vars(rhs).size;
  if (nl > 1 && nr > 1) return null;
  if (nl > nr) { const r = peel({ lhs: rhs, rhs: lhs }); return r; }
  const c = x => vars(x).size === 0, L = lhs, R = rhs;
  const to = (l, r) => ({ lhs: l, rhs: r });
  if (nr < 2) return null;
  switch (R.k) {
    case 'neg': return to(neg(L), R.a);
    case '+': if (c(R.a)) return to(sub(L, R.a), R.b); if (c(R.b)) return to(sub(L, R.b), R.a); break;
    case '-': if (c(R.a)) return to(sub(R.a, L), R.b); if (c(R.b)) return to(add(L, R.b), R.a); break;
    case '*': if (c(R.a)) return to(div(L, R.a), R.b); if (c(R.b)) return to(div(L, R.b), R.a); break;
    case '/': if (c(R.a)) return to(div(R.a, L), R.b); if (c(R.b)) return to(mul(L, R.b), R.a); break;
    case '^':
      if (c(R.b)) return to(pow(L, N(1 / R.b.v)), R.a);
      if (c(R.a)) return to(div(FN('ln', L), FN('ln', R.a)), R.b);
      break;
    case 'fn':
      if (R.f === 'sqrt') return to(pow(L, N(2)), R.a);
      if (R.f === 'cbrt') return to(pow(L, N(3)), R.a);
      if (R.f === 'log') return to(pow(N(10), L), R.a);
      if (INVERSE[R.f]) return to(FN(INVERSE[R.f], L), R.a);
  }
  // product containing a root of several variables: raise both sides to clear it
  const root = findRoot(R);
  if (root && root !== 1) return to(pow(L, N(1 / root)), raise(R, 1 / root));
  return null;
}
function findRoot(e) {
  if (e.k === '*' || e.k === '/') return findRoot(e.a) || findRoot(e.b);
  if (vars(e).size < 2) return null;
  if (e.k === 'fn' && e.f === 'sqrt') return 1 / 2;
  if (e.k === 'fn' && e.f === 'cbrt') return 1 / 3;
  if (e.k === '^' && isN(e.b)) return e.b.v;
  return null;
}
function raise(e, p) {
  if (e.k === '*' || e.k === '/') return { k: e.k, a: raise(e.a, p), b: raise(e.b, p) };
  if (e.k === 'fn' && e.f === 'sqrt') return pow(e.a, N(p / 2));
  if (e.k === 'fn' && e.f === 'cbrt') return pow(e.a, N(p / 3));
  if (e.k === '^' && isN(e.b)) return pow(e.a, N(Math.abs(e.b.v * p - Math.round(e.b.v * p)) < 1e-12 ? Math.round(e.b.v * p) : e.b.v * p));
  return pow(e, N(p));
}

/** All distinct subexpressions that depend on exactly the variable v. */
export function subexpressions(e, v, out = new Map()) {
  const s = vars(e);
  if (s.size === 1 && s.has(v)) out.set(show(e, 17), e);
  if (e.a) subexpressions(e.a, v, out);
  if (e.b) subexpressions(e.b, v, out);
  return out;
}
