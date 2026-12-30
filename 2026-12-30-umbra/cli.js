#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import * as Sun from './src/sun.js';
import { PLACES, findPlace } from './src/places.js';
import { makeDial, dialNotes, describe, bearing } from './src/dial.js';
import { makeClock, clockNotes, caption } from './src/lightclock.js';
import { makeGarden, gardenNotes } from './src/garden.js';
import { findWall } from './src/wall.js';
import { toSVG, toPDF, tiling } from './src/sheet.js';
import { proveDial, proveClock, proveGarden, when } from './src/prove.js';

const HELP = `Umbra: a sundial workshop

  umbra dial    --place London --out out/wall --facing 200 --tilt 90
  umbra light   --place Tokyo --out out/light        digits written by sunlight
  umbra garden  --place Paris --size 2.5 --out out/garden
  umbra prove   out/wall                             read the files back with a simulated Sun
  umbra wall    readings.txt --place Rome --pin 100  which way does a wall face?
  umbra sun     --place Delhi [--date 2027-03-01] [--time 10:30]
  umbra places

Place    --place NAME, or --lat 51.5 --lon -0.13 --zone Europe/London [--name "My garden"]
dial     --facing 180 (compass bearing the surface faces) --tilt 0 (0 flat, 90 wall)
         --width 180 --height 180 (mm) --time solar|zone|clock --step 60|30|15|10|5
         --half both|dec-jun|jun-dec (clock) --gnomon auto|plate|pin --thickness 3
         --tall MM --numerals roman|arabic --title "TEXT"
light    --time clock|solar --step 20 --gap 3 --slit 0.08 --span 3 (hours each side of noon)
         --view back|floor --drift 3 (minutes) --12h --say "12:40=LUNCH,16:00=TEA"
garden   --size 2.5 (half width, metres) --time zone|solar
wall     --pin 100 (mm) [--plumb] ; each line of the file: 2027-05-04 10:15 X Y
         X is mm right of the pin's foot, Y mm above it, both to the tip of the shadow
all      --year 2027 --paper a4|letter|a3 --out FOLDER
`;

const NUMBERS = ['lat', 'lon', 'facing', 'tilt', 'width', 'height', 'step', 'thickness', 'tall', 'year', 'gap', 'slit', 'span', 'drift', 'size', 'pin'], WORDS = ['place', 'zone', 'name', 'time', 'half', 'gnomon', 'numerals', 'title', 'view', 'say', 'paper', 'out', 'date'], FLAGS = ['12h', 'plumb', 'help'];
const PLACE = ['place', 'lat', 'lon', 'zone', 'name'], FILES = ['year', 'paper', 'out'];
const TAKES = {
  dial: [...PLACE, ...FILES, 'facing', 'tilt', 'width', 'height', 'time', 'step', 'half', 'gnomon', 'thickness', 'tall', 'numerals', 'title'], light: [...PLACE, ...FILES, 'time', 'step', 'gap', 'slit', 'span', 'view', 'drift', '12h', 'say'],
  garden: [...PLACE, ...FILES, 'size', 'time'], wall: [...PLACE, 'pin', 'plumb'], sun: [...PLACE, 'date', 'time'], places: [], prove: [], help: [],
};
function parse(argv) {
  const cmd = argv[0], o = {}, rest = [];
  if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') return { cmd: 'help', o, rest };
  if (!TAKES[cmd]) throw new Error(`unknown command "${cmd}" (try: umbra help)`);
  for (let i = 1; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) { rest.push(argv[i]); continue; }
    const [k, inline] = [argv[i].slice(2).split('=')[0], argv[i].includes('=') ? argv[i].slice(argv[i].indexOf('=') + 1) : null];
    if (k === 'help') return { cmd: 'help', o, rest };
    if (!TAKES[cmd].includes(k)) throw new Error(`"umbra ${cmd}" has no option --${k} (try: umbra help)`);
    if (FLAGS.includes(k)) { o[k] = true; continue; }
    const v = inline ?? argv[++i];
    if (v === undefined || (inline === null && v.startsWith('--'))) throw new Error(`--${k} needs a value`);
    if (NUMBERS.includes(k)) { if (v.trim() === '' || !Number.isFinite(+v)) throw new Error(`--${k} needs a number, not "${v}"`); o[k] = +v; } else o[k] = v;
  }
  return { cmd, o, rest };
}
function place(o) {
  const own = o.lat !== undefined || o.lon !== undefined;
  if (!o.place && !own) throw new Error('say where: --place London, or --lat, --lon and --zone');
  if (own && (o.lat === undefined || o.lon === undefined || !(o.zone || o.place))) throw new Error('--lat, --lon and --zone go together');
  const p = o.place ? findPlace(o.place) : { name: '' };
  return Sun.checkPlace({ name: o.name ?? (own ? '' : p.name), lat: o.lat ?? p.lat, lon: o.lon ?? p.lon, zone: o.zone ?? p.zone });
}
const options = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));

