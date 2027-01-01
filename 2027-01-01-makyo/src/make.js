import { writePng } from './png.js';
import { asSeen } from './picture.js';

const RAD = Math.PI / 180;

/** Closed solid as a binary STL: carved face up, flat face on z = 0, centred on x = y = 0. */
export function toStl({ h, nx, ny, S }, title = 'Makyo') {
  const sx = nx + 1, rim = 2 * (nx + ny), count = 2 * nx * ny + 3 * rim, out = new ArrayBuffer(84 + 50 * count), d = new DataView(out); let o = 84;
  for (let i = 0; i < 80; i++) d.setUint8(i, i < title.length ? title.charCodeAt(i) & 127 : 32); d.setUint32(80, count, true);
  const X = (i) => Math.fround((i - nx / 2) * S.width / nx), Y = (j) => Math.fround((j - ny / 2) * S.height / ny), top = (i, j) => [X(i), Y(j), S.base + h[j * sx + i]], foot = (i, j) => [X(i), Y(j), 0];
  const tri = (a, b, c) => {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...n) || 1;
    for (const p of [[n[0] / l, n[1] / l, n[2] / l], a, b, c]) for (const q of p) { d.setFloat32(o, q, true); o += 4; } o += 2;
  };
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const a = top(i, j), b = top(i + 1, j), c = top(i + 1, j + 1), e = top(i, j + 1);
    if ((i + j) & 1) { tri(a, b, e); tri(c, e, b); } else { tri(a, b, c); tri(a, c, e); }
  }
  const ring = []; for (let i = 0; i < nx; i++) ring.push([i, 0]); for (let j = 0; j < ny; j++) ring.push([nx, j]); for (let i = nx; i > 0; i--) ring.push([i, ny]); for (let j = ny; j > 0; j--) ring.push([0, j]);
  ring.forEach((p, k) => { const q = ring[(k + 1) % ring.length]; tri(foot(...p), foot(...q), top(...q)); tri(foot(...p), top(...q), top(...p)); tri([0, 0, 0], foot(...q), foot(...p)); });
  return new Uint8Array(out);
}

/** 16-bit grey height map, looking down on the carved face: black is the lowest point, white the highest. */
export function toHeightMap({ h, nx, ny, S, relief }, pack) {
  const w = nx + 1, v = new Float32Array(h.length); for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) v[(ny - j) * w + i] = h[j * w + i] / (relief || 1);
  return writePng(w, ny + 1, v, { bits: 16, pack, perMetre: [nx / S.width * 1000, ny / S.height * 1000] });
}

/** Smooth reading of a height field and its slopes between the nodes (Catmull-Rom), straight on beyond the edges. */
export function smooth(nx, ny, dx, dy, h) {
  const sx = nx + 1, at = (i, j) => { const a = i < 0 ? 0 : i > nx ? nx : i, b = j < 0 ? 0 : j > ny ? ny : j; let v = h[b * sx + a]; if (a !== i) v += (i - a) * (a ? h[b * sx + nx] - h[b * sx + nx - 1] : h[b * sx + 1] - h[b * sx]); if (b !== j) v += (j - b) * (b ? h[ny * sx + a] - h[(ny - 1) * sx + a] : h[sx + a] - h[a]); return v; };
  const o = [0, 0, 0], r = [0, 0, 0, 0], q = [0, 0, 0, 0];
  const cub = (a, b, c, d, t) => b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a))), der = (a, b, c, d, t) => 0.5 * (c - a + t * (2 * (2 * a - 5 * b + 4 * c - d) + 3 * t * (3 * (b - c) + d - a)));
  return (x, y) => {
    const u = x / dx + nx / 2, v = y / dy + ny / 2, i = Math.floor(u), j = Math.floor(v), s = u - i, t = v - j, inner = i > 0 && j > 0 && i < nx - 1 && j < ny - 1;
    for (let k = 0; k < 4; k++) { let a, b, c, d; if (inner) { const n = (j + k - 1) * sx + i; a = h[n - 1]; b = h[n]; c = h[n + 1]; d = h[n + 2]; } else { a = at(i - 1, j + k - 1); b = at(i, j + k - 1); c = at(i + 1, j + k - 1); d = at(i + 2, j + k - 1); } r[k] = cub(a, b, c, d, s); q[k] = der(a, b, c, d, s); }
    o[0] = cub(r[0], r[1], r[2], r[3], t); o[1] = cub(q[0], q[1], q[2], q[3], t) / dx; o[2] = der(r[0], r[1], r[2], r[3], t) / dy; return o;
  };
}

