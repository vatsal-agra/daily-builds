import { HeddleError, makeDraft, MAX_THREADS } from './draft.js';

// Weaving Information File 1.1: an INI file. Files in circulation are looser than the specification, so the
// reader accepts what is unambiguous and reports every assumption it made in draft.warnings.

function sections(text) {
  const out = new Map();
  let cur = null;
  text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/).forEach(raw => {
    const line = raw.trim();
    if (!line || line.startsWith(';')) return;
    const head = /^\[(.+)\]$/.exec(line);
    if (head) {
      const name = head[1].trim().toUpperCase();
      if (!out.has(name)) out.set(name, new Map());
      cur = out.get(name);
      return;
    }
    const eq = line.indexOf('=');
    if (eq < 0 || !cur) return;
    cur.set(line.slice(0, eq).trim().toUpperCase(), line.slice(eq + 1).trim());
  });
  return out;
}

/** WIF files are plain bytes; older programs wrote Windows characters, newer ones UTF-8. */
export function decodeWif(bytes) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('windows-1252').decode(bytes); }
}

const uncomment = v => v.replace(/\s*;.*$/, '').trim();

export function readWif(text) {
  const sec = sections(text);
  if (!sec.has('WEAVING') && !sec.has('THREADING')) {
    throw new HeddleError('This is not a WIF file: it has no [WEAVING] or [THREADING] section.');
  }
  const warnings = [];
  const get = (s, k) => (sec.has(s) && sec.get(s).has(k) ? uncomment(sec.get(s).get(k)) : undefined);
  const count = (s, k) => {
    const v = get(s, k);
    if (v === undefined || v === '') return undefined;
    if (!/^\d+$/.test(v)) throw new HeddleError(`[${s}] ${k} should be a whole number, not "${v}".`);
    return +v;
  };
  const flag = (s, k, dflt) => {
    const v = get(s, k);
    return v === undefined ? dflt : /^(true|on|yes|1)$/i.test(v);
  };
  // number -> list of numbers; 0 or blank means "none"
  const lists = s => {
    const m = new Map();
    for (const [k, raw] of sec.get(s) || []) {
      if (!/^\d+$/.test(k)) continue;
      const v = uncomment(raw);
      const nums = v === '' ? [] : v.split(',').map(x => {
        if (!/^\s*\d+\s*$/.test(x)) throw new HeddleError(`[${s}] line ${k} is not a list of numbers: "${v}".`);
        return +x;
      }).filter(n => n > 0);
      if (+k > 0) m.set(+k, [...new Set(nums)]);
    }
    return m;
  };
  const top = m => { let t = 0; for (const [k, v] of m) if (v.length && k > t) t = k; return t; };
  const topVal = m => { let t = 0; for (const v of m.values()) for (const n of v) if (n > t) t = n; return t; };

  const threading = lists('THREADING'), tieup = lists('TIEUP');
  const treadling = lists('TREADLING');
  let liftplan = lists('LIFTPLAN');
  if (top(liftplan) && top(treadling)) {
    if (tieup.size) { warnings.push('The file has both a lift plan and a treadling; the treadling was used.'); liftplan = new Map(); }
    else warnings.push('The file has both a lift plan and a treadling but no tie-up; the lift plan was used.');
  }
  // A pick listed with nothing pressed is still a pick, so listed lines count even when they are empty.
  const useLift = top(liftplan) > 0 || (!top(treadling) && liftplan.size > 0);
  if (!threading.size) throw new HeddleError('The file has no threading, so there is nothing to weave.');
  if (!useLift && !treadling.size) throw new HeddleError('The file has neither a treadling nor a lift plan.');

  let shafts = count('WEAVING', 'SHAFTS') || 0;
  const needShafts = Math.max(topVal(threading), topVal(tieup), useLift ? topVal(liftplan) : 0);
  if (needShafts > shafts) {
    if (shafts) warnings.push(`The header says ${shafts} shafts but shaft ${needShafts} is used; read as ${needShafts}.`);
    shafts = needShafts;
  }
  let treadles = count('WEAVING', 'TREADLES') || 0;
  const needTreadles = Math.max(top(tieup), topVal(treadling));
  if (!useLift && needTreadles > treadles) {
    if (treadles) warnings.push(`The header says ${treadles} treadles but treadle ${needTreadles} is used; read as ${needTreadles}.`);
    treadles = needTreadles;
  }

  const extent = (sect, m, what) => {
    const said = count(sect, 'THREADS');
    const last = m.size ? Math.max(...m.keys()) : 0; // a listed thread exists even if it does nothing
    if (said === undefined) return last;
    const used = last > said ? Math.max(said, top(m)) : last;
    if (used > said) { warnings.push(`[${sect}] says ${said} threads but ${used} are ${what}; read as ${used}.`); return used; }
    if (said > used) {
      warnings.push(`[${sect}] says ${said} threads but only ${used} are ${what}; the rest were left out.`);
    }
    return used;
  };
  const ends = extent('WARP', threading, 'threaded');
  const picks = extent('WEFT', useLift ? liftplan : treadling, 'woven');
  if (ends > MAX_THREADS || picks > MAX_THREADS) {
    throw new HeddleError(`This draft is ${ends} x ${picks} threads; the limit is ${MAX_THREADS} each way.`);
  }
  if (shafts > 256 || treadles > 1024) throw new HeddleError(`${shafts} shafts and ${treadles} treadles is not a real loom.`);

  // colours
  const range = (get('COLOR PALETTE', 'RANGE') || '0,255').split(',').map(Number);
  const [lo, hi] = range.length === 2 && range[1] > range[0] ? range : [0, 255];
  const toHex = triple => '#' + triple.map(c =>
    Math.max(0, Math.min(255, Math.round((c - lo) * 255 / (hi - lo)))).toString(16).padStart(2, '0')).join('');
  const table = new Map();
  for (const [k, raw] of sec.get('COLOR TABLE') || []) {
    const t = uncomment(raw).split(',').map(Number);
    if (/^\d+$/.test(k) && t.length === 3 && t.every(Number.isFinite)) table.set(+k, toHex(t));
  }
  let missing = false;
  const colour = (n, dflt) => {
    if (n === undefined) return dflt;
    if (table.has(n)) return table.get(n);
    missing = true;
    return dflt;
  };
  const threadColours = (base, n, dflt) => {
    // [WARP] Color may be "4" or "4,r,g,b"
    const own = get(base, 'COLOR');
    const parts = own ? own.split(',').map(Number) : [];
    const all = parts.length === 4 && parts.every(Number.isFinite) ? toHex(parts.slice(1))
      : colour(Number.isFinite(parts[0]) ? parts[0] : undefined, dflt);
    const map = sec.get(`${base} COLORS`) || new Map();
    return Array.from({ length: n }, (_, i) => {
      const v = map.get(String(i + 1));
      return v === undefined ? all : colour(parseInt(v, 10), all);
    });
  };
  const warpColors = threadColours('WARP', ends, '#f2ead8');
  const weftColors = threadColours('WEFT', picks, '#27476e');
  if (missing) warnings.push('Some threads use colours missing from the colour table; the default colour was used.');

  const zero = m => i => (m.get(i + 1) || []).map(n => n - 1);
  const seq = (n, f) => Array.from({ length: n }, (_, i) => f(i));
  const notes = [...(sec.get('NOTES') || [])].filter(([k]) => /^\d+$/.test(k)).sort((a, b) => a[0] - b[0]).map(x => x[1]);
  const d = makeDraft({
    title: (sec.get('TEXT') && sec.get('TEXT').get('TITLE')) || '', notes: notes.join('\n'), shafts,
    threading: seq(ends, zero(threading)),
    tieup: seq(treadles, zero(tieup)),
    treadling: useLift ? null : seq(picks, zero(treadling)),
    liftplan: useLift ? seq(picks, zero(liftplan)) : null,
    rising: flag('WEAVING', 'RISING SHED', true),
    warpColors, weftColors,
  });
  if (useLift && !flag('WEAVING', 'RISING SHED', true)) {
    warnings.push('The loom is marked as sinking shed; the lift plan was still read as the shafts that are up.');
  }
  const loose = d.threading.filter(s => !s.length).length;
  if (loose) warnings.push(`${loose} end${loose > 1 ? 's are' : ' is'} not threaded on any shaft and will never lift.`);
  d.warnings = warnings;
  return d;
}

