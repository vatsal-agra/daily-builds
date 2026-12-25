import test from 'node:test'; import assert from 'node:assert/strict';
import { parseEquation, compile, show, diff, fraction, peel } from '../src/expr.js';
import { rng, svd, matmul, transpose } from '../src/linalg.js';
import { Problem, parseSpec, niceRange } from '../src/problem.js';
const N = ['a', 'b', 'c'], ev = (s, x) => compile(parseEquation('w=' + s).rhs, N)(x), near = (p, q, t = 1e-9) => Math.abs(p - q) <= t * (1 + Math.abs(q));

test('precedence, implicit products and unicode', () => {
  assert.equal(ev('2+3*4^2', [0, 0, 0]), 50); assert.equal(ev('-2^2', [0, 0, 0]), -4); assert.equal(ev('2^3^2', [0, 0, 0]), 512);
  assert.equal(ev('2a(b+1)', [3, 4, 0]), 30); assert.equal(ev('a²·b', [3, 2, 0]), 18); assert.ok(near(ev('sind(30)+log(100)+ln(exp(1))', [0, 0, 0]), 3.5));
});
test('4000 random expressions agree with JavaScript, survive printing, clearing fractions and differentiation', () => {
  const r = rng(5), pk = a => a[Math.floor(r() * a.length)];
  const g = d => { if (!d || r() < 0.2) return r() < 0.6 ? pk(N) : (r() * 9 + 0.1).toFixed(2); const k = pk('+-*/^nf'); if (k === 'n') return `(-(${g(d - 1)}))`; if (k === 'f') return `${pk(['sqrt', 'ln', 'exp', 'sin', 'atan'])}(${g(d - 1)})`; if (k === '^') return `(${g(d - 1)})^${pk(['2', '3', '0.5', '(-1)'])}`; return r() < 0.5 ? `(${g(d - 1)}${k}${g(d - 1)})` : `${g(d - 1)} ${k} ${g(d - 1)}`; };
  let n = 0, slopes = 0;
  for (let i = 0; i < 4000; i++) {
    const s = g(4), x = [r() * 3 + 0.2, r() * 3 + 0.2, r() * 3 + 0.2], v = Function(...N, 'return ' + s.replace(/\^/g, '**').replace(/(sqrt|exp|sin|atan)/g, 'Math.$1').replace(/ln/g, 'Math.log'))(...x); if (!Number.isFinite(v)) continue; n++;
    const e = parseEquation('w=' + s).rhs, f = compile(e, N); assert.ok(near(f(x), v), s); assert.ok(near(ev(show(e, 17), x), v), s);
    const q = fraction(e), z = compile(q.n, N)(x) / compile(q.d, N)(x); if (Number.isFinite(z)) assert.ok(near(z, v, 1e-6), s);
    const h = 1e-5, at = t => f([x[0] + t, x[1], x[2]]), e1 = (at(h) - at(-h)) / (2 * h), e2 = (at(h / 2) - at(-h / 2)) / h, D = compile(diff(e, 'a'), N)(x);
    if (Number.isFinite(D) && Math.abs(e1 - e2) < 1e-6 * (1 + Math.abs(e1)) && Math.abs(v) < 1e5) { slopes++; assert.ok(near(D, e1, 1e-3), `d/da ${s}`); }
  }
  assert.ok(n > 3000 && slopes > 2500, `${n} ${slopes}`);
});
test('peeling undoes the outer operation', () => { const p = peel(parseEquation('w = sqrt(u^2+v^2)')); assert.equal(`${show(p.lhs)}=${show(p.rhs)}`, 'w^2=u^2 + v^2'); });
test('SVD reconstructs and resolves tiny singular values', () => {
  const r = rng(1), A = Array.from({ length: 7 }, () => Array.from({ length: 4 }, r)); A.forEach(q => { q[3] = q[0] + q[1] + 1e-11 * r(); });
  const { U, s, V } = svd(A), B = matmul(U.map(q => q.map((v, i) => v * s[i])), transpose(V)); A.forEach((q, i) => q.forEach((v, j) => assert.ok(Math.abs(v - B[i][j]) < 1e-13)));
  assert.ok(s[3] > 1e-13 && s[3] < 1e-10, String(s[3]));
});
test('errors are specific', () => {
  const bad = (t, re) => assert.throws(() => new Problem(t), e => e.name === 'FormulaError' && re.test(e.message), t);
  bad('w=u*', /end of the formula/); bad('w=foo(u)+v', /unknown function "foo"/); bad('w=u*v\nu:1..2', /range for v/); bad('w=u*v\nu:3..1\nv:1..2', /low to high/);
  bad('w=2*u\nu:1..2', /at least 3 variables/); bad('w=u/v\nu:1..2\nv:-1..1', /division by zero/); bad('w=u*v\nu:1..1e999\nv:1..2', /finite/); bad('w=u*v\nu:1..2..3\nv:1..2', /too many/);
  bad('', /no formula/); bad('w=a+b+c+d+e+f\n', /at most 6/); bad('w=u*v\nq:1..2', /does not appear/); bad('w=[u]*v', /round brackets/);
});
test('spec format: constants, units, descriptions, automatic range', () => {
  const p = new Problem('title: T\nlet g = 9.81\nlet k = 2*g  # comment\nw = k*u*v\nu: 1 to 2 m/s "Speed"\nv: 1..5'); assert.equal(p.v[0].unit, 'm/s'); assert.equal(p.v[0].desc, 'Speed'); assert.deepEqual([p.v[2].lo, p.v[2].hi], [10, 200]);
  assert.deepEqual(niceRange(3, 97), [0, 100].map((v, i) => i ? 100 : 2)); assert.equal(parseSpec('w=u*v\nexample: u=1, v=-2').example.v, -2);
});
test('solver finds close, tangent and end-of-range roots', () => {
  const p = new Problem('x^2+p*x+q=0\np:-10..10\nq:-10..10\nx:0.1..10'), at = (a, b) => p.solve(p.names.indexOf('x'), p.names.map(n => ({ p: a, q: b, x: 0 }[n])));
  assert.ok(at(-6, 8.9999).length === 2); assert.ok(near(at(-5, 6)[0], 2) && near(at(-5, 6)[1], 3)); assert.equal(at(1, 1).length, 0); assert.ok(near(at(0, -100 + 90.0001)[0], Math.sqrt(9.9999)));
});
