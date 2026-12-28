// Runs the engine away from the page. Sends a quick answer first, then better ones part by part.
import { compileToy, parseToy, roundsText } from '../src/toy.js';
import { parsePattern } from '../src/pattern.js';
import { buildNet, relax, normals, extent } from '../src/fabric.js';
import { meshDistance } from '../src/compile.js';

const cache = new Map(), files = new Map();
let latest = 0;

/** One drawable copy: a little frame for every stitch. */
function drawable(net, points, normalFlip, colors, fallback, errs) {
  const n = net.nodes.length, pos = new Float32Array(3 * n);
  points.forEach((p, i) => pos.set(p, 3 * i));
  const N = normals(pos, net.tris), inst = [], meta = [];
  const P = i => [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]], hex = c => { const h = colors[c] ?? fallback; return [1, 3, 5].map(k => parseInt(h.slice(k, k + 2), 16) / 255); };
  const base = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) base.set(hex(net.nodes[i].color), 3 * i);
  net.rings.forEach((ring, r) => ring.forEach((id, k) => {
    const nd = net.nodes[id]; if (!nd.parents.length) return;
    const top = P(id), m = ring.length, a = P(ring[(k + m - 1) % m]), b = P(ring[(k + 1) % m]);
    const foot = [0, 0, 0]; for (const q of nd.parents) { const v = P(q); for (let j = 0; j < 3; j++) foot[j] += v[j] / nd.parents.length; }
    // one stitch of width along the round, pointing the way the work runs
    let ax = [0, 1, 2].map(j => (b[j] - a[j]) / 2); if (m < 3) ax = [1, 0, 0];
    const nn = [N[3 * id], N[3 * id + 1], N[3 * id + 2]];
    inst.push(...foot, ...top, ...ax, ...nn, ...hex(nd.color), errs ? errs(id) : 0, r);
    meta.push(k + 1);
  }));
  return { pos, normal: Float32Array.from(N), base, tris: Uint32Array.from(net.tris.flat()), ringOf: Float32Array.from(net.nodes, q => q.round), inst: Float32Array.from(inst), stitch: Uint16Array.from(meta), count: meta.length };
}

const lines = (p, color) => roundsText(p, color).map(l => { const m = /^R(\d+)(?:-(\d+))?: (.*) \((\d+)\)$/.exec(l); return { from: +m[1], to: +(m[2] ?? m[1]), text: m[3], count: +m[4] }; });

function toyScene(toy) {
  const body = toy.text.split('\n'), sections = {}; let cur = null;
  for (const l of body) { const m = /^== (.+?)(?: \(make \d+\) in \w+)? ==$/.exec(l); if (m) { cur = sections[m[1].toLowerCase()] = []; } else if (cur && l && !/^R\d/.test(l)) cur.push(l); }
  return {
    kind: 'toy', title: toy.name, text: toy.text, yarn: toy.yarn.map(y => ({ ...y, hex: toy.colors[y.color] })), assembly: sections.assembly ?? [],
    eyes: toy.eyeSpots.map(e => { const p = e.piece, r = p.fit.net.rings[p.fit.net.centre >= 0 ? e.round - 1 : e.round], id = r[e.stitch - 1], N = normals(p.fit.sim.pos, p.fit.net.tris), q = k => [0, 1, 2].map(j => p.fit.sim.pos[3 * k + j]), at = p.copies[0].pose(q(id)), up = p.copies[0].pose(q(id).map((v, j) => v + N[3 * id + j])); return { at, n: up.map((v, j) => v - at[j]), r: e.size / 2, round: e.round, piece: toy.pieces.indexOf(p) }; }),
    pieces: toy.pieces.map(p => {
      const near = meshDistance(p.solid), n = p.fit.net.nodes.length, raw = Array.from({ length: n }, (_, i) => [0, 1, 2].map(j => p.fit.sim.pos[3 * i + j]));
      return {
        name: p.name, make: p.make, color: p.color, hex: toy.colors[p.color], lines: lines(p, p.color), notes: sections[p.name.toLowerCase()] ?? [], rms: p.fit.rms, max: p.fit.max,
        size: Math.max(...extent(p.fit.sim.pos).size), stitches: p.rounds.reduce((a, r) => a + r.out, 0), rounds: p.rounds.length,
        copies: p.copies.map((c, ci) => { const pts = raw.map(c.pose), flipX = ci && p.copies.length > 1; return drawable(p.fit.net, pts, false, toy.colors, '#b98a5e', id => near(flipX ? [-pts[id][0], pts[id][1], pts[id][2]] : pts[id])); }),
        target: { V: Float32Array.from(p.solid.V.flat()), F: Uint32Array.from(p.solid.F.flat()) },
      };
    }),
  };
}

function patternScene(text) {
  const pat = parsePattern(text), g = pat.gauge ?? { w: 5.1, h: 4.6 }, pieces = [], palette = ['#c9674f', '#4f8a8b', '#d9a441', '#7a6aa8', '#7f9c55', '#b86b8d'];
  let x = 0;
  pat.pieces.forEach((p, i) => {
    if (p.rounds.some(r => !r.ops) || !p.rounds.length) return;
    const net = buildNet(p), sim = relax(net, g), e = extent(sim.pos), pts = Array.from({ length: net.nodes.length }, (_, k) => [sim.pos[3 * k] - e.lo[0] + x, sim.pos[3 * k + 1], sim.pos[3 * k + 2] - e.lo[2]]);
    x += e.size[0] + 14;
    pieces.push({ name: p.name, make: p.make, color: p.color, hex: pat.colors[p.color] ?? palette[i % 6], lines: lines({ rounds: p.rounds }, p.color).map(l => ({ ...l, src: p.rounds.find(r => r.n === l.from)?.line })), notes: [], size: Math.max(...e.size), dims: e.size, stitches: p.rounds.reduce((a, r) => a + r.out, 0), rounds: p.rounds.length, copies: [drawable(net, pts, false, pat.colors, pat.colors[p.color] ?? palette[i % 6], null)] });
  });
  return { kind: 'pattern', title: pat.title || 'Pattern', text, problems: pat.problems, ok: pat.ok, gauge: pat.gauge, yarn: [], assembly: [], eyes: [], pieces, waiting: pat.pieces.filter(p => p.rounds.some(r => !r.ops)).map(p => p.name) };
}

const pause = () => new Promise(r => setTimeout(r, 0));
self.onmessage = async ({ data }) => {
  if (data.file) { files.set(data.file.name, data.file.text); return; }
  const id = latest = data.id, t0 = Date.now();
  await pause(); if (id !== latest) return;
  const send = (scene, done, extra = {}) => self.postMessage({ id, scene, done, ms: Date.now() - t0, ...extra });
  try {
    if (data.mode === 'check') { send(patternScene(data.text), true); return; }
    const load = f => { if (!files.has(f)) throw new Error(`open the file "${f}" with the "Open a 3-D model" button first`); return files.get(f); };
    const names = parseToy(data.text).parts.map(p => p.name), sure = new Set();
    const go = () => compileToy(data.text, { load, cache, effort: n => (sure.has(n) ? 6 : 0), onProgress: n => self.postMessage({ id, working: n }) });
    send(toyScene(go()), false);
    for (const n of names) {
      await pause(); if (id !== latest) return;
      sure.add(n); const toy = go();
      await pause(); if (id !== latest) return;
      send(toyScene(toy), n === names.at(-1));
    }
  } catch (e) { self.postMessage({ id, error: e.message, line: e.line ?? null, done: true }); }
};
