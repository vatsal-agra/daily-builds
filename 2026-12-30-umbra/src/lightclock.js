// The light clock: a sundial without a pointer. Two printed films face each other across an air gap.
// Film A (towards the Sun) is black with thin clear slits. As the Sun moves, the stripe of light from
// each slit slides across film B, where each moment has its own clear windows. Together they spell the time.
//
// The frame lies parallel to the Earth's axis, so a stripe's sideways place depends on the time alone:
// offset = gap x tan(hour angle). The season only slides light along the slits, which does not matter.
import { RAD, thisYear, TILT, checkPlace, checkRange, yearOffsets, solar, dayName, MONTHS } from './sun.js';
import { sheet, add, rect } from './sheet.js';
import { text, dotLit, dotChars } from './font.js';

export const CLOCK_DEFAULTS = { name: '', time: 'clock', step: 20, gap: 3, span: 3, slit: 0.08, view: 'back', drift: 3, hours12: false, say: {}, year: thisYear() };
const CELLS = 5, CELL = 6, COLS = CELLS * CELL - 1, ROWS = 7;

export function checkClock(input) {
  const s = { ...CLOCK_DEFAULTS, ...input };
  checkPlace(s);
  checkRange('gap', s.gap, 0.5, 20); checkRange('span', s.span, 1, 4.5); checkRange('slit', s.slit, 0.03, 1);
  checkRange('drift', s.drift, 1, 15); checkRange('year', s.year, 1950, 2100);
  if (![60, 30, 20, 15, 10, 5].includes(s.step)) throw new Error('step must be 60, 30, 20, 15, 10 or 5 minutes');
  if (!['clock', 'solar'].includes(s.time)) throw new Error('time must be clock or solar');
  if (!['back', 'floor'].includes(s.view)) throw new Error('view must be back or floor');
  const say = {};
  for (const [k, v] of Object.entries(s.say)) {
    const m = /^(\d{1,2}):(\d\d)$/.exec(k), t = String(v).toUpperCase();
    if (!m || +m[1] > 23 || +m[2] > 59) throw new Error(`"${k}" is not a time like 12:40`);
    if ((+m[1] * 60 + +m[2]) % s.step) throw new Error(`"${k}" does not start a ${s.step}-minute step`);
    if (!t.length || t.length > CELLS) throw new Error(`"${t}" must be 1 to ${CELLS} characters`);
    for (const c of t) if (!dotChars.includes(c)) throw new Error(`cannot write "${c}"`);
    say[+m[1] * 60 + +m[2]] = t;
  }
  s.said = say;
  return s;
}

export function caption(s, minutes) {
  const m = ((minutes % 1440) + 1440) % 1440;
  let t = s.said[m];
  if (!t) { let h = Math.floor(m / 60); if (s.hours12) h = (h + 11) % 12 + 1; t = `${h}:${String(m % 60).padStart(2, '0')}`; return t.padStart(CELLS); }
  const left = Math.floor((CELLS - t.length) / 2);
  return (' '.repeat(left) + t).padEnd(CELLS);
}

/** Groups the days of a year so that within a group clock minus Sun time stays within +/- drift minutes. */
export function seasons(s) {
  if (s.time === 'solar') return [{ add: 0, ranges: ['all year'], days: null }];
  const { days } = yearOffsets(s.year, s.zone), list = days.map((d) => ({ day: d.day, add: d.offset - 4 * s.lon - solar(d.ms).eot }));
  const groups = [];
  for (const d of [...list].sort((a, b) => a.add - b.add)) {
    const g = groups.at(-1);
    if (g && d.add - g.lo <= 2 * s.drift) { g.hi = d.add; g.days.push(d.day); } else groups.push({ lo: d.add, hi: d.add, days: [d.day] });
  }
  return groups.map((g) => {
    const t = g.days.sort((a, b) => a - b), ranges = [];
    for (let i = 0, a = t[0]; i < t.length; i++) if (t[i + 1] !== t[i] + 86400000) { ranges.push(a === t[i] ? dayName(a) : `${dayName(a)} - ${dayName(t[i])}`); a = t[i + 1]; }
    const last = ranges.length - 1;                                        // one range across New Year reads better than two
    if (last > 0 && ranges[0].startsWith('1 Jan') && ranges[last].endsWith('31 Dec')) ranges[0] = `${ranges.pop().split(' - ')[0]} - ${ranges[0].split(' - ').at(-1)}`;
    return { add: (g.lo + g.hi) / 2, ranges, days: t };
  }).sort((a, b) => a.days[0] - b.days[0]);
}

