#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { check, N } from './src/optics.js';
import { design, designIn, gridFor } from './src/design.js';
import { DRAWINGS, drawing, lettering, onGrid } from './src/picture.js';
import { readPng, shade, writePng } from './src/png.js';
import { expected, howTo, toGcode, toHeightMap, toStl, wanted } from './src/make.js';
import { agreement, fromGcode, fromStl, shoot } from './src/prove.js';

const HELP = `Makyo: clear blocks and mirrors that throw a picture when light hits them

  makyo make PICTURE --out FOLDER     design a piece and write its files
  makyo prove FOLDER                  read the files back and send light through them
  makyo light                         how sharp a picture a light can throw
  makyo pictures                      built-in drawings

PICTURE is a PNG file, a built-in drawing, or words: text:HELLO or "text:HAPPY|BIRTHDAY"

The piece
  --mirror                 a polished mirror instead of a clear block
  --width 100              mm; the height follows the picture
  --base 5                 least thickness, mm
  --blank 12               or the thickness of the sheet you will cut it from, mm
  --material acrylic       ${Object.keys(N).join(', ')}, or an index such as 1.49
  --picture-width 100      size of the picture on the wall, mm; same as the piece if left out
  --invert                 bright and dark swapped
  --dark 0.06              light left in the black parts, 0.01 to 0.5
  --fine 256               cells along the longer side, 64 to 768; chosen for the light if left out
The light
  --lamp 3                 a lamp 3 mm across instead of the Sun (a phone's flash is about 2 to 4)
  --lamp-distance 1500     mm
  --slant 0                degrees between the light and square-on, coming from above
  --distance 300           mm from piece to wall, along the light
  --lean 0                 lean of the wall: 0 upright, 90 a floor or table
The cutter
  --ball 6                 diameter of the ball-nose cutter, mm
  --gap 0.03               between passes, mm; chosen for the light if left out
  --feed 1500              mm a minute
  --no-gcode               skip the G-code, which can be large
Proof
  --photons 2000000        how many to send
`;
const die = (m) => { console.error(`makyo: ${m}`); process.exit(1); };
const FLAGS = ['mirror', 'invert', 'no-gcode', 'help'], VALUES = ['out', 'width', 'base', 'blank', 'material', 'picture-width', 'dark', 'fine', 'lamp', 'lamp-distance', 'slant', 'distance', 'lean', 'ball', 'gap', 'feed', 'photons'];
function parse(argv) {
  const o = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]; if (!a.startsWith('--')) { o._.push(a); continue; } const [k, given] = a.slice(2).split(/=(.*)/s);
    if (FLAGS.includes(k)) o[k] = true; else if (VALUES.includes(k)) { const v = given ?? argv[++i]; if (v === undefined || v.startsWith('--')) die(`--${k} needs a value`); o[k] = v; } else die(`there is no option --${k}. Try: makyo help`);
  }
  return o;
}
const num = (o, k, lo, hi) => { if (o[k] === undefined) return undefined; const v = Number(o[k]); if (!Number.isFinite(v) || o[k] === '' || v < lo || v > hi) die(`--${k} should be a number from ${lo} to ${hi}, not "${o[k]}"`); return v; };
function settings(o) {
  const index = o.material === undefined ? undefined : N[o.material] ?? Number(o.material); if (Number.isNaN(index)) die(`no material called "${o.material}". There is ${Object.keys(N).join(', ')}, or give an index such as 1.49`);
  return { kind: o.mirror ? 'mirror' : 'block', width: num(o, 'width', 10, 1000) ?? 100, base: num(o, 'base', 0.5, 100), index, light: o.lamp === undefined ? 'sun' : 'lamp', lampSize: num(o, 'lamp', 0.05, 200), lampDistance: num(o, 'lamp-distance', 100, 1e6), slant: num(o, 'slant', 0, 75), lean: num(o, 'lean', 0, 90), distance: num(o, 'distance', 20, 20000) };
}
function load(name) {
  if (name.startsWith('text:')) return lettering(name.slice(5)); if (DRAWINGS[name]) return drawing(name);
  if (!fs.existsSync(name)) throw new Error(`there is no file or built-in drawing "${name}". Try: makyo pictures`); if (fs.statSync(name).isDirectory()) throw new Error(`"${name}" is a folder, not a picture`);
  const b = fs.readFileSync(name); if (b[0] === 0xff && b[1] === 0xd8) throw new Error('that is a JPEG. Save it as PNG, or drop it into the studio, makyo.html, which reads both'); return readPng(b, (d) => zlib.inflateSync(d));
}
/** Enough cells that the flat facets of the STL stay below the blur of the light. */
const cells = (S) => Math.max(256, Math.min(512, Math.max(S.width, S.height) / Math.min(...S.blur) * 1.5));
/** Stretches brightness so the picture is as bright as it can be, and saves it as a normal image. */
const save = (file, p, top) => fs.writeFileSync(file, writePng(p.w, p.h, Float32Array.from(p.v, (v) => shade(Math.min(1, v / top))), { pack: (d) => zlib.deflateSync(d) }));
const peak = (v) => Float64Array.from(v).sort()[Math.floor(v.length * 0.998)] || 1, mm = (v) => (v < 10 ? v.toFixed(1) : v.toFixed(0)), pct = (v) => `${(100 * v).toFixed(0)}%`;

