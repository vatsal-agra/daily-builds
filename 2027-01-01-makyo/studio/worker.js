// The slow jobs. Runs inside a worker, or in the page where workers are not allowed.
Makyo.zip = (files) => {
  const enc = new TextEncoder(), table = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; }), parts = [], list = []; let at = 0;
  const num = (...v) => { const b = []; for (const [n, s] of v) for (let i = 0; i < s; i++) b.push((n >>> (8 * i)) & 255); return Uint8Array.from(b); }, add = (b) => { parts.push(b); at += b.length; };
  for (const [name, data] of Object.entries(files)) { const n = enc.encode(name), d = typeof data === 'string' ? enc.encode(data) : data; let c = 0xffffffff; for (let i = 0; i < d.length; i++) c = table[(c ^ d[i]) & 255] ^ (c >>> 8); c = (c ^ 0xffffffff) >>> 0; const head = [[20, 2], [0x800, 2], [0, 2], [0, 2], [0x5a21, 2], [c, 4], [d.length, 4], [d.length, 4], [n.length, 2], [0, 2]]; list.push(num([0x02014b50, 4], [20, 2], ...head, [0, 2], [0, 2], [0, 2], [0, 4], [at, 4]), n); add(num([0x04034b50, 4], ...head)); add(n); add(d); }
  const start = at; for (const b of list) add(b); add(num([0x06054b50, 4], [0, 2], [0, 2], [list.length / 2, 2], [list.length / 2, 2], [at - start, 4], [start, 4], [0, 2]));
  const out = new Uint8Array(at); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out;
};
Makyo.jobs = {
  design({ set, blank, pic, cells, dark, invert, size }, tell) {
    const shape = pic.h / pic.w, height = set.width * shape; if (height < 10 || height > 1000) throw new Error('the picture is too long and thin for this width');
    let S = Makyo.check({ ...set, height }); const w = size || Math.min(S.plain[0], S.plain[1] / shape), at = (base) => Makyo.check({ ...set, height, picture: [w, w * shape], ...(base ? { base } : {}) }); S = at();
    const [nx, ny] = Makyo.gridFor(S.width, S.height, cells), job = [nx, ny, Makyo.onGrid(pic, nx, ny, { invert }), { dark, report: (r) => tell({ h: r.h, nx, ny, match: r.match }) }], D = blank ? Makyo.designIn(blank, S, at, ...job) : Makyo.design(S, ...job);
    const keep = ['kind', 'width', 'height', 'base', 'index', 'light', 'lampSize', 'lampDistance', 'slant', 'lean', 'distance', 'picture'];
    Makyo.last = D; return { h: D.h, goal: D.goal, seen: D.seen, nx, ny, set: Object.fromEntries(keep.map((k) => [k, D.S[k]])), match: D.match, relief: D.relief, tight: D.tight, lift: D.lift, blur: D.S.blur };
  },
  files({ name, ball, gap, cut, only }) {
    const D = Makyo.last, S = D.S, title = name; if (only === 'stl') return { stl: Makyo.toStl(D, `Makyo ${title}`) };
    const C = cut ? Makyo.toGcode(D, { ball, gap, title }) : null, img = (p, top) => Makyo.writePng(p.w, p.h, Float32Array.from(p.v, (v) => Makyo.shade(Math.min(1, v / top)))), w = Makyo.wanted(D), top = Float64Array.from(w.v).sort()[Math.floor(w.v.length * 0.998)];
    const set = Object.fromEntries(['kind', 'width', 'height', 'base', 'index', 'light', 'lampSize', 'lampDistance', 'slant', 'lean', 'distance', 'picture'].map((k) => [k, S[k]]));
    return { zip: Makyo.zip({ 'how-to.txt': Makyo.howTo(D, title, C), 'piece.stl': Makyo.toStl(D, `Makyo ${title}`), ...(C ? { 'piece.nc': C.code } : {}), 'height.png': Makyo.toHeightMap(D), 'wanted.png': img(w, top), 'expected.png': img(Makyo.expected(D), top), 'setup.json': JSON.stringify({ ...set, relief: D.relief, match: +D.match.toFixed(4) }, null, 2) }) };
  },
  prove() { const D = Makyo.last, r = Makyo.shoot(Makyo.fromStl(Makyo.toStl(D)), D.S, { photons: 2e6, across: 160 }); return { ...r, match: Makyo.agreement(r, Makyo.wanted(D)) }; },
};
if (typeof document === 'undefined') onmessage = ({ data: { id, job, args } }) => { try { postMessage({ id, done: Makyo.jobs[job](args, (m) => postMessage({ id, part: m })) }); } catch (e) { postMessage({ id, error: e.message }); } };
