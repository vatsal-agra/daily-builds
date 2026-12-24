#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, extname } from 'node:path';
import { HeddleError, backOf, draftFromCloth, drawdown, gridText, parseGrid, tileDraft, toLiftplan } from '../src/draft.js';
import { decodeWif, readWif, writeWif } from '../src/wif.js';
import { LIBRARY, fromSpec } from '../src/library.js';
import { analyse, holdsTogether } from '../src/structure.js';
import { fitCloth, parseFeet } from '../src/fit.js';
import { PALETTE, checkProof, explainProof, weavePicture } from '../src/colour.js';
import { imageToPicture } from '../src/image.js';
import { plan } from '../src/project.js';
import { countByTrial, heldByFormula, satinTable, twillList } from '../src/census.js';
import { draftSVG, renderCloth } from '../src/render.js';
import { decodePng, encodePng, isPng } from '../src/png.js';

const HELP = `heddle: a weaving laboratory

  heddle list                       the weaves it knows
  heddle show CLOTH                 print the draft
  heddle check CLOTH                repeat, weave, floats, does it hold together, layers
      --swatch                      treat the edges as real edges, not a repeat
  heddle fit CLOTH                  fewest shafts and treadles, with proof
      --feet N                      treadles you can press at once (1 to 4, default 1)
      --shafts N --treadles N       what your loom has: can it weave this?
      --sinking                     treadles pull shafts down
  heddle colour GRID.txt            weave a picture given as rows of letters, or prove it cannot be done
  heddle picture IMAGE.png          weave a picture
      --width N --colours N         threads across (48) and yarn colours (2)
      --limit N                     longest float wanted (5)
      --bind                        tie down longer floats, leaving specks of the wrong colour (picture: always;
                                    --nobind to turn off)
      --nearest                     for "colour": weave the closest picture if the exact one is impossible
  heddle plan CLOTH --width CM --length CM --yarn M_PER_KG
      --firmness firm|medium|soft   --sett N --picks N (per cm)
      --shrink 0.1 --takeup 0.1 --waste 70
  heddle census ENDS PICKS          how many interlacements hold together
  heddle census twills N | satins   every N-shaft twill; which satins exist

CLOTH is a .wif file, a .txt grid (# warp on top, . weft on top), or a weave such as "twill 2/2".
Any command that makes or reads a cloth takes  -o FILE  (.wif .svg .png .txt), repeatable, and
  --tile AxB  repeats across x down     --px N  pixels per thread in a .png     --apart N  slide layers apart
  --back      the other face            --liftplan  write a lift plan instead of tie-up and treadling
`;

const FLAGS = { swatch: 0, sinking: 0, nearest: 0, bind: 0, nobind: 0, back: 0, liftplan: 0, help: 0, feet: 1, shafts: 1, treadles: 1, width: 1, colours: 1, colors: 1,
  limit: 1, length: 1, yarn: 1, firmness: 1, sett: 1, picks: 1, shrink: 1, takeup: 1, waste: 1, tile: 1, px: 1, apart: 1, seed: 1 };
const ALLOWED = {
  list: [], show: [], check: ['swatch'], fit: ['feet', 'shafts', 'treadles', 'sinking'],
  colour: ['limit', 'nearest', 'seed', 'bind'], picture: ['width', 'colours', 'colors', 'limit', 'seed', 'nobind'],
  plan: ['width', 'length', 'yarn', 'firmness', 'sett', 'picks', 'shrink', 'takeup', 'waste'], census: [],
};
const COMMON = ['tile', 'px', 'apart', 'back', 'liftplan'];

function parseArgs(argv) {
  const args = [], opts = {}, out = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-o') {
      if (argv[i + 1] === undefined) throw new HeddleError('-o needs a file name.');
      out.push(argv[++i]);
    } else if (a === '-h') opts.help = true;
    else if (a.startsWith('--')) {
      const [name, inline] = a.slice(2).split(/=(.*)/s);
      if (!(name in FLAGS)) throw new HeddleError(`Unknown option --${name}. "heddle help" lists them all.`);
      if (!FLAGS[name]) opts[name] = true;
      else {
        const v = inline !== undefined ? inline : argv[++i];
        if (v === undefined) throw new HeddleError(`--${name} needs a value.`);
        opts[name] = v;
      }
    } else args.push(a);
  }
  return { args, opts, out };
}
const whole = (opts, k, lo, hi, dflt) => {
  if (opts[k] === undefined) return dflt;
  const n = Number(opts[k]);
  if (!Number.isInteger(n) || n < lo || n > hi) throw new HeddleError(`--${k} should be a whole number from ${lo} to ${hi}.`);
  return n;
};