/** The widest gap between passes whose ridges scatter light no more than half as far as the light source itself blurs it. */
export const passGap = (S, ball) => Math.max(0.01, Math.min(ball / 10, ball / 2 * Math.min(...S.blur.map((b, i) => b / Math.abs(S.bend[i])))));

/**
 * G-code for a ball-nose cutter. X0 Y0 is the centre of the piece and Z0 the top of the
 * blank, which must be base + relief thick. Z is the tip of the ball.
 */
export function toGcode(D, { ball = 6, gap, feed = 1500, rough = 2500, plunge = 400, spindle = 18000, allowance = 0.3, title = 'Makyo' } = {}) {
  const { h, nx, ny, S, relief, steep } = D, R = ball / 2, dx = S.width / nx, dy = S.height / ny, read = smooth(nx, ny, dx, dy, h);
  for (const [k, v] of Object.entries({ ball, feed, rough, plunge, spindle })) if (!(v > 0)) throw new Error(`${k} should be a positive number`);
  gap = gap || passGap(S, ball); if (gap > ball / 2) throw new Error('the passes are further apart than half the cutter'); if (S.height / gap > 40000) throw new Error('more than 40000 passes: use a larger cutter or a wider gap');
  const stepX = Math.min(0.4, Math.max(0.1, dx)); if ((S.height / gap) * (S.width / stepX) > 5e6) throw new Error(`passes ${gap.toFixed(3)} mm apart would make a file of ${Math.round(S.height / gap * S.width / stepX / 6e4)} MB: use a larger ball or a wider gap`);
  const reach = Math.min(0.95 * R, R * Math.sin(steep * RAD) + Math.max(dx, dy)), over = R * Math.sin(steep * RAD) + 0.5, ri = Math.ceil(reach / dx), rj = Math.ceil(reach / dy);
  /** Height of the ball's tip when it just touches the surface at (x, y), judged over the whole area under the ball. */
  const tip = (x, y) => {
    let best = -Infinity, bx = x, by = y; const ci = Math.round(x / dx + nx / 2), cj = Math.round(y / dy + ny / 2);
    for (let j = Math.max(0, cj - rj); j <= Math.min(ny, cj + rj); j++) for (let i = Math.max(0, ci - ri); i <= Math.min(nx, ci + ri); i++) { const px = (i - nx / 2) * dx - x, py = (j - ny / 2) * dy - y, e = R * R - px * px - py * py; if (e > 0) { const v = h[j * (nx + 1) + i] + Math.sqrt(e); if (v > best) { best = v; bx = x + px; by = y + py; } } }
    for (let k = 0; k < 5; k++) { const c = read(bx, by), px = bx - x, py = by - y, e = R * R - px * px - py * py; if (e <= 0) break; const g = Math.sqrt(e); if (c[0] + g > best) best = c[0] + g; bx = x + c[1] * g; by = y + c[2] * g; }
    return best - R - relief;
  };
  const x0 = -S.width / 2 - over, x1 = -x0, y0 = -S.height / 2 - over, y1 = -y0, out = [], safe = 5, n = (v, d) => String(+v.toFixed(d)); let length = 0, roughLength = 0;
  out.push(`(${title.replace(/[()\n]/g, ' ')})`, `(blank ${n(S.width, 2)} x ${n(S.height, 2)} x ${n(S.base + relief, 3)} mm, X0 Y0 at its centre, Z0 on its top face)`, `(tool: ball nose, diameter ${n(ball, 3)} mm)`, `(passes ${n(gap, 4)} mm apart)`, 'G21 G90 G17 G94', `S${n(spindle, 0)} M3`, `G0 Z${safe}`);
  const raster = (gapY, stepX, z, speed) => {
    const rows = Math.ceil((y1 - y0) / gapY), cols = Math.ceil((x1 - x0) / stepX); let first = true, len = 0;
    for (let r = 0; r <= rows; r++) {
      const y = y0 + (y1 - y0) * r / rows; let pz = null;
      for (let c = 0; c <= cols; c++) {
        const x = (r & 1 ? x1 - (x1 - x0) * c / cols : x0 + (x1 - x0) * c / cols), v = z(x, y);
        if (first) { out.push(`G0 X${n(x, 3)} Y${n(y, 4)}`, `G1 Z${n(v, 4)} F${n(plunge, 0)}`, `G1 F${n(speed, 0)}`); first = false; } else out.push(c ? `X${n(x, 3)} Z${n(v, 4)}` : `Y${n(y, 4)} Z${n(v, 4)}`);
        len += c ? (x1 - x0) / cols : gapY; pz = v;
      }
    }
    out.push(`G0 Z${safe}`); return len;
  };
  const down = Math.min(R, 2); for (let z = -down, k = 1; z > -relief - 1e-9 - down && relief > down; z -= down, k++) { out.push(`(rough cut ${k})`); roughLength += raster(ball * 0.4, 1, (x, y) => Math.max(z, tip(x, y) + allowance), rough); }
  out.push('(finish)'); length = raster(gap, stepX, tip, feed); out.push('M5', 'M30', '');
  return { code: out.join('\n'), gap, ball, minutes: length / feed + roughLength / rough, finish: length / feed, ridge: gap * gap / (8 * R), tooTight: D.tight < R };
}