function save(o, kind, spec, sheets, notes, extra = {}) {
  const dir = o.out ?? `umbra-${kind}`, paper = o.paper ?? 'a4', film = kind === 'light';
  const tiles = sheets.map((s) => tiling(s, paper));
  const old = path.join(dir, 'umbra.json');
  if (fs.existsSync(dir)) {
    if (!fs.statSync(dir).isDirectory()) throw new Error(`${dir} is a file, not a folder`);
    // a folder we wrote before may hold films that this design no longer has
    if (fs.existsSync(old)) { let was = null; try { was = JSON.parse(fs.readFileSync(old, 'utf8')); } catch { /* not ours */ } for (const f of was?.files ?? []) if (/^[a-z0-9-]+\.(svg|pdf)$/.test(f)) fs.rmSync(path.join(dir, f), { force: true }); } else if (fs.readdirSync(dir).length) throw new Error(`${dir} already holds other files; choose an empty folder`);
  }
  fs.mkdirSync(dir, { recursive: true });
  const files = [];
  for (const s of sheets) { files.push(`${s.name}.svg`); fs.writeFileSync(path.join(dir, `${s.name}.svg`), toSVG(s)); }
  files.push('print.pdf'); fs.writeFileSync(path.join(dir, 'print.pdf'), toPDF(sheets, { paper, notes }));
  fs.writeFileSync(old, JSON.stringify({ kind, spec, files, ...extra }, null, 1) + '\n');
  const pages = tiles.reduce((n, t) => n + t.nx * t.ny, 0);
  console.log(`Wrote ${dir}: print.pdf (instructions and ${pages} full-size ${pages === 1 ? 'page' : 'pages'} on ${paper.toUpperCase()}) and ${sheets.length} SVG ${sheets.length === 1 ? 'file' : 'files'}.`);
  if (film && tiles.some((t, i) => sheets[i].name.startsWith('film') && t.nx * t.ny > 1)) console.log(`Note: the films do not fit on one ${paper.toUpperCase()} page. Do not tile them; have the SVG files printed in one piece.`);
  console.log(`Check it: umbra prove ${dir}`);
}
const mins = (v) => (Math.abs(v) < 1 ? `${Math.round(Math.abs(v) * 60)} s` : `${Math.abs(v).toFixed(1)} min`);