function readBytes(f) {
  try { return readFileSync(f); } catch (e) {
    throw new HeddleError(e.code === 'ENOENT' ? `There is no file called ${f}.` : `Could not read ${f}: ${e.code}.`);
  }
}
function load(words, opts) {
  const src = words.join(' ');
  if (!src) throw new HeddleError('Name a cloth: a .wif file, a .txt grid, or a weave such as "twill 2/2".');
  let d;
  const ext = extname(src).toLowerCase();
  if (ext === '.wif') {
    d = readWif(decodeWif(readBytes(src)));
    for (const w of d.warnings) console.error(`note: ${w}`);
    if (!d.title) d.title = basename(src, ext);
  } else if (ext === '.txt' || existsSync(src)) d = draftFromCloth(parseGrid(readBytes(src).toString('utf8')), { title: basename(src, ext) });
  else d = fromSpec(src);
  return prepare(d, opts);
}
function prepare(d, opts) {
  if (opts.back) {
    const D = backOf(drawdown(d));
    d = draftFromCloth(D, { title: `${d.title} (back)`, warpColors: d.warpColors.slice().reverse(), weftColors: d.weftColors });
  }
  if (opts.tile) {
    const m = /^(\d+)x(\d+)$/i.exec(opts.tile);
    if (!m || !+m[1] || !+m[2]) throw new HeddleError('--tile should look like 4x3 (across x down).');
    d = tileDraft(d, +m[1], +m[2]);
  }
  return opts.liftplan ? toLiftplan(d) : d;
}
function save(d, out, opts) {
  for (const f of out) {
    const ext = extname(f).toLowerCase(), D = drawdown(d);
    let body;
    if (ext === '.wif') body = writeWif(d);
    else if (ext === '.svg') body = draftSVG(d);
    else if (ext === '.txt') body = gridText(D) + '\n';
    else if (ext === '.png') {
      const px = whole(opts, 'px', 1, 64, 12), apart = opts.apart === undefined ? 0 : Number(opts.apart);
      if (!(apart >= 0 && apart <= 200)) throw new HeddleError('--apart should be from 0 to 200 threads.');
      if (D.length * D[0].length * px * px > 60e6) throw new HeddleError('That picture would be over 60 megapixels. Use a smaller --px.');
      body = encodePng(renderCloth(D, d.warpColors, d.weftColors, { px, apart }));
    }
    try { writeFileSync(f, body); } catch (e) { throw new HeddleError(`Could not write ${f}: ${e.code}.`); }
    console.log(`wrote ${f}`);
  }
}

// ---------------------------------------------------------------- printing

const listing = a => {
  // 1-based numbers, evenly spaced runs shortened
  const s = a.map(x => x + 1);
  if (s.length > 4) { const step = s[1] - s[0]; if (s.every((v, i) => !i || v - s[i - 1] === step)) return step === 1 ? `${s[0]} to ${s[s.length - 1]}` : `${s[0]}, ${s[1]}, ${s[2]} ... ${s[s.length - 1]}`; }
  return s.length > 14 ? `${s.slice(0, 12).join(', ')} and ${s.length - 12} more` : s.join(', ');
};
function printDraft(d) {
  const D = drawdown(d), n = D[0].length;
  const maxW = Math.max(60, (process.stdout.columns || 110) - 24);
  const clipE = Math.min(n, maxW), clipP = Math.min(D.length, 64);
  if (d.title) console.log(d.title + '\n');
  if (d.shafts <= 40) {
    for (let s = d.shafts - 1; s >= 0; s--) {
      const th = d.threading.slice(0, clipE).map(l => (l.includes(s) ? '#' : '.')).join('');
      const tu = d.liftplan ? '' : d.tieup.map(t => (t.includes(s) ? '#' : '.')).join('');
      console.log(`${th}   ${tu}   shaft ${s + 1}`);
    }
    console.log('');
  }
  const side = d.liftplan || d.treadling, sn = d.liftplan ? d.shafts : d.tieup.length;
  for (let p = 0; p < clipP; p++) {
    const r = Array.from(D[p].slice(0, clipE), v => (v ? '#' : '.')).join('');
    console.log(`${r}   ${sn <= 40 ? Array.from({ length: sn }, (_, t) => (side[p].includes(t) ? '#' : '.')).join('') : ''}`);
  }
  if (clipE < n || clipP < D.length) console.log(`(first ${clipE} of ${n} ends and ${clipP} of ${D.length} picks shown)`);
  console.log(`\n${n} ends, ${D.length} picks, ${d.shafts} shafts, ${d.liftplan ? 'lift plan' : `${d.tieup.length} treadles${d.rising ? '' : ', sinking shed'}`}`);
}
const fl = f => (f.len === Infinity ? 'without end' : f.len === 0 ? 'none' : `${f.len}`);

