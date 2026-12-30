// A dial to walk on: hour marks on an ellipse, a person standing on the date is the pointer.
import { RAD, solar, checkPlace, checkRange, yearOffsets, MONTHS } from './sun.js';
import { sheet, add, circle } from './sheet.js';
import { text } from './font.js';
import { corrections } from './dial.js';

/** size is the half-width of the ellipse in metres. Positions are metres east and north of the centre. */
export function makeGarden(input) {
  const s = { name: '', size: 2.5, year: new Date().getUTCFullYear(), time: 'zone', ...input };
  checkPlace(s); checkRange('size', s.size, 0.2, 50); checkRange('year', s.year, 1950, 2100);
  if (!['zone', 'solar'].includes(s.time)) throw new Error('time must be zone or solar');
  if (Math.abs(s.lat) < 8) throw new Error('this close to the equator the ellipse is too flat to use; design a flat dial instead');
  if (Math.abs(s.lat) > 85) throw new Error('this close to the pole the date marks run together; design a flat dial instead');
  const offsets = yearOffsets(s.year, s.zone), shift = s.time === 'zone' ? s.lon - offsets.standard / 4 : 0;
  const sl = Math.sin(s.lat * RAD), cl = Math.cos(s.lat * RAD), a = s.size;
  const longest = Math.acos(Math.max(-1, Math.min(1, -Math.abs(Math.tan(s.lat * RAD) * Math.tan(23.44 * RAD))))) / RAD;
  const hours = [];
  for (let T = 0; T < 24; T++) {
    const H = ((15 * (T - 12) + shift + 540) % 360) - 180;
    if (Math.abs(H) <= longest) hours.push({ T, H, e: a * Math.sin(H * RAD), n: a * sl * Math.cos(H * RAD) });
  }
  hours.sort((p, q) => p.H - q.H);
  const stand = (dec) => a * Math.tan(dec * RAD) * cl;
  const dates = MONTHS.map((m, i) => ({ label: m, n: stand(solar(Date.UTC(s.year, i, 1, 12)).dec) }));
  const pegs = [[-a, 0], [a, 0]];                                        // two pegs on the east-west line
  for (const h of hours) h.tape = pegs.map(([e, n]) => Math.hypot(h.e - e, h.n - n));
  // plan at a round scale that fits A4 landscape
  const scale = [5, 10, 20, 25, 50, 100, 200, 250, 500].find((k) => 2 * a * 1000 / k <= 230) || 500, k = 1000 / scale, plan = sheet('garden', `${s.name || 'Garden dial'}: plan at 1:${scale}`, 2 * a * k + 40, 2 * a * k * Math.max(Math.abs(sl), 0.35) + 50);
  const ell = Array.from({ length: 121 }, (_, i) => { const t = (i / 60 - 1) * Math.PI; return [a * k * Math.sin(t), a * k * sl * Math.cos(t)]; });
  add(plan, 'ellipse', [ell], { width: 0.2, grey: 0.5 });
  add(plan, 'axis', [[[-a * k - 6, 0], [a * k + 6, 0]], [[0, -a * k * Math.abs(sl) - 4], [0, a * k * Math.abs(sl) + 4]]], { width: 0.15, grey: 0.6 });
  for (const h of hours) {
    const p = [h.e * k, h.n * k], r = Math.hypot(...p) || 1;
    add(plan, 'hour', [circle(p[0], p[1], 1.5)], { width: 0.4, close: true, data: { t: h.T, e: h.e.toFixed(5), n: h.n.toFixed(5) } });
    add(plan, 'text', text(String(h.T), p[0] * (1 + 6.5 / r), p[1] * (1 + 6.5 / r), 4), { width: 0.35 });
  }
  dates.forEach((d, i) => { const w = 5; add(plan, 'date', [[[-w, d.n * k], [w, d.n * k]]], { width: 0.3, data: { label: d.label, n: d.n.toFixed(5) } }); add(plan, 'text', text(d.label, (i < 6 ? 1 : -1) * (w + 5), d.n * k, 1.6), { width: 0.16 }); });
  add(plan, 'text', text('N', 0, plan.h / 2 - 5, 4), { width: 0.4 });
  add(plan, 'text', text(`1 : ${scale}`, plan.w / 2 - 16, -plan.h / 2 + 5, 3), { width: 0.25 });
  return { spec: s, hours, dates, pegs, plan, scale, shift, offsets, stand, longest, sheets: [plan] };
}

export function gardenNotes(g) {
  const s = g.spec, m = (v) => v.toFixed(3).padStart(8), dst = g.offsets.summer - g.offsets.standard;
  const L = [`For ${s.name || 'latitude ' + s.lat}, latitude ${s.lat}, longitude ${s.lon}. The ellipse is ${(2 * s.size).toFixed(2)} m wide.`, '', '# Lay it out',
    '1. Pick open, level ground. Mark the centre and a true east-west line through it. At solar noon a plumb line\'s shadow runs exactly north-south.',
    `2. Put a peg ${s.size.toFixed(2)} m west of the centre and another ${s.size.toFixed(2)} m east.`,
    '3. For each hour hold a tape on each peg and mark where the two lengths meet, on the side given by north or south below.', '4. Paint the date marks on the north-south line, measured from the centre.', '', '# Hour marks, metres', '| hour    east   north   from west peg  from east peg'];
  for (const h of g.hours) L.push('| ' + String(h.T).padStart(4) + m(h.e) + m(h.n) + '   ' + m(h.tape[0]) + '       ' + m(h.tape[1]));
  L.push('', '# Date marks, metres north of the centre (negative is south)');
  for (let i = 0; i < 12; i += 4) L.push('| ' + g.dates.slice(i, i + 4).map((d) => `1 ${d.label} ${m(d.n)}`).join('    '));
  L.push('', '# Use it', 'Stand on today\'s date with your back to the Sun. Your shadow, or its line carried on, points to the hour.',
    `Add these minutes to get clock time${dst ? ' (summer time is included)' : ''}:`, '', '| ' + 'day'.padEnd(6) + ['1', '11', '21'].map((x) => x.padStart(7)).join(''));
  corrections(s, g.shift).forEach((r, i) => L.push('| ' + MONTHS[i].padEnd(6) + r.map((v) => ((v > 0 ? '+' : '') + v).padStart(7)).join('')));
  return { title: s.name ? `Garden dial for ${s.name}` : 'Garden dial', lines: L };
}