function prove(dir) {
  if (!dir) throw new Error('give the folder to check: umbra prove out/wall');
  const file = path.join(dir, 'umbra.json');
  if (!fs.existsSync(file)) throw new Error(`${dir} has no umbra.json, so it is not a folder made by Umbra`);
  let meta; try { meta = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { throw new Error(`${file} is damaged`); }
  const read = (f) => { const p = path.join(dir, f); if (!fs.existsSync(p)) throw new Error(`${p} is missing`); return fs.readFileSync(p, 'utf8'); }, s = meta.spec;
  let r, limit, ok;
  if (meta.kind === 'dial') { r = proveDial(read('dial.svg'), read('gnomon.svg'), s); limit = 2; ok = r.read > 0 && r.marks.read > 0 && Math.abs(r.marks.worst.err) <= limit; } else if (meta.kind === 'garden') { r = proveGarden(read('garden.svg'), s, meta.scale); limit = 5; ok = r.read > 0 && r.marks.read > 0 && Math.abs(r.marks.worst.err) <= limit; } else if (meta.kind === 'light') {
    r = proveClock(read('film-a.svg'), meta.films.map((f) => ({ svg: read(f.file), days: f.days })), s, (m) => caption(s, m));
    const c = r.count, n = r.tried || 1, pc = (v) => `${(100 * v / n).toFixed(1)}%`, late = r.list.filter((x) => x.err > 0 && x.err < 999), early = r.list.filter((x) => x.err < 0), lies = r.list.filter((x) => x.err === 999);
    console.log(`Shone the Sun through ${meta.films.length} pair${meta.films.length > 1 ? 's' : ''} of films at ${r.tried} moments when the light bar was lit.`);
    console.log(`  ${pc(c.right)} showed the right time\n  ${pc(c.fading)} were changing, with a digit faded out\n  ${pc(c.wrong - lies.length)} showed the step before or after, by at most ${late.length + early.length ? mins(Math.max(...[...late, ...early].map((x) => Math.abs(x.err)))) : '0 s'}\n  ${lies.length} showed anything else`);
    ok = c.right > 0 && !lies.length && [...late, ...early].every((x) => Math.abs(x.err) <= s.drift + 1.5);
    console.log(ok ? 'PASS' : 'FAIL'); if (!ok) process.exitCode = 1; return;
  } else throw new Error(`unknown kind "${meta.kind}" in ${file}`);
  console.log(`Rebuilt the ${meta.kind === 'dial' ? `dial and its ${r.kind === 'pin' ? 'pin' : 'gnomon'}` : 'garden dial'} from the files and read it at ${r.read} moments of ${s.year}.`);
  if (r.marks?.read) console.log(`  on the marks: worst ${mins(r.marks.worst.err)} in ${r.marks.read} readings`);
  if (r.read) console.log(`  ${r.marks ? 'judging by eye between marks: ' : ''}typical error ${mins(r.typical)}, 95% within ${mins(r.p95)}\n  worst ${mins(r.worst.err)} ${r.worst.err > 0 ? 'fast' : 'slow'}, on ${when(r.worst.ms, s.zone)}\n  ${r.tried - r.read} of ${r.tried} sunny moments fell off the scale`);
  console.log(ok ? 'PASS' : 'FAIL'); if (!ok) process.exitCode = 1;
}

function wall(o, file) {
  if (!file) throw new Error('give a file of readings: umbra wall readings.txt --place Rome --pin 100');
  if (o.pin === undefined) throw new Error('--pin is needed: how far the tip of the pin stands out from the surface, in mm');
  const p = place(o), readings = [];
  if (!fs.existsSync(file)) throw new Error(`cannot find ${file}`);
  fs.readFileSync(file, 'utf8').split(/\r?\n/).forEach((l, i) => {
    const t = l.replace(/#.*/, '').trim(); if (!t) return;
    const m = /^(\d{4})-(\d\d?)-(\d\d?)\s+(\d\d?):(\d\d)\s+(-?[\d.]+)[\s,]+(-?[\d.]+)$/.exec(t), d = m && new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    if (!m || d.getUTCMonth() !== +m[2] - 1 || +m[4] > 23 || +m[5] > 59) throw new Error(`line ${i + 1} should look like: 2027-05-04 10:15 120 -85`);
    readings.push({ ms: Sun.fromClock(+m[1], +m[2], +m[3], +m[4] + m[5] / 60, p.zone), x: +m[6], y: +m[7], name: `on line ${i + 1}` });
  });
  const r = findWall({ place: p, pin: o.pin, readings, plumb: !!o.plumb });
  console.log(`From ${readings.length} reading${readings.length > 1 ? 's' : ''}:\n  faces ${r.facing.toFixed(1)}° (${bearing(r.facing)}), give or take ${r.slip[0].toFixed(1)}°\n  tilt  ${r.tilt.toFixed(1)}° (90 is upright)${o.plumb ? ', as you said' : `, give or take ${r.slip[1].toFixed(1)}°`}`);
  console.log(`  readings missed by ${r.miss.map((v) => (Number.isFinite(v) ? v.toFixed(1) : 'far too much')).join(', ')} mm (give or take assumes 1 mm slips)`);
  for (const w of r.warnings) console.log(`  Warning: ${w}`);
  console.log(`Then: umbra dial ${o.place ? `--place "${o.place}"` : `--lat ${p.lat} --lon ${p.lon} --zone ${p.zone}`} --facing ${r.facing.toFixed(1)} --tilt ${r.tilt.toFixed(1)}`);
}

function sun(o) {
  const p = place(o); let ms = Date.now();
  const t = o.time && /^(\d\d?):(\d\d)$/.exec(o.time); if (o.time && (!t || +t[1] > 23 || +t[2] > 59)) throw new Error('--time should look like 10:30');
  const today = new Date(ms + Sun.offsetAt(ms, p.zone) * 60000);
  let y = today.getUTCFullYear(), m = today.getUTCMonth() + 1, d = today.getUTCDate();
  if (o.date) { const x = /^(\d{4})-(\d\d?)-(\d\d?)$/.exec(o.date), c = x && new Date(Date.UTC(+x[1], +x[2] - 1, +x[3])); if (!x || c.getUTCMonth() !== +x[2] - 1) throw new Error('--date should look like 2027-03-01'); [y, m, d] = [+x[1], +x[2], +x[3]]; }
  const e = Sun.dayEvents(y, m, d, p.lat, p.lon, p.zone);
  if (t) ms = Sun.fromClock(y, m, d, +t[1] + t[2] / 60, p.zone); else if (o.date) ms = e.noon ?? Sun.fromClock(y, m, d, 12, p.zone);
  const a = Sun.sunAt(ms, p.lat, p.lon), c = (x) => (x ? Sun.clock(x, p.zone) : '-');
  console.log(`${p.name || `${p.lat}, ${p.lon}`}, ${when(ms, p.zone)}\n  Sun     ${a.alt.toFixed(2)}° ${a.alt < 0 ? 'below the horizon' : 'high'}, bearing ${a.az.toFixed(2)}° (${bearing(a.az)})\n  sundial ${Sun.hm(12 + a.H / 15)} solar time; equation of time ${a.eot > 0 ? '+' : ''}${a.eot.toFixed(1)} min\n  rise ${c(e.rise)}, noon ${c(e.noon)}, set ${c(e.set)}${!e.rise && !e.set ? (e.up ? ' (up all day)' : ' (never rises)') : ''}`);
}

try {
  const { cmd, o, rest } = parse(process.argv.slice(2));
  if (rest.length > (['wall', 'prove'].includes(cmd) ? 1 : 0)) throw new Error(`did not expect "${rest.at(-1)}"`);
  if (cmd === 'help') console.log(HELP);
  else if (cmd === 'places') for (const p of PLACES) console.log(`${p.name.padEnd(15)}${p.lat.toFixed(2).padStart(7)}${p.lon.toFixed(2).padStart(9)}  ${p.zone}`);
  else if (cmd === 'sun') sun(o);
  else if (cmd === 'wall') wall(o, rest[0]);
  else if (cmd === 'prove') prove(rest[0]);
  else if (cmd === 'dial') {
    const d = makeDial({ ...place(o), ...options(o, ['facing', 'tilt', 'width', 'height', 'time', 'step', 'half', 'gnomon', 'thickness', 'tall', 'numerals', 'title', 'year']) });
    console.log(`Dial for ${describe(d.spec)}. ${d.kind === 'pin' ? 'Pin' : 'Gnomon'} ${d.h.toFixed(1)} mm tall; hours ${d.numbered.map((t) => Sun.hm(t).slice(0, -3)).join(' ')}.`);
    for (const n of d.notes) console.log(`Note: ${n}`);
    save(o, 'dial', d.spec, d.sheets, dialNotes(d));
  } else if (cmd === 'light') {
    const say = Object.fromEntries((o.say ?? '').split(',').filter(Boolean).map((x) => { const i = x.indexOf('='); if (i < 0) throw new Error('--say should look like "12:40=LUNCH,16:00=TEA"'); return [x.slice(0, i).trim(), x.slice(i + 1).trim()]; }));
    const c = makeClock({ ...place(o), ...options(o, ['time', 'step', 'gap', 'slit', 'span', 'view', 'drift', 'year']), hours12: !!o['12h'], say });
    console.log(`Light clock: films ${c.W.toFixed(0)} x ${c.H.toFixed(0)} mm, ${c.films.length} film${c.films.length > 1 ? 's' : ''} B, good ${c.spec.span} h each side of solar noon.`);
    for (const n of c.notes) console.log(`Note: ${n}`);
    save(o, 'light', c.spec, c.sheets, clockNotes(c), { films: c.films.map((f) => ({ file: `${f.sheet.name}.svg`, dates: f.group.ranges.join(', '), days: f.group.days })) });
  } else {
    const g = makeGarden({ ...place(o), ...options(o, ['size', 'time', 'year']) });
    console.log(`Garden dial ${(2 * g.spec.size).toFixed(1)} m wide with ${g.hours.length} hour marks.`);
    for (const n of g.notes) console.log(`Note: ${n}`);
    save(o, 'garden', g.spec, g.sheets, gardenNotes(g), { scale: g.scale });
  }
} catch (e) {
  if (e instanceof TypeError || e instanceof ReferenceError) throw e;
  console.error(`umbra: ${e.message}`); process.exitCode = 1;
}
