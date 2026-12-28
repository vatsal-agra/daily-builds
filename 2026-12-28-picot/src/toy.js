// Toy files: parts, where they join, eyes and colours. Compiles every part, checks it by simulation,
// and works out the sewing instructions.
import { ball, tube, lathe, place, mirror, dist, addv, sub, dot } from './shapes.js';
import { parseObj, components, checkClosed, refine, insideMesh, meshVolume, cutLimb } from './mesh.js';
import { topology, distances, isoline } from './geodesic.js';
import { slices, compileSurface, ForkError, align, meshDistance } from './compile.js';
import { buildNet, relax, normals } from './fabric.js';
import { parsePattern, writeRound } from './pattern.js';

export class ToyError extends Error {
  constructor(msg, line = null) { super(line ? `line ${line}: ${msg}` : msg); this.line = line; }
}
const DIRS = { top: [0, 0, 1], bottom: [0, 0, -1], left: [-1, 0, 0], right: [1, 0, 0], front: [0, -1, 0], back: [0, 1, 0] };
const LIMIT = 1000; // mm

// ---------------------------------------------------------------- reading

export function parseToy(text) {
  const toy = { name: 'Toy', gauge: { w: 5.1, h: 4.6 }, colors: {}, parts: [], eyes: [] };
  let part = null;
  text.split(/\r?\n/).forEach((raw, i) => {
    const ln = i + 1, s = raw.replace(/(^|\s)#(?![0-9a-fA-F]{6}\b).*$/, '').trim();
    if (!s) return;
    const w = s.split(/\s+/), fail = m => { throw new ToyError(m, ln); };
    const nums = (a, n, what, min = -LIMIT) => { const v = a.map(Number); if (v.length !== n || v.some(x => !Number.isFinite(x))) fail(`${what} needs ${n} number${n > 1 ? 's' : ''}`); if (v.some(x => x < min || x > LIMIT)) fail(`${what}: sizes must be between ${min} and ${LIMIT} mm`); return v; };
    const color = c => { if (!toy.colors[c]) fail(`colour "${c}" is not defined; add a line like "color ${c} #aa8866"`); return c; };
    const need = () => part ?? fail(`"${w[0]}" belongs under a part`);
    const shape = o => { if (need().shape) fail(`${part.name} already has a shape`); part.shape = o; };
    const list = (k, what, n, atLeast) => { const v = s.slice(w[0].length).split('/').map(g => nums(g.trim().split(/[\s,]+/), k, what)); if (v.length < atLeast) fail(`${w[0]} needs at least ${atLeast} points separated by "/"`); if (v.length > n) fail(`${w[0]} takes at most ${n} points`); return v; };
    switch (w[0].toLowerCase()) {
      case 'toy': toy.name = w.slice(1).join(' ') || fail('the toy needs a name'); break;
      case 'gauge': { const v = nums(s.slice(5).replace(/mm/g, '').split(/[x\s]+/).filter(Boolean), 2, 'gauge (stitch width x round height)', 1); if (v.some(x => x > 60)) fail('gauge: a stitch is at most 60 mm here'); toy.gauge = { w: v[0], h: v[1] }; break; }
      case 'color': case 'colour': { if (!/^[a-z][a-z0-9]*$/i.test(w[1] ?? '') || !/^#[0-9a-f]{6}$/i.test(w[2] ?? '')) fail('write colours as "color brown #9b6a43"'); toy.colors[w[1].toLowerCase()] = w[2].toLowerCase(); break; }
      case 'part': {
        const m = /^part\s+([a-z][a-z0-9_-]*)\s+([a-z][a-z0-9]*)(\s+pair)?(?:\s+on\s+([a-z][a-z0-9_-]*))?$/i.exec(s);
        if (!m) fail('write parts as "part ear brown pair on head" ("pair" and "on" are optional)');
        if (toy.parts.some(p => p.name === m[1])) fail(`there are two parts called ${m[1]}`);
        if (m[4] && !toy.parts.some(p => p.name === m[4])) fail(`${m[1]} goes on "${m[4]}", which has not been described yet`);
        if (m[4] && toy.parts.find(p => p.name === m[4]).pair) fail(`${m[1]} cannot be sewn to ${m[4]}, because that is a pair`);
        if (toy.parts.length >= 24) fail('at most 24 parts');
        part = { name: m[1], color: color(m[2].toLowerCase()), pair: !!m[3], on: m[4] ?? null, shape: null, at: [0, 0, 0], turn: [0, 0, 0], start: null, patches: [], stripes: null, line: ln };
        toy.parts.push(part); break;
      }
      case 'ball': shape({ k: 'ball', r: nums(w.slice(1), w.length === 2 ? 1 : 3, 'ball', 3) }); if (part.shape.r.length === 1) part.shape.r = Array(3).fill(part.shape.r[0]); break;
      case 'tube': shape({ k: 'tube', p: list(4, 'each tube point (x y z radius)', 40, 2) }); break;
      case 'lathe': shape({ k: 'lathe', p: list(2, 'each lathe point (radius height)', 60, 2) }); if (part.shape.p.some(q => q[0] < 0)) fail('a radius cannot be negative'); break;
      case 'mesh': shape({ k: 'mesh', file: s.slice(4).trim() || fail('which OBJ file?') }); break;
      case 'scale': need().scale = nums(w.slice(1), 1, 'scale (longest side in mm)', 10)[0]; break;
      case 'at': need().at = nums(w.slice(1), 3, 'at'); break;
      case 'turn': need().turn = nums(w.slice(1), 3, 'turn'); break;
      case 'start': if (!DIRS[w[1]]) fail(`start is one of ${Object.keys(DIRS).join(', ')}`); need().start = w[1]; break;
      case 'stripes': {
        const v = w.slice(1), st = [];
        if (!v.length || v.length % 2) fail('write stripes as "stripes cream 2 brown 3"');
        for (let k = 0; k < v.length; k += 2) { const n = +v[k + 1]; if (!Number.isInteger(n) || n < 1 || n > 200) fail('stripe widths are whole rounds'); st.push([color(v[k].toLowerCase()), n]); }
        need().stripes = st; break;
      }
      case 'patch': {
        const m = /^patch\s+([a-z][a-z0-9]*)\s+ball\s+(.+?)\s+at\s+(.+)$/i.exec(s);
        if (!m) fail('write patches as "patch cream ball 20 10 24 at 0 -30 0"');
        need().patches.push({ color: color(m[1].toLowerCase()), r: nums(m[2].split(/\s+/), 3, 'patch ball', 1), at: nums(m[3].split(/\s+/), 3, 'patch position') }); break;
      }
      case 'eye': case 'eyes': {
        const m = /^eyes?\s+([\d.]+)\s+on\s+(\S+)\s+at\s+(.+)$/i.exec(s);
        if (!m) fail('write eyes as "eyes 9 on head at 13 -30 60" (size in mm)');
        if (!toy.parts.some(p => p.name === m[2])) fail(`there is no part called ${m[2]}`);
        toy.eyes.push({ size: nums([m[1]], 1, 'eye size', 1)[0], on: m[2], at: nums(m[3].split(/\s+/), 3, 'eye position'), pair: w[0].toLowerCase() === 'eyes', line: ln }); part = null; break;
      }
      default: fail(`I do not know "${w[0]}"`);
    }
  });
  if (!toy.parts.length) throw new ToyError('no parts; start with something like "part body brown"');
  for (const p of toy.parts) if (!p.shape) throw new ToyError(`${p.name} has no shape (ball, tube, lathe or mesh)`, p.line);
  return toy;
}

// ---------------------------------------------------------------- solids

/**
 * Which way a ball's rounds should face. Asked-for start or, on another part, facing away from it.
 * Otherwise along a long shape and across a flat one: tried both ways, these hold their shape best.
 */
function ballAxis(part, parent) {
  const r = part.shape.r, spin = place({ V: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], inside: null }, { turn: part.turn }).V;
  let d = part.start && DIRS[part.start], weigh = part.start ? [1, 1, 1] : r;
  if (!d && parent) d = sub(part.at, parent.V.reduce((a, v) => addv(a, v, 1 / parent.V.length), [0, 0, 0]));
  if (d) return [2, 0, 1].reduce((b, k) => (Math.abs(dot(spin[k], d)) * weigh[k] > Math.abs(dot(spin[b], d)) * weigh[b] + 1e-6 ? k : b), 2);
  const [a, b, c] = r.slice().sort((x, y) => y - x);
  if (a === c) return 2;
  return r.lastIndexOf(a / b * 1.3 > b / c ? a : c);
}

function solids(part, gauge, load, parent) {
  const res = Math.min(gauge.w, gauge.h) * 0.55, s = part.shape, spot = { at: part.at, turn: part.turn };
  if (s.k === 'ball') return [place(ball(...s.r, res, ballAxis(part, parent)), spot)];
  if (s.k === 'tube') return [place(tube(s.p, res), spot)];
  if (s.k === 'lathe') return [place(lathe(s.p, res), spot)];
  if (!load) throw new Error('mesh files cannot be loaded here');
  const m = parseObj(load(s.file));
  if (part.scale) {
    const lo = [0, 1, 2].map(k => m.V.reduce((a, v) => Math.min(a, v[k]), Infinity)), hi = [0, 1, 2].map(k => m.V.reduce((a, v) => Math.max(a, v[k]), -Infinity));
    const f = part.scale / Math.max(...hi.map((v, k) => v - lo[k]));
    m.V = m.V.map(v => v.map((x, k) => (x - (lo[k] + hi[k]) / 2) * f));
  }
  return components(m).map(c => {
    checkClosed(c);
    const vol = meshVolume(c);
    if (vol < 0) c.F = c.F.map(([a, b, d]) => [a, d, b]);
    const r = place({ ...refine(c, res * 1.6), inside: () => false }, spot);
    return { ...r, inside: insideMesh(r), vol: Math.abs(vol) };
  }).sort((a, b) => b.vol - a.vol);
}

function chooseSeed(mesh, start, parent, buried) {
  const { V } = mesh, ends = (mesh.ends ?? []).map(i => (i < 0 ? V.length + i : i));
  const pick = f => { let b = -1, bv = -Infinity; V.forEach((v, i) => { if (buried?.[i]) return; const x = f(v, i); if (x > bv) { bv = x; b = i; } }); return [b, bv]; };
  let best, val, f;
  if (start) { const d = DIRS[start]; f = v => dot(v, d); [best, val] = pick(f); const lo = V.reduce((a, v) => Math.min(a, f(v)), Infinity); val -= 0.04 * (val - lo); }
  else if (parent) {
    const c = parent.V.reduce((a, v) => addv(a, v, 1 / parent.V.length), [0, 0, 0]), some = parent.V.filter((_, i) => i % Math.ceil(parent.V.length / 500) === 0);
    f = v => { let m = Infinity; for (const q of some) { const x = (q[0] - v[0]) ** 2 + (q[1] - v[1]) ** 2 + (q[2] - v[2]) ** 2; if (x < m) m = x; } return Math.sqrt(m) + 1e-3 * dist(v, c); }; [best, val] = pick(f); val *= 0.9;
  } else return ends[0] ?? pick(v => v[2])[0];
  if (best < 0) return -1;
  const e = ends.filter(i => !buried?.[i] && f(V[i]) >= val).sort((a, b) => f(V[b]) - f(V[a]))[0]; // a true pole gives tidier rounds
  return e ?? best;
}

// ---------------------------------------------------------------- one part

const flat = V => { const a = new Float64Array(V.length * 3); V.forEach((v, i) => a.set(v, 3 * i)); return a; };

/** Ops -> text -> parser -> net -> physics -> compare. Only the text crosses to the simulator. */
export function roundTrip(c, gauge, near, iterations = 600) {
  const piece = parsePattern(roundsText(c, null).join('\n') + (c.closed ? '\nFasten off, close the hole.' : '\nLeave open.')).pieces[0];
  const net = buildNet(piece), sim = relax(net, { ...gauge, iterations }), A = [], Q = [];
  net.rings.forEach((ring, i) => ring.forEach((id, k) => { A.push([sim.pos[3 * id], sim.pos[3 * id + 1], sim.pos[3 * id + 2]]); Q.push(c.rounds[i].pts[k]); }));
  const pose = align(A, Q), P = A.map(pose), e = P.map(near);
  return { net, sim, pose, P, Q, rms: Math.sqrt(e.reduce((s, v) => s + v * v, 0) / e.length), max: e.reduce((a, b) => Math.max(a, b), 0) };
}

/**
 * Compile, crochet it in simulation, and if the shape came out wrong push the target the other way
 * and try again. The best attempt, judged against the original solid, is kept.
 */
export function fitPart(mesh, seed, { gauge, buried, colorAt, rounds = 6, onTry }) {
  const near = meshDistance(mesh), N = normals(flat(mesh.V), mesh.F), { w } = gauge, tries = [];
  const attempt = (m, tidy, square = false) => { const c = compileSurface(m, seed, { ...gauge, buried, tidy, colorAt, square }); const t = { c, tidy, square, ...roundTrip(c, gauge, near) }; tries.push(t); onTry?.(tries.length); return t; };
  // A bent tube can also be worked straight across, with taller stitches on the outside of the bend.
  const bent = mesh.along?.side.some(s => s.hi > 1.04), across = bent ? attempt(mesh, true, true) : null;
  let even, placed;
  try { even = attempt(mesh, true); placed = attempt(mesh, false); } catch (e) { if (across) return { ...across, tries: tries.length, first: across.rms }; throw e; }
  if (across && across.rms < Math.min(even.rms, placed.rms) * 1.15 + 0.15) return { ...across, tries: tries.length, first: across.rms };
  let best = placed.rms < even.rms ? placed : even;
  // Evenly spaced shaping is easier to work, so it wins unless it is clearly worse.
  if (even.rms <= placed.rms * 1.15 + 0.15) best = even;
  if (best === even && even.rms < 0.35 * w) return { ...even, tries: tries.length, first: even.rms };
  let V = mesh.V, stale = 0, last = placed;
  for (let it = 0; it < rounds && stale < 3; it++) {
    const off = last.P.map((p, i) => { let b = 0, bd = Infinity; mesh.V.forEach((v, j) => { const d = (v[0] - last.Q[i][0]) ** 2 + (v[1] - last.Q[i][1]) ** 2 + (v[2] - last.Q[i][2]) ** 2; if (d < bd) { bd = d; b = j; } }); return dot(sub(p, mesh.V[b]), [N[3 * b], N[3 * b + 1], N[3 * b + 2]]); });
    const s2 = 2 * (2 * w) ** 2;
    V = V.map((v, j) => {
      let a = 0, b = 1e-9; const o = mesh.V[j];
      last.Q.forEach((q, i) => { const d = ((q[0] - o[0]) ** 2 + (q[1] - o[1]) ** 2 + (q[2] - o[2]) ** 2) / s2; if (d < 9) { const g = Math.exp(-d); a += g * off[i]; b += g; } });
      return addv(v, [N[3 * j], N[3 * j + 1], N[3 * j + 2]], -0.6 * a / b);
    });
    try { last = attempt({ V, F: mesh.F, O: mesh.V }, false); } catch { break; }  // over-corrected into something unworkable
    if (last.rms < best.rms * 0.98 && !(best === even && last.rms > even.rms * 0.8)) { best = last; stale = 0; } else stale++;
  }
  return { ...best, tries: tries.length, first: placed.rms };
}

/** Try to compile; where the surface forks, cut the smaller branches off as pieces of their own. */
function unfork(mesh, seedOf, gauge, depth = 0) {
  const seed = seedOf(mesh);
  if (seed < 0) return [];
  if (mesh.along) return [{ mesh, seed, kids: [] }];          // a tube never forks
  try { slices(mesh, seed, { ...gauge, buried: mesh.buried }); return [{ mesh, seed, kids: [] }]; } catch (e) {
    if (!(e instanceof ForkError)) throw e;
    if (depth > 8) throw new Error('this shape forks too many times to split up sensibly');
    // the widest branch stays with the start; the next one becomes a limb
    const { body, limb } = severed(mesh, e, seed, gauge);
    for (const m of [body, limb]) checkClosed(m);
    const far = m => { let bi = -1, bd = -1; const rim = m.V.filter((_, i) => m.buried[i]); m.V.forEach((v, i) => { if (m.buried[i]) return; const d = rim.reduce((a, r) => Math.min(a, dist(v, r)), Infinity); if (d > bd) { bd = d; bi = i; } }); return bi; };
    const main = unfork(body, seedOf, gauge, depth + 1), arm = unfork(limb, far, gauge, depth + 1);
    if (arm.length) main[0].kids.push(...arm);
    return main;
  }
}
/**
 * Cut a branch off square to its own length. Working back from its tip, its girth stays steady and
 * then jumps where it runs into the body; the cut goes just before the jump. (Cutting along the
 * curve where the fork was noticed would leave a slanted stump that forks all over again.)
 */
function severed(mesh, fork, seed, { h }) {
  const b = fork.branches[1], topo = topology(mesh);
  let tip = -1;
  for (const v of b.region) if (!mesh.buried?.[v] && !mesh.patch?.[v] && (tip < 0 || fork.D[v] > fork.D[tip])) tip = v;
  if (tip >= 0) {
    const D = distances(mesh, tip, topo), step = 0.25 * h, girths = [];
    for (let t = step; t < D[seed] - 2 * h; t += step) {
      const L = isoline(mesh, topo, D, t).filter(l => l.length > h);
      girths.push({ t, g: L.length === 1 ? L[0].length : null });
    }
    // Round a rounded tip the curve reaches full girth when t is a quarter of it. After that, a
    // girth growing by more than 3.5 mm per mm (a cone of about 34 degrees) is the body, not the limb.
    let best = null;
    for (let i = 0; i + 5 < girths.length; i++) {
      const a = girths[i], z = girths[i + 5];
      if (a.g === null || a.t < 0.28 * a.g) continue;
      best = a.t;
      if (z.g === null || (z.g - a.g) / (z.t - a.t) > 3.5) break;
    }
    if (best !== null) {
      const region = new Set(); D.forEach((d, v) => { if (d < best) region.add(v); });
      if (region.size < 0.6 * mesh.V.length) return cutLimb(mesh, D.map(d => -d), -best, region);
    }
  }
  return cutLimb(mesh, fork.D, fork.t, b.region);
}

// ---------------------------------------------------------------- the whole toy

export function compileToy(source, { load = null, onProgress = null, effort = 6, cache = null } = {}) {
  const toy = typeof source === 'string' ? parseToy(source) : source, pieces = [], byName = new Map(), keys = new Map();
  // `effort` may differ by part; `cache` (a Map) keeps fits between calls, so editing one part is quick
  const effortOf = typeof effort === 'function' ? effort : () => effort;
  const cached = (key, want, make) => {
    const hit = cache?.get(key);
    if (hit && hit.effort >= want) { cache.delete(key); cache.set(key, hit); return hit.fit; }
    const fit = make();
    if (cache) { cache.set(key, { effort: want, fit }); if (cache.size > 150) cache.delete(cache.keys().next().value); }
    return fit;
  };
  for (const part of toy.parts) {
    const fail = e => { if (e instanceof ToyError) throw e; throw new ToyError(e.message.startsWith(part.name) ? e.message : `${part.name}: ${e.message}`, part.line); };
    try {
      const parent = part.on ? byName.get(part.on) : null;
      const { line, name: _, pair, ...def } = part, key = JSON.stringify([def, toy.gauge, part.on && keys.get(part.on), part.shape.k === 'mesh' && load ? load(part.shape.file).length : 0]);
      keys.set(part.name, key);
      const colorAt = colorRule(part), bodies = solids(part, toy.gauge, load, parent?.solid), made = [];
      bodies.forEach((mesh, bi) => {
        const on = bi === 0 ? parent : made[0], inside = on?.solid.inside;
        const label = bi === 0 ? part.name : `${part.name}-${bi + 1}`;
        mesh.buried = inside ? mesh.V.map(v => (inside(v) ? 1 : 0)) : null;
        if (on) {
          const n = mesh.buried.reduce((a, b) => a + b, 0);
          if (!n) throw new Error(`${label} does not touch ${on.name}, so it cannot be sewn to it; move it closer`);
          if (n === mesh.V.length) throw new Error(`${label} is completely inside ${on.name}`);
        }
        const tree = unfork(mesh, m => chooseSeed(m, on && bi ? null : part.start, on?.solid, m.buried), toy.gauge);
        const add = (node, name, up) => {
          onProgress?.(name);
          const flags = node.mesh.buried?.some(b => b) ? node.mesh.buried : null;
          const want = effortOf(part.name), fit = cached(`${key}|${name.slice(part.name.length)}`, want, () => fitPart(node.mesh, node.seed, { gauge: toy.gauge, buried: flags, colorAt, rounds: want }));
          const piece = { name, part, on: up, solid: node.mesh === mesh ? mesh : { ...node.mesh, inside: insideMesh(node.mesh) }, fit, rounds: fit.c.rounds, closed: fit.c.closed, color: part.color, make: 1, copies: [{ mirror: false, pose: fit.pose }] };
          made.push(piece); pieces.push(piece);
          node.kids.forEach((k, i) => add(k, `${name}-${letters(i)}`, piece));
          return piece;
        };
        const p = add(tree[0], label, on);
        if (!byName.has(part.name)) byName.set(part.name, p);
      });
      if (part.pair) for (const p of made.slice()) pairUp(p, toy, pieces, make => cached(`${key}|${p.name.slice(part.name.length)}|mirror|${p.fit.rms}`, 0, make));
    } catch (e) { fail(e); }
  }
  for (const p of pieces) if (p.on) p.sew = sewing(p);
  toy.pieces = pieces;
  toy.eyeSpots = toy.eyes.flatMap(e => {
    const p = byName.get(e.on), near = meshDistance(p.solid);
    if (near(e.at) > 12) throw new ToyError(`these eyes are ${near(e.at).toFixed(0)} mm away from the surface of ${e.on}`, e.line);
    const L = nearestStitch(p, e.at), out = [{ ...e, ...L, piece: p }];
    if (e.pair) { if (Math.abs(e.at[0]) < 1) throw new ToyError('a pair of eyes needs a sideways (x) position', e.line); out.push({ ...e, at: [-e.at[0], e.at[1], e.at[2]], ...nearestStitch(p, [-e.at[0], e.at[1], e.at[2]]), piece: p, second: true }); }
    return out;
  });
  toy.yarn = yarn(toy);
  toy.text = writeToy(toy);
  return toy;
}
const letters = i => String.fromCharCode(97 + i % 26) + (i >= 26 ? Math.floor(i / 26) : '');

function colorRule(part) {
  const total = part.stripes?.reduce((a, s) => a + s[1], 0);
  return (p, round) => {
    let c = part.color;
    if (part.stripes) { let k = (round - 1) % total; for (const [col, n] of part.stripes) { if (k < n) { c = col; break; } k -= n; } }
    for (const q of part.patches) if (((p[0] - q.at[0]) / q.r[0]) ** 2 + ((p[1] - q.at[1]) / q.r[1]) ** 2 + ((p[2] - q.at[2]) / q.r[2]) ** 2 < 1) c = q.color;
    return c;
  };
}

const flip = p => [-p[0], p[1], p[2]];
/** The other half of a pair: the same pattern if turning it round is good enough, else its mirror image. */
function pairUp(p, toy, pieces, cached) {
  const pts = p.rounds.map(r => r.pts.map(flip).reverse()), solid = mirror(p.solid);
  const other = { ...p, name: `${p.name} (other side)`, solid, twin: p, rounds: p.rounds.map((r, i) => ({ ...r, ops: r.ops.slice().reverse(), pts: pts[i] })) };
  const plain = p.rounds.every(r => r.ops.every(o => o.color === r.ops[0].color));
  if (plain && p.fit.tidy) {
    const A = [], Q = [];
    p.fit.net.rings.forEach((ring, i) => ring.forEach((id, k) => { A.push([0, 1, 2].map(j => p.fit.sim.pos[3 * id + j])); Q.push(pts[i][k]); }));
    const pose = align(A, Q), near = meshDistance(solid), rms = Math.sqrt(A.reduce((s, a) => s + near(pose(a)) ** 2, 0) / A.length);
    if (rms < p.fit.rms * 1.25 + 0.3) { p.make = 2; p.copies.push({ mirror: true, pose }); p.mirrorPts = pts; return; }
  }
  other.fit = { ...p.fit, ...cached(() => roundTrip({ rounds: other.rounds, closed: p.closed }, toy.gauge, meshDistance(solid))) };
  other.copies = [{ mirror: true, pose: other.fit.pose }];
  if (other.on?.part === p.part) other.on = pieces.find(q => q.twin === p.on) ?? other.on;
  pieces.push(other);
}

function nearestStitch(p, at) {
  let b = { d: Infinity };
  p.rounds.forEach(r => r.pts.forEach((q, k) => { const d = dist(q, at); if (d < b.d) b = { d, round: r.n, stitch: k + 1, of: r.out }; }));
  return b;
}

/** Where an open edge meets the part it is sewn to, in that part's own rounds and stitches. */
function sewing(p) {
  const spot = edge => {
    const near = edge.map(q => nearestStitch(p.on, q)), rs = near.map(n => n.round), lo = Math.min(...rs), hi = Math.max(...rs);
    // does the edge run all the way round the start or the end of the other piece?
    const angles = near.map(n => (n.stitch - 0.5) / n.of).sort((a, b) => a - b);
    const gap = angles.reduce((g, a, i) => Math.max(g, i ? a - angles[i - 1] : a + 1 - angles.at(-1)), 0);
    if (gap < 0.4) return { lo, hi, pole: (lo + hi) / 2 < p.on.rounds.length / 2 ? 'start' : 'end' };
    const c = edge.reduce((a, q) => addv(a, q, 1 / edge.length), [0, 0, 0]), n = nearestStitch(p.on, c);
    return { lo, hi, round: n.round, stitch: n.stitch, of: n.of };
  };
  const last = p.rounds.at(-1).pts, out = [spot(last)];
  if (p.make === 2) out.push(spot(p.mirrorPts.at(-1)));
  return out;
}

/** Rough yarn use. A single crochet is three pulled-up loops: about 5.5 widths plus 4 heights of yarn. */
function yarn(toy) {
  const per = 5.5 * toy.gauge.w + 4 * toy.gauge.h, out = {};
  for (const p of toy.pieces) {
    for (const r of p.rounds) for (const o of r.ops) out[o.color] = (out[o.color] ?? 0) + p.make * per * (0.3 + 0.7 * (o.h || 1)) * Math.max(o.into > 1 ? 1.3 : 0, o.out);
    if (!p.closed) out[p.color] = (out[p.color] ?? 0) + p.make * 300;
  }
  return Object.entries(out).map(([color, mm]) => ({ color, metres: mm / 1000 * 1.1 }));
}

// ---------------------------------------------------------------- writing

/** Lines of rounds, with identical neighbours merged. */
export function roundsText({ rounds }, color) {
  const out = []; let cur = color, i = 0;
  while (i < rounds.length) {
    const r = rounds[i];
    if (i === 0) {
      const w = writeRound(r.ops, cur); cur = w.color;
      const plain = r.ops.every(o => o.t === 'sc' && o.color === r.ops[0].color);
      const m = /^(change to \w+, )?/.exec(w.text)[0];
      out.push(`R1: ${plain ? `${m}${r.out} sc in magic ring` : `${w.text} in magic ring`} (${r.out})`); i++; continue;
    }
    const w = writeRound(r.ops, cur), after = w.color;
    let j = i + 1;
    if (!/change to/.test(w.text)) while (j < rounds.length) { const n = writeRound(rounds[j].ops, after); if (n.text !== w.text || rounds[j].out !== r.out) break; j++; }
    out.push(`${j - i > 1 ? `R${r.n}-${rounds[j - 1].n}` : `R${r.n}`}: ${w.text} (${r.out})`);
    cur = after; i = j;
  }
  return out;
}
const title = s => s[0].toUpperCase() + s.slice(1);
const range = (a, b) => (a === b ? `R${a}` : `R${a}-${b}`), over = (a, b) => (a === b ? `on R${a}` : `between R${a} and R${b}`);

function writeToy(toy) {
  const L = [`# ${toy.name}`, '', `gauge: ${toy.gauge.w} x ${toy.gauge.h} mm`];
  const used = new Set(toy.yarn.map(y => y.color));
  for (const [c, hex] of Object.entries(toy.colors)) if (used.has(c)) L.push(`color ${c} ${hex}`);
  const tall = toy.pieces.some(p => p.rounds.some(r => r.ops.some(o => o.h > 1)));
  L.push('', `Worked in continuous spiral rounds, US terms. sc = single crochet, inc = 2 sc in one stitch, dec = 2 stitches together${tall ? ', hdc = half double crochet (the taller stitches make the bend)' : ''}.`,
    `Yarn, roughly: ${toy.yarn.map(y => `${Math.ceil(y.metres)} m ${y.color}`).join(', ')}.`);
  for (const p of toy.pieces) {
    L.push('', `== ${title(p.name)} (make ${p.make}) in ${p.color} ==`, '');
    const body = roundsText(p, p.color), eyes = toy.eyeSpots.filter(e => e.piece === p && !e.second);
    L.push(...body);
    for (const e of eyes) {
      const mate = toy.eyeSpots.find(x => x.second && x.piece === p && x.at[0] === -e.at[0] && x.at[1] === e.at[1] && x.at[2] === e.at[2]);
      const where = q => `stitch ${q.stitch} of R${q.round}`;
      L.push(mate ? `Before closing, put ${e.size} mm eyes at ${where(e)} and ${where(mate)}.` : `Before closing, put a ${e.size} mm eye at ${where(e)}.`);
    }
    L.push(p.closed ? 'Stuff firmly. Fasten off and close the hole.' : 'Stuff. Fasten off and leave a long tail for sewing. Leave open.');
  }
  const sewn = toy.pieces.filter(p => p.sew);
  if (sewn.length) {
    L.push('', '== Assembly ==', '');
    for (const p of sewn) {
      const on = title(p.on.name), say = s => (s.pole ? `with its edge along ${range(s.lo, s.hi)}, centred on the ${s.pole === 'start' ? 'magic ring' : 'closed end'}` : `${over(s.lo, s.hi)}, centred on stitch ${s.stitch} of R${s.round}`);
      const S = p.sew;
      L.push(S.length > 1 ? `Sew the first ${title(p.name)} to ${on} ${say(S[0])}; the second ${say(S[1])}.` : `Sew ${title(p.name)} to ${on} ${say(S[0])}.`);
    }
  }
  return L.join('\n') + '\n';
}