function make(o) {
  const name = o._[1]; if (!name) die('make needs a picture. Try: makyo make cat --out out/cat'); if (!o.out) die('say where to put the files, such as --out out/cat');
  const pic = load(name), given = settings(o), shape = pic.h / pic.w, height = given.width * shape; if (height < 10 || height > 1000) die(`the picture is ${pic.w} × ${pic.h}, so the piece would be ${mm(height)} mm high. It should be 10 to 1000 mm: change --width or crop the picture`);
  let S = check({ ...given, height }); const pw = num(o, 'picture-width', 1, 1e5);
  // the picture on the wall keeps its shape
  const w = pw ?? Math.min(S.plain[0], S.plain[1] / shape); const at = (base) => check({ ...given, height, picture: [w, w * shape], ...(base ? { base } : {}) }), blank = num(o, 'blank', 1, 500); if (blank && o.base) die('give --base or --blank, not both'); S = at();
  const [nx, ny] = gridFor(S.width, S.height, num(o, 'fine', 64, 768) ?? cells(S)), job = [nx, ny, onGrid(pic, nx, ny, { invert: !!o.invert }), { dark: num(o, 'dark', 0.01, 0.5) }], D = blank ? designIn(blank, S, at, ...job) : design(S, ...job); S = D.S;
  const title = path.basename(name).replace(/\.png$/i, '').replace(/^text:/, ''), cut = o['no-gcode'] ? null : toGcode(D, { ball: num(o, 'ball', 0.5, 50), gap: num(o, 'gap', 0.005, 10), feed: num(o, 'feed', 10, 30000), title }), dir = o.out, put = (f, d) => fs.writeFileSync(path.join(dir, f), d);
  if (fs.existsSync(dir) && !fs.statSync(dir).isDirectory()) die(`"${dir}" is a file, not a folder`); fs.mkdirSync(dir, { recursive: true }); for (const f of ['piece.nc', 'proof-stl.png', 'proof-cut.png', 'proof-polished.png']) fs.rmSync(path.join(dir, f), { force: true }); const pack = (d) => zlib.deflateSync(d), want = wanted(D), top = peak(want.v), setup = Object.fromEntries(['kind', 'width', 'height', 'base', 'index', 'light', 'lampSize', 'lampDistance', 'slant', 'lean', 'distance', 'picture'].map((k) => [k, S[k]]));
  put('piece.stl', toStl(D, `Makyo ${title}`)); put('height.png', toHeightMap(D, pack)); if (cut) put('piece.nc', cut.code); save(path.join(dir, 'wanted.png'), want, top); save(path.join(dir, 'expected.png'), expected(D), top);
  put('setup.json', `${JSON.stringify({ ...setup, relief: D.relief, match: +D.match.toFixed(4) }, null, 2)}\n`); put('how-to.txt', howTo(D, title, cut));
  console.log(howTo(D, title, cut)); console.log(`Match with the picture: ${pct(D.match)} (simulated). Files are in ${dir}`);
  if (D.match < 0.9) console.log(`The picture will be hard to recognise. ${Math.max(...S.blur) * 2 > S.picture[0] / 40 ? 'The light is too wide for this much detail: shorten --distance, use a small --lamp, or make the piece larger.' : 'Try a simpler picture, a higher --dark or a longer --distance.'}`);
  if (D.lift > 0.02) console.log('The black parts were left lighter than asked: this picture is too stark to reach them.');
  if (S.kind === 'mirror' && S.lean === 0 && 2 * S.distance * Math.tan(S.slant * Math.PI / 180) < S.height) console.log('The wall would stand in the way of the light. Use a larger --slant.');
}
function prove(o) {
  const dir = o._[1]; if (!dir) die('prove needs a folder made by "makyo make"'); const at = (f) => path.join(dir, f), need = (f) => { if (!fs.existsSync(at(f))) throw new Error(`there is no ${f} in ${dir}`); return fs.readFileSync(at(f)); };
  let setup; try { setup = JSON.parse(need('setup.json')); } catch (e) { if (e instanceof SyntaxError) throw new Error('setup.json is damaged'); throw e; } check(setup); for (const k of ['width', 'height', 'base', 'index', 'distance', 'relief', 'match', 'slant', 'lean']) if (!Number.isFinite(setup[k])) throw new Error(`setup.json has no ${k}`); if (!Array.isArray(setup.picture)) throw new Error('setup.json has no picture size'); const want = readPng(need('wanted.png'), (d) => zlib.inflateSync(d)), photons = num(o, 'photons', 1e4, 1e8) ?? 2e6; let good = true;
  const run = (label, piece, n, file) => { const r = shoot(piece, setup, { photons: n }), m = agreement(r, want); save(at(file), r, peak(r.v)); console.log(`${label}\n  ${pct(m)} match with the picture; ${pct(r.passed)} of the light gets through, ${pct(r.inFrame)} of that lands in the frame  (${file})`); return m; };
  const solid = fromStl(need('piece.stl')); console.log(`piece.stl is a sound solid, ${mm(solid.width)} × ${mm(solid.height)} × ${mm(solid.thickest)} mm, ${solid.triangles} triangles`);
  if (Math.abs(solid.width - setup.width) > 0.01 || Math.abs(solid.height - setup.height) > 0.01) throw new Error('piece.stl is not the size given in setup.json');
  const a = run(`From piece.stl, ${(photons / 1e6).toFixed(1)} million photons`, solid, photons, 'proof-stl.png'); if (a < setup.match - 0.04) good = false;
  if (fs.existsSync(at('piece.nc'))) {
    const text = need('piece.nc').toString(), size = { width: setup.width, height: setup.height, thick: setup.base + setup.relief }, cut = fromGcode(text, size); console.log(`piece.nc: ${cut.ball} mm ball nose, ${cut.passes} passes, ${Math.round(cut.minutes)} minutes of cutting`);
    run('Straight off the machine, ridges and all', cut, photons / 4, 'proof-cut.png'); const c = run('The same, polished', fromGcode(text, { ...size, polished: true }), photons / 2, 'proof-polished.png'); if (c < setup.match - 0.06) good = false;
  }
  console.log(good ? `PASS: the files do what the design promised (${pct(setup.match)})` : `FAIL: the design promised ${pct(setup.match)}`); if (!good) process.exitCode = 1;
}
function light(o) {
  const g = settings(o), rows = [100, 200, 300, 500, 800, 1200, 2000], sun = g.light === 'sun'; console.log(`${sun ? 'The Sun' : `A lamp ${g.lampSize} mm across, ${g.lampDistance ?? 1500} mm away`}, with a piece ${g.width} mm wide\n\n  distance   finest detail   details across the piece`);
  for (const d of rows) { let S; try { S = check({ ...g, height: g.width, distance: d }); } catch (e) { console.log(`  ${String(d).padStart(5)} mm   not possible: ${e.message}`); continue; } const f = 2 * Math.max(...S.blur); console.log(`  ${String(d).padStart(5)} mm   ${f.toFixed(1).padStart(8)} mm   ${String(Math.round(S.plain[0] / f)).padStart(8)}`); }
  console.log('\nBelow about 30 details across, only bold shapes survive. A face needs about 60.');
}
const o = parse(process.argv.slice(2)), cmd = o.help ? 'help' : o._[0] ?? 'help';
try { if (cmd === 'make') make(o); else if (cmd === 'prove') prove(o); else if (cmd === 'light') light(o); else if (cmd === 'pictures') console.log(Object.keys(DRAWINGS).join('\n')); else if (cmd === 'help') console.log(HELP); else die(`there is no command "${cmd}". Try: makyo help`); } catch (e) { if (process.env.DEBUG) throw e; die(e.message); }
