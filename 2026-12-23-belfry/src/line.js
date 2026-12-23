// Blue-line diagrams: each column is one lead, read downwards.
import { SYMBOLS, permute, rounds } from './row.js';
import { ringBlock } from './method.js';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/**
 * SVG of a method's plain course (or given rows).
 *   bells   0-based bells to trace; default: treble and the heaviest working bell
 *   leads   number of columns     digits  print every bell      themed  use CSS variables for colour
 */
export function lineSvg(method, { bells = null, leads = null, digits = true, themed = false, title = true } = {}) {
  const n = method.stage; const L = method.length;
  const working = rounds(n).filter((b) => !method.hunts.includes(b));
  const heavy = working.at(-1);
  const trace = bells ?? [...method.hunts, ...(heavy === undefined ? [] : [heavy])];
  // Principles and differentials may bring this bell home sooner than the whole course.
  let own = 0;
  { let p = heavy ?? 0; const start = p; do { p = method.leadHead.indexOf(p); own += 1; } while (p !== start && own < 64); }
  const cols = Math.max(1, Math.min(leads ?? own, method.leadsInCourse, 24));
  const dx = 13; const dy = 15; const gapX = 34; const left = 58; const top = title ? 58 : 30;
  const colW = (n - 1) * dx + gapX;
  const W = left + cols * colW; const H = top + L * dy + 26;
  const colour = themed
    ? { ink: 'var(--ink)', soft: 'var(--ink-soft)', rule: 'var(--rule)', hunt: 'var(--red)', work: 'var(--blue)', paper: 'none' }
    : { ink: '#1d2433', soft: '#7b8294', rule: '#c9c3b4', hunt: '#b3261e', work: '#1f4e9c', paper: '#fdfbf5' };
  const out = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(`Blue line for ${method.title ?? method.notation}`)}" font-family="ui-monospace,Menlo,Consolas,monospace" font-size="11">`];
  if (!themed) out.push(`<rect width="${W}" height="${H}" fill="${colour.paper}"/>`);
  if (title) out.push(`<text x="14" y="26" font-family="Georgia,serif" font-size="17" fill="${colour.ink}">${esc(method.title ?? method.notation)}</text>`);
  const x = (c, p) => left + c * colW + p * dx; const y = (r) => top + r * dy;
  method.changes.forEach((ch, i) => out.push(`<text x="${left - 14}" y="${y(i) + dy / 2 + 4}" text-anchor="end" font-size="9" fill="${colour.soft}">${ch.text}</text>`));
  let head = rounds(n);
  for (let c = 0; c < cols; c++) {
    const rows = [head, ...ringBlock(head, method.changes)];
    out.push(`<line x1="${x(c, 0) - 6}" x2="${x(c, n - 1) + 6}" y1="${y(L - 0.5)}" y2="${y(L - 0.5)}" stroke="${colour.rule}"/>`);
    if (digits) {
      out.push(`<g fill="${colour.soft}" text-anchor="middle">${rows.map((r, i) => r.map((b, p) => (trace.includes(b) ? '' : `<text x="${x(c, p)}" y="${y(i) + 4}">${SYMBOLS[b]}</text>`)).join('')).join('')}</g>`);
    }
    for (const b of trace) {
      const hunt = method.hunts.includes(b);
      const pts = rows.map((r, i) => `${x(c, r.indexOf(b))},${y(i)}`).join(' ');
      out.push(`<polyline points="${pts}" fill="none" stroke="${hunt ? colour.hunt : colour.work}" stroke-width="${hunt ? 1.4 : 2.6}" stroke-linejoin="round" stroke-linecap="round"/>`);
      if (!hunt) {
        const p = head.indexOf(b);
        out.push(`<circle cx="${x(c, p)}" cy="${y(0)}" r="7.5" fill="${themed ? 'var(--paper)' : colour.paper}" stroke="${colour.work}"/><text x="${x(c, p)}" y="${y(0) + 4}" text-anchor="middle" fill="${colour.work}">${p + 1}</text>`);
      }
    }
    head = permute(head, method.leadHead);
  }
  out.push('</svg>');
  return out.join('');
}