function printCheck(a) {
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  console.log(`Repeat        ${plural(a.repeat.ends, 'end')} x ${plural(a.repeat.picks, 'pick')}, ${plural(a.shafts, 'shaft')}, ${plural(a.lifts, 'different lift')}`);
  if (a.weave) console.log(`Weave         ${a.weave.name}`);
  console.log(`Face          ${Math.round(a.warpFaced * 100)}% warp`);
  console.log(`Floats        warp ${fl(a.floats.warpFace)} on the face, ${fl(a.floats.warpBack)} on the back; weft ${fl(a.floats.weftFace)} on the face, ${fl(a.floats.weftBack)} on the back${a.swatch ? ' (edges as woven)' : ''}`);
  if (a.holds) { console.log('Holds         yes, it is one cloth'); return; }
  const woven = a.layers.filter(l => l.woven).length;
  console.log(`Holds         NO: ${woven === 0 ? 'nothing interlaces' : woven > 1 && woven === a.layers.length ? `it is ${woven} separate cloths` : woven === 1 ? 'some threads lie loose' : `${woven} cloths and loose threads`}`);
  a.layers.forEach((l, i) => {
    const what = l.woven ? l.weave.name : 'loose threads';
    console.log(`  layer ${i + 1}${i === 0 ? ' (top)' : i === a.layers.length - 1 ? ' (bottom)' : ''}: ${what}`);
    if (l.ends.length) console.log(`      ends  ${listing(l.ends)}`);
    if (l.picks.length) console.log(`      picks ${listing(l.picks)}`);
  });
  console.log('  Check it: wherever a thread of layer 1 meets any other thread, layer 1 is on top.');
  if (woven > 1) console.log('  (A weft that passes between layers at the selvedge would still join them there.)');
}

// ---------------------------------------------------------------- commands