export function writeWif(d, version = '1.0') {
  const out = [];
  const colours = [...new Set([...d.warpColors, ...d.weftColors])];
  const num = new Map(colours.map((c, i) => [c, i + 1]));
  const put = (name, pairs) => { out.push(`[${name}]`, ...pairs.map(([k, v]) => `${k}=${v}`), ''); };
  const clean = s => s.replace(/[\r\n]+/g, ' ').trim();
  const lines = d.notes ? d.notes.split('\n') : [];
  const contents = ['COLOR PALETTE', 'COLOR TABLE', 'TEXT', 'WEAVING', 'WARP', 'WEFT', 'WARP COLORS', 'WEFT COLORS', 'THREADING'];
  if (lines.length) contents.push('NOTES');
  contents.push(...(d.liftplan ? ['LIFTPLAN'] : ['TIEUP', 'TREADLING']));
  put('WIF', [['Version', '1.1'], ['Date', 'April 20, 1997'], ['Developers', 'wif@mhsoft.com'],
    ['Source Program', 'Heddle'], ['Source Version', version]]);
  put('CONTENTS', contents.map(c => [c, 'true']));
  put('TEXT', [['Title', clean(d.title) || 'Untitled']]);
  if (lines.length) put('NOTES', lines.map((l, i) => [i + 1, l]));
  // Lift plans already say which shafts are up, whatever the shed.
  put('WEAVING', [['Rising Shed', d.liftplan ? true : d.rising], ['Shafts', d.shafts], ['Treadles', d.liftplan ? 0 : d.tieup.length]]);
  put('COLOR PALETTE', [['Form', 'RGB'], ['Range', '0,255'], ['Entries', colours.length]]);
  put('COLOR TABLE', colours.map((c, i) => [i + 1, [1, 3, 5].map(k => parseInt(c.slice(k, k + 2), 16)).join(',')]));
  put('WARP', [['Threads', d.threading.length], ['Units', 'centimeters'], ['Color', num.get(d.warpColors[0])]]);
  put('WEFT', [['Threads', d.weftColors.length], ['Units', 'centimeters'], ['Color', num.get(d.weftColors[0])]]);
  put('WARP COLORS', d.warpColors.map((c, i) => [i + 1, num.get(c)]));
  put('WEFT COLORS', d.weftColors.map((c, i) => [i + 1, num.get(c)]));
  const list = a => a.map((l, i) => [i + 1, l.length ? l.map(n => n + 1).join(',') : 0]);
  put('THREADING', list(d.threading));
  if (d.liftplan) put('LIFTPLAN', list(d.liftplan));
  else { put('TIEUP', list(d.tieup)); put('TREADLING', list(d.treadling)); }
  return out.join('\n');
}