export function makeClock(input) {
  const s = checkClock(input), notes = [];
  const south = s.lat < 0 ? -1 : 1, reach = Math.tan(15 * s.span * RAD) * s.gap;
  const pitch = 2 * reach + s.slit, row = 1.2 * pitch, tall = ROWS * row, slide = s.gap * Math.tan(TILT * RAD);
  const at = (H) => south * s.gap * Math.tan(H * RAD);                    // where the stripe lands on film B, x east (north of the equator)
  // Each window stops short of a boundary by half a slit plus the Sun's half width, so that a stripe on the
  // boundary lights neither neighbour and two different digits are never lit together.
  const shave = (x) => s.slit / 2 + s.gap * 0.2666 * RAD * (1 + (x / s.gap) ** 2);
  const colX = (c) => (c - (COLS - 1) / 2) * pitch;
  const lampGap = 2 * slide + 2, lampH = Math.max(3, row), yTop = tall / 2 + (lampGap + lampH) / 2, rowY = (r) => yTop - r * row; // top edge of row r
  const lampTop = yTop - tall - lampGap, lampBottom = lampTop - lampH;
  const W = COLS * pitch + 24, Hh = tall + lampGap + lampH + 2 * slide + 26, films = [];

  const film = (name, title) => {
    const f = sheet(name, title, W, Hh);
    add(f, 'film', [rect(-W / 2, -Hh / 2, W / 2, Hh / 2)], { fill: 'black' });
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const cx = x * (W / 2 - 5), cy = y * (Hh / 2 - 5); add(f, 'mark', [rect(cx - 3, cy - 0.1, cx + 3, cy + 0.1), rect(cx - 0.1, cy - 3, cx + 0.1, cy + 3)], { fill: 'white' }); }
    return f;
  };
  const A = film('film-a', 'Film A, towards the Sun');
  add(A, 'slit', Array.from({ length: COLS }, (_, c) => rect(colX(c) - s.slit / 2, rowY(ROWS) - slide - 0.5, colX(c) + s.slit / 2, rowY(0) + slide + 0.5)), { fill: 'white' });
  add(A, 'slit', [rect(-s.slit / 2, lampBottom - slide - 0.5, s.slit / 2, lampTop + slide + 0.5)], { fill: 'white' });

  const groups = seasons(s);
  groups.forEach((g, gi) => {
    const id = String.fromCharCode(65 + (gi % 26)) + (gi >= 26 ? Math.floor(gi / 26) : ''), f = film(groups.length > 1 ? `film-b-${id.toLowerCase()}` : 'film-b', `Film B${groups.length > 1 ? ' ' + id : ''}: ${g.ranges.join(', ')}`);
    // steps of the clock seen during the window of solar time
    const steps = [], solarOf = (label) => label - g.add;
    for (let m = Math.floor((720 - 60 * s.span + g.add) / s.step) * s.step; solarOf(m) < 720 + 60 * s.span; m += s.step) {
      const a = Math.max(solarOf(m), 720 - 60 * s.span), b = Math.min(solarOf(m + s.step), 720 + 60 * s.span);
      if (b - a > 0.5) steps.push({ m, text: caption(s, m), x0: at((a - 720) / 4), x1: at((b - 720) / 4), first: a, last: b, whole: b - a > s.step - 0.01 });
    }
    const windows = [];
    for (let c = 0; c < COLS; c++) {
      const seen = s.view === 'back' ? COLS - 1 - c : c, cell = Math.floor(seen / CELL), col = seen % CELL;
      if (col === CELL - 1) continue;
      const open = new Map();                                              // identical runs in neighbouring rows join into one window
      for (let r = 0; r <= ROWS; r++) {
        const runs = [];
        if (r < ROWS) for (let k = 0; k < steps.length; k++) {
          if (!dotLit(steps[k].text[cell], r, col)) continue;
          let e = k; while (e + 1 < steps.length && steps[e + 1].text[cell] === steps[k].text[cell]) e++;
          runs.push([k, e]); k = e;
        }
        const keys = new Set(runs.map(String));
        for (const [key, from] of [...open]) if (!keys.has(key)) {
          const [k, e] = key.split(',').map(Number), [lo, hi] = [steps[k].x0, steps[e].x1].sort((p, q) => p - q), a = lo + shave(lo), b = hi - shave(hi);
          if (b - a > 0.005) windows.push(rect(colX(c) + a, rowY(r), colX(c) + b, rowY(from)));
          open.delete(key);
        }
        for (const key of keys) if (!open.has(key)) open.set(key, r);
      }
    }
    add(f, 'window', windows, { fill: 'white' });
    add(f, 'window', [rect(-reach, lampBottom, reach, lampTop)], { fill: 'white' });
    add(f, 'text', text(`${groups.length > 1 ? id + ':  ' : ''}${s.time === 'solar' ? 'SUN TIME, ALL YEAR' : g.ranges.join(', ')}`.slice(0, 90), 0, -Hh / 2 + 5, 2.4), { width: 0.2 });
    f.items.at(-1).grey = 1;
    films.push({ sheet: f, id, group: g, steps });
  });

  // the narrowest window a whole step gets is the one nearest noon
  const width = (step, gap) => { const x = gap * Math.tan(step / 8 * RAD); return 2 * (x - s.slit / 2 - gap * 0.2666 * RAD); }, narrow = width(s.step, s.gap);
  const change = (s.slit + 2 * s.gap * 0.2666 * RAD) / (s.gap * RAD / 4);   // minutes near noon with a digit partly dark
  if (narrow < 0.3 * s.slit) {
    const gap = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10, 15, 20].find((g) => width(s.step, g) >= s.slit), step = [5, 10, 15, 20, 30, 60].find((t) => width(t, s.gap) >= s.slit);
    throw new Error(`${s.step}-minute steps are too fine for a ${s.gap} mm gap and ${s.slit} mm slits: the digits would never light. Try ${[step && `--step ${step}`, gap && `--gap ${gap}`].filter(Boolean).join(' or ') || 'a thinner slit'}`);
  }
  if (narrow < s.slit) notes.push(`The narrowest windows are ${narrow.toFixed(3)} mm wide, narrower than the slits, so digits reach only ${Math.round(100 * narrow / s.slit)}% of full brightness near noon. A longer step or a wider gap helps.`);
  if (Math.min(narrow, s.slit) < 0.06) notes.push('Some details are finer than 0.06 mm. Ask a print shop for imagesetter film; an office printer will not do.');
  if (W > 277) notes.push(`The films are ${Math.ceil(W)} mm wide, too wide for one A4 page. Print on larger film in one piece: a joint would spoil them.`);
  const stand = makeStand(s, Hh);
  const z = yearOffsets(s.year, s.zone);
  return { spec: s, dst: z.summer > z.standard, pitch, row, reach, slide, W, H: Hh, A, films, stand, notes, change, sheets: [A, ...films.map((f) => f.sheet), ...(stand ? [stand] : [])] };
}