const COMMANDS = {
  list() {
    for (const l of LIBRARY) console.log(`${l.usage.padEnd(24)} ${l.about}`);
  },
  show(args, opts, out) { const d = load(args, opts); printDraft(d); save(d, out, opts); },
  check(args, opts, out) {
    const d = load(args, opts);
    if (d.title) console.log(d.title);
    printCheck(analyse(drawdown(d), { swatch: !!opts.swatch }));
    save(d, out, opts);
  },
  fit(args, opts, out) {
    const src = load(args, opts), D = drawdown(src);
    const feet = parseFeet(opts.feet || 1);
    const r = fitCloth(D, { feet, rising: !opts.sinking, shafts: whole(opts, 'shafts', 1, 256), treadles: whole(opts, 'treadles', 1, 1024),
      title: src.title, warpColors: src.warpColors, weftColors: src.weftColors });
    console.log(`Shafts        ${r.shafts} (least possible: that many ends move differently)`);
    if (r.draft) {
      const how = r.mostPressed > 1 ? `, pressing up to ${r.mostPressed} at once` : '';
      console.log(`Treadles      ${r.treadles}${how} (${r.proved ? 'least possible' : `best found; at least ${r.lower} are needed`})`);
      r.draft.tieup.forEach((t, i) => console.log(`  treadle ${String(i + 1).padStart(2)} ${opts.sinking ? 'pulls down' : 'lifts'} ${t.map(s => s + 1).join(' ')}`));
      const tr = r.draft.treadling.map(p => (p.length ? p.map(t => t + 1).join('+') : 'none'));
      console.log(`Treadling     ${tr.slice(0, 48).join(', ')}${tr.length > 48 ? ` ... (${tr.length} picks)` : ''}`);
    } else console.log(`Treadles      ${r.reason}`);
    if (r.fits === true) console.log('Your loom     can weave this');
    if (r.fits === false) { console.log(`Your loom     cannot weave this. ${r.why}`); process.exitCode = 3; }
    if (r.fits === null) { console.log(`Your loom     undecided. ${r.why}`); process.exitCode = 4; }
    if (out.length && !r.draft) throw new HeddleError('There is no treadled draft to save.');
    save(opts.liftplan && r.draft ? toLiftplan(r.draft) : r.draft, out, opts);
  },
  colour(args, opts, out) {
    if (args.length !== 1) throw new HeddleError('Give one text file: rows of letters, one letter per colour.');
    const lines = readBytes(args[0]).toString('utf8').split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('//'));
    const palette = [], names = [];
    // optional "A = #rrggbb" lines name the yarns
    const rows = [], given = new Map();
    for (const l of lines) {
      const m = /^(\S)\s*=\s*(#[0-9a-fA-F]{6})$/.exec(l);
      if (m) given.set(m[1], m[2].toLowerCase()); else rows.push([...l.replace(/\s+/g, '')]);
    }
    const P = rows.map(r => r.map(c => { if (!names.includes(c)) names.push(c); return names.indexOf(c); }));
    if (names.length > 60) throw new HeddleError('That grid uses more than 60 different colours.');
    names.forEach((n, i) => { palette[i] = given.get(n) || PALETTE[i % PALETTE.length]; });
    weave(P, palette, c => `"${names[c]}"`, opts, out, basename(args[0], extname(args[0])), !!opts.nearest, !!opts.bind);
  },
  picture(args, opts, out) {
    if (args.length !== 1) throw new HeddleError('Give one PNG file.');
    const b = readBytes(args[0]);
    if (!isPng(b)) throw new HeddleError(`${args[0]} is not a PNG file.`);
    if (opts.colors !== undefined) opts.colours = opts.colors;
    const { P, palette } = imageToPicture(decodePng(b), { ends: whole(opts, 'width', 2, 400, 48), colours: whole(opts, 'colours', 2, 8, 2), seed: whole(opts, 'seed', 1, 1e9, 1) });
    weave(P, palette, c => palette[c], opts, out, basename(args[0], extname(args[0])), true, !opts.nobind);
  },
  plan(args, opts, out) {
    const d = load(args, opts), r = plan(d, opts), f = (x, k = 0) => x.toFixed(k);
    console.log(d.title);
    if (!holdsTogether(drawdown(d))) console.log('WARNING       this cloth does not hold together; see "heddle check"');
    console.log(`Sett          ${f(r.sett, 1)} ends/cm (${f(r.sett * 2.54, 1)} per inch), ${f(r.picksCm, 1)} picks/cm; the closest this weave allows is ${f(r.fullest, 1)}`);
    if (r.tooDense) console.log('              WARNING: closer than the yarn and weave allow; it will not beat in');
    console.log(`Warp          ${r.ends} ends, ${f(r.warpEach / 100, 2)} m long, ${f(r.onLoomWidth, 1)} cm wide in the reed, ${f(r.repeats, 2)} repeats`);
    console.log(`Weft          ${r.picks} picks of ${f(r.weftEach / 100, 2)} m`);
    console.log(`Heddles       ${r.heddles.map((h, i) => `shaft ${i + 1}: ${h}`).join(', ')}`);
    console.log(`Yarn          ${f(r.metres)} m, ${f(r.grams)} g`);
    for (const c of r.colours) console.log(`  ${c.colour}     warp ${f(c.warp).padStart(6)} m   weft ${f(c.weft).padStart(6)} m   ${f(c.grams).padStart(5)} g`);
    save(d, out, opts);
  },
  census(args) {
    const int = (v, lo, hi) => { const n = Number(v); if (!Number.isInteger(n) || n < lo || n > hi) throw new HeddleError(`Expected a whole number from ${lo} to ${hi}, not "${v}".`); return n; };
    if (args[0] === 'satins') {
      for (const s of satinTable()) console.log(`${String(s.shafts).padStart(3)} shafts   ${s.counters.length ? `counters ${s.counters.join(', ')}` : 'no regular satin'}`);
    } else if (args[0] === 'twills') {
      const t = twillList(int(args[1], 2, 16));
      console.log(`${t.length} different twills on ${args[1]} shafts (mirror images and reverse sides counted once)`);
      console.log(t.slice(0, 200).join('   ') + (t.length > 200 ? ' ...' : ''));
    } else {
      if (args.length !== 2) throw new HeddleError('Give two sizes ("census 4 4"), or "census twills 8", or "census satins".');
      const m = int(args[0], 1, 40), n = int(args[1], 1, 40), v = heldByFormula(m, n), all = 2n ** BigInt(m * n);
      console.log(`${m} ends x ${n} picks: ${v.toLocaleString('en')} of ${all.toLocaleString('en')} interlacements hold together (${(Number(v * 1000000n / all) / 10000).toFixed(2)}%)`);
      if (m * n <= 16) console.log(`Built and tested one by one: ${countByTrial(m, n).toLocaleString('en')}`);
    }
  },
};
COMMANDS.color = COMMANDS.colour; ALLOWED.color = ALLOWED.colour;

