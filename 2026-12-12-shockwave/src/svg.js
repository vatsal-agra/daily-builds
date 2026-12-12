// Space-time diagram as a standalone SVG (speed colour map, red = stopped, green = free flow).

export function speedColor(f) {
  // f in [0,1]: 0 = stopped (red) → 0.5 (amber) → 1 = free (teal-green)
  f = Math.min(1, Math.max(0, f));
  const stops = [[0, [200, 30, 45]], [0.35, [240, 120, 40]], [0.6, [245, 200, 60]], [1, [40, 170, 130]]];
  for (let i = 1; i < stops.length; i++) {
    if (f <= stops[i][0]) {
      const [f0, c0] = stops[i - 1], [f1, c1] = stops[i];
      const u = (f - f0) / (f1 - f0);
      return `rgb(${c0.map((c, k) => Math.round(c + (c1[k] - c) * u)).join(',')})`;
    }
  }
  return 'rgb(40,170,130)';
}

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function spaceTimeSVG(field, { title = 'Space-time diagram', vmax, marks = [], width = 720, height = 480 } = {}) {
  const pad = { l: 60, r: 20, t: 40, b: 50 };
  const W = width - pad.l - pad.r, H = height - pad.t - pad.b;
  const nt = field.grid.length, nx = field.nx;
  const cw = W / nx, ch = H / Math.max(nt, 1);
  const cells = [];
  for (let k = 0; k < nt; k++) for (let i = 0; i < nx; i++) {
    const v = field.grid[k][i];
    if (v === null) continue;
    cells.push(`<rect x="${(pad.l + i * cw).toFixed(2)}" y="${(pad.t + k * ch).toFixed(2)}" width="${(cw + 0.4).toFixed(2)}" height="${(ch + 0.4).toFixed(2)}" fill="${speedColor(v / vmax)}"/>`);
  }
  const L = field.dx * nx;
  const tMax = field.t[nt - 1] ?? 0;
  const ticks = [];
  for (let j = 0; j <= 4; j++) {
    const x = pad.l + (W * j) / 4;
    ticks.push(`<text x="${x}" y="${pad.t + H + 18}" text-anchor="middle">${Math.round((L * j) / 4)}</text>`);
    const y = pad.t + (H * j) / 4;
    ticks.push(`<text x="${pad.l - 8}" y="${y + 4}" text-anchor="end">${Math.round((tMax * j) / 4)}</text>`);
  }
  const markEls = marks.map(m => {
    const x = pad.l + (m.x / L) * W;
    return `<line x1="${x}" y1="${pad.t}" x2="${x}" y2="${pad.t + H}" stroke="#fff" stroke-dasharray="4 3" stroke-width="1"/><text x="${x + 3}" y="${pad.t - 4}" fill="#9aa">${esc(m.label)}</text>`;
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="system-ui, sans-serif" font-size="11">
<rect width="100%" height="100%" fill="#0f1419"/>
<text x="${pad.l}" y="22" fill="#e6edf3" font-size="14" font-weight="600">${esc(title)}</text>
<g shape-rendering="crispEdges">${cells.join('')}</g>
<g fill="#9aa">${ticks.join('')}</g>
<text x="${pad.l + W / 2}" y="${height - 12}" fill="#9aa" text-anchor="middle">position (m) — traffic flows left → right</text>
<text x="16" y="${pad.t + H / 2}" fill="#9aa" text-anchor="middle" transform="rotate(-90 16 ${pad.t + H / 2})">time (s) ↓</text>
${markEls}
</svg>`;
}