/** Two side cheeks that hold the frame at the angle of the latitude. */
function makeStand(s, len) {
  const a = Math.abs(s.lat);
  if (a < 5 || a > 85) return null;
  const run = len * Math.cos(a * RAD), rise = len * Math.sin(a * RAD), g = sheet('stand', 'Stand: cut two', run + 20, rise + 24), x = -run / 2, y = -rise / 2 + 4;
  add(g, 'cut', [[[x, y], [x + run, y], [x + run, y + rise]]], { width: 0.3, close: true });
  if (rise > 30) add(g, 'text', text(`${a.toFixed(1)}°`, x + run * 0.7, y + rise * 0.2, 4), { width: 0.3 });
  add(g, 'text', text('CUT TWO. FRAME RESTS ON THE LONG EDGE', 0, -g.h / 2 + 5, 2.6), { width: 0.22 });
  return g;
}

export function clockNotes(c) {
  const s = c.spec, lat = Math.abs(s.lat), pole = s.lat < 0 ? 'south' : 'north', eq = s.lat < 0 ? 'north' : 'south';
  const L = [`For ${s.name || 'latitude ' + s.lat}, latitude ${s.lat}, longitude ${s.lon}. Shows ${s.time === 'solar' ? 'true solar time all year' : 'clock time' + (c.dst ? ', summer time included' : '')} in steps of ${s.step} minutes.`, '', '# You need'];
  L.push(`- the films, printed at 100% on clear film at 1200 dpi or better (slits are ${s.slit} mm wide), as black as possible`, `- two panes of thin glass or acrylic at least ${Math.ceil(c.W)} x ${Math.ceil(c.H)} mm`, `- spacer strips exactly ${s.gap} mm thick, and clips`, `- tracing paper${s.view === 'floor' ? ' or white card' : ''}`);
  L.push('', '# Put it together', '1. Tape film A to one pane and film B to the other, printed sides facing each other. Film A is symmetrical, so either way round will do. Film B must read as drawn when you look at its printed side.');
  L.push(`2. Clip the panes together with the spacers along the edges, so ${s.gap} mm of air, not glass, lies between the two printed sides. Glass there would bend the light and spoil the time.`, '3. Line up the four corner crosses, looking straight through.');
  L.push(s.view === 'back' ? '4. Tape tracing paper over the back, behind film B. Read it from the shaded side, facing the Sun.' : '4. Hold white card close behind film B and read the light that falls on it from above.');
  L.push('', '# Point it', `The frame leans at ${lat.toFixed(1)} degrees from level, with its top edge towards ${pole} and film A facing ${eq} and up. The stand sheet has two cheeks at that angle.`, `Fine tuning: at a time you know, slide film B sideways a hair until the digits agree. ${(s.gap * RAD / 4 * 10).toFixed(2)} mm is ten minutes near noon.`);
  L.push('', '# Read it', `The digits are good for ${s.span} hours each side of solar noon. The bar of light under the digits is lit only during that time. When the bar is dark, ignore the digits: light is entering through the wrong slits.`, `A changing digit fades out and the next fades in over about ${Math.round(c.change)} minutes near noon.`);
  if (c.films.length > 1) { L.push('', '# Which film B', `The Sun runs up to 16 minutes fast or slow through the year. Each film stays within ${s.drift} minutes for its dates.`, ''); for (const f of c.films) L.push(`${f.id}: ${f.group.ranges.join(', ')}`); }
  else if (s.time === 'solar') L.push('Solar time differs from clock time by your place in the time zone, the season and summer time.');
  return { title: s.name ? `Light clock for ${s.name}` : 'Light clock', lines: [...L, '', ...c.notes] };
}
export { COLS, ROWS, CELLS, CELL, MONTHS };