function weave(P, palette, name, opts, out, title, nearest, bind) {
  const r = weavePicture(P, { limit: whole(opts, 'limit', 1, 100, 5), seed: whole(opts, 'seed', 1, 1e9, 1), nearest, bind, palette, title });
  if (r.proof) {
    console.log('Weavable      NO: no choice of warp colours, weft colours and interlacement shows this picture');
    if (!checkProof(P, r.proof)) throw new Error('the proof did not check');
    const lines = explainProof(r.proof, name);
    for (const l of lines.slice(0, 12)) console.log('  ' + (l.length > 700 ? l.slice(0, 700) + ' ...' : l));
    console.log('  (Proof re-checked step by step.)');
  } else console.log('Weavable      yes, every cell exactly');
  if (!r.cloth) { process.exitCode = 3; if (out.length) console.log('Nothing saved. Add --nearest to weave the closest picture instead.'); return; }
  if (r.wrong) console.log(`${r.proof ? 'Closest found' : 'Shown        '} ${r.cells - r.wrong} of ${r.cells} cells right (${(100 * (1 - r.wrong / r.cells)).toFixed(1)}%)${r.specks ? `, ${r.specks} given up to tie down long floats` : ''}`);
  console.log(`Cloth         ${r.cloth[0].length} ends x ${r.cloth.length} picks, ${r.joined ? 'holds together' : 'DOES NOT hold together'}`);
  const why = r.longest <= r.limit ? '' : r.forced > r.limit ? `; the picture itself forces ${r.forced === Infinity ? 'a thread that never interlaces' : r.forced} with these colours` : r.longest > r.limit ? '; no shorter filling was found' : '';
  console.log(`Longest float ${r.longest === Infinity ? 'whole cloth' : r.longest} (wanted at most ${r.limit}${why})`);
  console.log(`Shafts        ${r.shafts}${r.leastShafts < r.shafts ? ` (${r.leastShafts} would show the picture, ignoring floats)` : ''}`);
  save(prepare(r.draft, opts), out, opts);
}

function main() {
  const { args, opts, out } = parseArgs(process.argv.slice(2));
  for (const f of out) if (!/\.(wif|svg|png|txt)$/i.test(f)) throw new HeddleError(`Do not know how to write "${f}". Use .wif, .svg, .png or .txt.`);
  const cmd = args.shift();
  if (!cmd || cmd === 'help' || opts.help) { console.log(HELP); return; }
  if (!Object.hasOwn(COMMANDS, cmd)) throw new HeddleError(`Unknown command "${cmd}". Try: heddle help`);
  for (const o of Object.keys(opts)) if (!ALLOWED[cmd].includes(o) && !COMMON.includes(o)) throw new HeddleError(`--${o} does not apply to "${cmd}".`);
  COMMANDS[cmd](args, opts, out);
}
process.stdout.on('error', e => { if (e.code === 'EPIPE') process.exit(0); throw e; });
try { main(); } catch (e) {
  if (!(e instanceof HeddleError)) throw e;
  console.error(`heddle: ${e.message}`);
  process.exitCode = 2;
}