const time = (m) => (m < 90 ? `${Math.round(m)} minutes` : `${(m / 60).toFixed(1)} hours`), mm = (v) => (v < 10 ? v.toFixed(1) : v.toFixed(0));
/** How to set the piece up, in words. */
export function howTo(D, name, cut) {
  const { S } = D, mirror = S.kind === 'mirror', sun = S.light === 'sun', detail = 2 * Math.max(...S.blur), lines = [];
  lines.push(`${name}: a ${mirror ? 'mirror' : 'clear block'} that throws a picture`, '', `Piece      ${mm(S.width)} x ${mm(S.height)} mm, ${mm(S.base)} mm thick at its thinnest, ${mm(S.base + D.relief)} mm at its thickest`, `Material   ${mirror ? 'anything that takes a mirror polish' : `clear, refractive index ${S.index}`}`, `Light      ${sun ? 'the Sun' : `a lamp ${mm(S.lampSize)} mm across, ${mm(S.lampDistance)} mm away`}${S.slant ? `, coming from above at ${S.slant} degrees to the piece's face-on direction` : ', square on to the piece'}`,
    `Picture    ${mm(S.picture[0])} x ${mm(S.picture[1])} mm on a ${S.lean === 90 ? 'floor or table' : S.lean ? `wall leaning ${S.lean} degrees` : 'wall parallel to the piece'}, ${mm(S.distance)} mm away along the light`, `Finest     details smaller than about ${mm(detail)} mm blur away, because the ${sun ? 'Sun' : 'lamp'} is not a point`, '');
  lines.push(mirror ? 'The worked face is the mirror. Light strikes it and the picture appears on the same side.' : 'The flat face goes towards the light, the carved face towards the wall.', 'The top of the picture is at +Y. In the files you look at the worked face, so the piece looks left-right reversed there. That is right: do not mirror it.', mirror ? 'Polish to a mirror without rounding the surface.' : 'Polish the carved face until it is clear, without rounding the surface. Both faces must be clear.');
  if (cut) lines.push('', `Cutting    ${cut.ball} mm ball nose, passes ${cut.gap.toFixed(3)} mm apart, about ${time(cut.minutes)}`, ...(cut.gap < 0.08 && cut.ball >= 3 ? [`           Passes this close show the picture even before polishing. If you will polish anyway, 0.1 mm is enough: about ${time(cut.finish * cut.gap / 0.1 + cut.minutes - cut.finish)}.`] : []), ...(cut.tooTight ? [`Warning: hollows as tight as ${D.tight.toFixed(1)} mm radius are too tight for this cutter and will be left shallow.`] : []));
  return lines.join('\n') + '\n';
}
export const wanted = (D) => asSeen(D.nx, D.ny, D.goal), expected = (D) => asSeen(D.nx, D.ny, D.seen);
