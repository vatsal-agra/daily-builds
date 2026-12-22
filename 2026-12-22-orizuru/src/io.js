// FOLD (https://github.com/edemaine/fold) and ORIPA-style .cp files.
import { PatternError, LETTERS, buildTolerant, toSegments } from './pattern.js';

const CP_IN = { 0: 'U', 1: 'B', 2: 'M', 3: 'V', 4: 'F' };
const CP_OUT = { U: 0, B: 1, M: 2, V: 3, F: 4 };

// Returns { segments, title }.
export function parseAny(text, name = '') {
  const t = text.replace(/^\uFEFF/, '');
  if (/\.fold$/i.test(name) || t.trimStart().startsWith('{')) return parseFold(t);
  return parseCp(t);
}

export function parseFold(text) {
  let j;
  try { j = JSON.parse(text); } catch (e) { throw new PatternError(`Not valid JSON: ${e.message}`); }
  if (!j || typeof j !== 'object' || Array.isArray(j)) throw new PatternError('A FOLD file must be a JSON object.');
  let f = j;
  const good = (x) => Array.isArray(x?.vertices_coords) && Array.isArray(x?.edges_vertices);
  const isFolded = (x) => (x.frame_classes || []).includes('foldedForm');
  const frames = [j, ...(Array.isArray(j.file_frames) ? j.file_frames : [])];
  f = frames.find((x) => good(x) && !isFolded(x));
  if (!f) {
    throw new PatternError(frames.some((x) => good(x)) ? 'This FOLD file only contains an already folded form, not a crease pattern.' : 'The FOLD file needs vertices_coords and edges_vertices.');
  }
  const V = f.vertices_coords;
  V.forEach((p, i) => {
    if (!Array.isArray(p) || p.length < 2 || !p.every((c) => Number.isFinite(c))) throw new PatternError(`Vertex ${i} does not have numeric x, y coordinates.`);
    if (p.length > 2 && Math.abs(p[2]) > 1e-9) throw new PatternError(`Vertex ${i} is off the plane (z = ${p[2]}); a crease pattern must be flat.`);
  });
  const A = f.edges_assignment || [];
  if (A.length && A.length !== f.edges_vertices.length) throw new PatternError(`edges_assignment has ${A.length} entries for ${f.edges_vertices.length} edges.`);
  const segments = f.edges_vertices.map((e, i) => {
    if (!Array.isArray(e) || e.length !== 2 || !e.every((v) => Number.isInteger(v) && v >= 0 && v < V.length)) throw new PatternError(`Edge ${i} refers to a vertex that does not exist.`);
    let a = String(A[i] ?? 'U').toUpperCase();
    if (a === 'J') a = 'F'; // FOLD 1.2 "join": flat, drawn only for bookkeeping
    if (a === 'C') throw new PatternError(`Edge ${i} is a cut. Slits are not supported.`);
    if (!LETTERS.includes(a)) throw new PatternError(`Edge ${i} has unknown assignment "${A[i]}".`);
    return { p: V[e[0]].slice(0, 2), q: V[e[1]].slice(0, 2), a };
  });
  return { segments, title: String(j.file_title || f.frame_title || '') };
}

// .cp stores screen coordinates, y pointing down.
export function parseCp(text) {
  const segments = [];
  text.split(/\r?\n/).forEach((line, i) => {
    const s = line.trim();
    if (!s || s.startsWith('#')) return;
    const x = s.split(/[\s,]+/).map(Number);
    if (x.length !== 5 || x.some((n) => !Number.isFinite(n))) throw new PatternError(`Line ${i + 1}: expected "type x1 y1 x2 y2" but found "${s.slice(0, 60)}".`);
    if (!(x[0] in CP_IN)) throw new PatternError(`Line ${i + 1}: unknown line type ${x[0]} (1 edge, 2 mountain, 3 valley, 4 flat, 0 unassigned).`);
    segments.push({ p: [x[1], -x[2]], q: [x[3], -x[4]], a: CP_IN[x[0]] });
  });
  if (!segments.length) throw new PatternError('The file contains no crease lines.');
  return { segments, title: '' };
}

export function writeCp(cp, assign = cp.assign) {
  const n = (x) => String(x === 0 ? 0 : x);
  return cp.E.map(([a, b], i) => [CP_OUT[assign[i]], n(cp.V[a][0]), n(-cp.V[a][1]), n(cp.V[b][0]), n(-cp.V[b][1])].join(' ')).join('\n') + '\n';
}

// With a solved state, the file also carries the folded form and its layer
// orders (faceOrders: [f, g, s], s = +1 when f lies on the side g's normal
// points to).
export function writeFold(cp, { title = '', folded = null, state = null } = {}) {
  const out = {
    file_spec: 1.1, file_creator: 'Orizuru', file_classes: ['singleModel'], ...(title && { file_title: title }),
    frame_classes: ['creasePattern'], frame_attributes: ['2D'],
    vertices_coords: cp.V, edges_vertices: cp.E, edges_assignment: state?.assign ?? cp.assign, faces_vertices: cp.faces,
  };
  if (folded && state) {
    const orders = new Map();
    for (const s of state.stacks) for (let i = 0; i < s.length; i++) for (let j = 0; j < i; j++) {
      const f = s[i], g = s[j];
      orders.set(f + ',' + g, [f, g, folded.flipped[g] ? -1 : 1]);
    }
    out.file_frames = [{
      frame_classes: ['foldedForm'], frame_attributes: ['2D'], frame_parent: 0, frame_inherit: true,
      vertices_coords: folded.P, faceOrders: [...orders.values()],
    }];
  }
  return JSON.stringify(out, null, 1) + '\n';
}

export function load(text, name) {
  const { segments, title } = parseAny(text, name);
  return { cp: buildTolerant(segments), title };
}
export { toSegments };
