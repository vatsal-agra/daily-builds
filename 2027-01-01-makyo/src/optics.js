// Exact light paths, in millimetres, in the frame of the workpiece:
//   the carved (or polished) surface faces +z, x and y run across it, y is up.
//   A block lies on z = 0 and light enters there, going up. A mirror is lit from above.
//   The wall is on the +z side. Someone looking at it looks along +z, so their right is -x.
const RAD = Math.PI / 180;
export const SUN = 0.533;                                     // degrees across
export const N = { acrylic: 1.49, glass: 1.52, polycarbonate: 1.585, resin: 1.51, water: 1.333 };

/**
 * s: { kind: 'block' | 'mirror', width, height, base (least thickness), index,
 *      light: 'sun' | 'lamp', lampSize, lampDistance, slant (deg, light from above),
 *      lean (deg, 0 = wall parallel to the piece, 90 = floor), distance, picture: [w, h] optional }
 */
export function scene(s) {
  const mirror = s.kind === 'mirror', th = s.slant * RAD, ph = s.lean * RAD, n = mirror ? 1 : s.index, lamp = s.light === 'lamp';
  const axis = [0, -Math.sin(th), mirror ? -Math.cos(th) : Math.cos(th)];      // where the light is going
  const e2 = [0, Math.cos(th), mirror ? -Math.sin(th) : Math.sin(th)];          // across the light, upwards
  const mid = [0, -Math.sin(th), Math.cos(th)], wall = [0, -Math.sin(ph), Math.cos(ph)], up = [0, Math.cos(ph), Math.sin(ph)];
  const O = [0, mid[1] * s.distance, s.base + mid[2] * s.distance];
  const spread = lamp ? s.lampSize / 2 : Math.tan((s.sunSize ?? SUN) / 2 * RAD);
  const src = lamp ? [-axis[0] * s.lampDistance, -axis[1] * s.lampDistance, (mirror ? s.base : 0) - axis[2] * s.lampDistance] : null;
  const a = [0, 0, 0], o = { X: 0, Y: 0, power: 0, hit: false };

  /** Direction of the light arriving at (x, y, z) just before the working surface, for a point (u, v) of the light's disc. Returns the share that got in. */
  function arrive(x, y, z, u, v) {
    let dx, dy, dz, k = 1;
    if (!lamp) { dx = u * spread; dy = axis[1] + v * spread * e2[1]; dz = axis[2] + v * spread * e2[2]; } else {
      const sx = u * spread, sy = src[1] + v * spread * e2[1], sz = src[2] + v * spread * e2[2];
      dx = x - sx; dy = y - sy;
      if (mirror) dz = z - sz; else {
        // find where on the flat back the ray must enter to reach (x, y, z)
        const r = Math.sqrt(dx * dx + dy * dy), H = -sz; let q = r * H / (H + z / n);
        for (let i = 0; i < 4; i++) { const A = Math.sqrt(q * q + H * H), B = Math.sqrt((r - q) * (r - q) + z * z), F = q / A - n * (r - q) / B, D = H * H / (A * A * A) + n * z * z / (B * B * B); q -= F / D; }
        const t = r > 0 ? q / r : 0; dx *= t; dy *= t; dz = H;
      }
      k = s.lampDistance * s.lampDistance / (dx * dx + dy * dy + dz * dz);
    }
    const l = Math.sqrt(dx * dx + dy * dy + dz * dz); dx /= l; dy /= l; dz /= l; k *= Math.abs(dz);
    if (!mirror) { const c = dz, g = Math.sqrt(1 - (1 - c * c) / (n * n)); k *= 1 - fresnel(c, g, n); dx /= n; dy /= n; dz = g;
      // light that would have to come in through the side does not count: the sides are covered
      if (Math.abs(x - z * dx / dz) > s.width / 2 + 1e-6 || Math.abs(y - z * dy / dz) > s.height / 2 + 1e-6) k = 0;
    }
    a[0] = dx; a[1] = dy; a[2] = dz; return k;
  }
  const fresnel = (ci, ct, r) => { const p = (ci - r * ct) / (ci + r * ct), q = (r * ci - ct) / (r * ci + ct); return (p * p + q * q) / 2; };   // r = n2 / n1

  /** Follows light from (x, y, z), where the surface has slopes p, q, to the wall. Result in the shared object o. */
  function land(x, y, z, p, q, u = 0, v = 0) {
    let k = arrive(x, y, z, u, v); o.hit = false; o.power = 0;
    const l = Math.sqrt(p * p + q * q + 1), nx = -p / l, ny = -q / l, nz = 1 / l, c = a[0] * nx + a[1] * ny + a[2] * nz; let bx, by, bz;
    if (mirror) { if (c >= 0) return o; bx = a[0] - 2 * c * nx; by = a[1] - 2 * c * ny; bz = a[2] - 2 * c * nz; } else {
      const t2 = 1 - n * n * (1 - c * c); if (c <= 0 || t2 <= 0) return o;
      const t = Math.sqrt(t2), m = t - n * c; bx = n * a[0] + m * nx; by = n * a[1] + m * ny; bz = n * a[2] + m * nz; k *= 1 - fresnel(c, t, 1 / n);
    }
    const f = by * wall[1] + bz * wall[2]; if (f <= 1e-6) return o;
    const w = ((O[1] - y) * wall[1] + (O[2] - z) * wall[2]) / f; if (w <= 0) return o;
    o.X = x + w * bx; o.Y = (y + w * by - O[1]) * up[1] + (z + w * bz - O[2]) * up[2]; o.power = k; o.hit = true; return o;
  }
  const slope = [0, 0];
  /** Slopes the surface must have at (x, y, z) to send light to (X, Y) on the wall. */
  function aim(x, y, z, X, Y) {
    arrive(x, y, z, 0, 0);
    let bx = X - x, by = O[1] + Y * up[1] - y, bz = O[2] + Y * up[2] - z; const l = Math.sqrt(bx * bx + by * by + bz * bz); bx /= l; by /= l; bz /= l;
    const sgn = mirror ? -1 : 1, nx = sgn * (n * a[0] - bx), ny = sgn * (n * a[1] - by), nz = sgn * (n * a[2] - bz);
    slope[0] = -nx / nz; slope[1] = -ny / nz; return slope;
  }
  const at = (...v) => { const r = land(...v); return [r.X, r.Y]; };
  const E = 1e-3, W = s.width / 2, H = s.height / 2, b = s.base;
  // how the wall position answers to moving across the piece and to slope
  const bend = [(at(0, 0, b, E, 0)[0] - at(0, 0, b, -E, 0)[0]) / (2 * E), (at(0, 0, b, 0, E)[1] - at(0, 0, b, 0, -E)[1]) / (2 * E)];
  const L = at(-W, 0, b, 0, 0), R = at(W, 0, b, 0, 0), B = at(0, -H, b, 0, 0), T = at(0, H, b, 0, 0), zero = at(0, 0, b, 0, 0);
  const plain = [R[0] - L[0], T[1] - B[1]];                      // size of the patch of light a flat piece would throw
  const blur = [Math.abs(at(0, 0, b, 0, 0, 1, 0)[0] - zero[0]), Math.abs(at(0, 0, b, 0, 0, 0, 1)[1] - zero[1])];      // half-widths of the light's own image
  return { ...s, land, aim, arrive, a, bend, plain, blur, zero, axis, wall, up, O, mid, spread, src, picture: s.picture || plain };
}

export const DEFAULTS = { kind: 'block', width: 100, height: 100, base: 5, index: N.acrylic, light: 'sun', lampSize: 3, lampDistance: 1500, slant: 0, lean: 0, distance: 300 };

/** Turns loose settings into a scene, or explains what is wrong with them. */
export function check(given) {
  const s = { ...DEFAULTS, ...Object.fromEntries(Object.entries(given).filter(([, v]) => v !== undefined)) };
  if (given.slant === undefined) s.slant = s.kind === 'mirror' ? 25 : 0;
  const need = (k, lo, hi, what) => { if (!(typeof s[k] === 'number' && s[k] >= lo && s[k] <= hi)) throw new Error(`${what} should be between ${lo} and ${hi}, not ${s[k]}`); };
  if (!['block', 'mirror'].includes(s.kind)) throw new Error(`a piece is a block or a mirror, not "${s.kind}"`);
  if (!['sun', 'lamp'].includes(s.light)) throw new Error(`light is sun or lamp, not "${s.light}"`);
  need('width', 10, 1000, 'width (mm)'); need('height', 10, 1000, 'height (mm)'); need('base', 0.5, 100, 'least thickness (mm)'); need('index', 1.2, 2.5, 'refractive index');
  need('distance', 20, 20000, 'distance to the wall (mm)'); need('slant', 0, 75, 'slant of the light (degrees)'); need('lean', 0, 90, 'lean of the wall (degrees)');
  if (s.light === 'lamp') { need('lampSize', 0.05, 200, 'lamp size (mm)'); need('lampDistance', 100, 1e6, 'distance to the lamp (mm)'); }
  if (Math.abs(s.slant - s.lean) > 70) throw new Error(`the light would only graze the wall: with the wall leaning ${s.lean}°, use a slant of ${Math.max(0, s.lean - 70)}° to ${Math.min(75, s.lean + 70)}°`);
  // the near edge of the piece must be clear of the wall
  const th = s.slant * RAD, ph = s.lean * RAD, c = Math.cos(th - ph) * s.distance, reach = s.height / 2 * Math.sin(ph); if (c - reach < 10) throw new Error(`the piece would touch the wall: use a distance of at least ${Math.ceil((10 + reach) / Math.cos(th - ph))} mm`);
  const S = scene(s);
  if (S.picture.some((v) => !(v > 0))) throw new Error('the picture size should be positive');
  S.picture.forEach((v, i) => { const r = v / S.plain[i]; if (r < 0.2 || r > 5) throw new Error(`a picture ${v.toFixed(0)} mm ${i ? 'high' : 'wide'} is too ${r > 1 ? 'large' : 'small'}: this set-up can make ${Math.ceil(S.plain[i] * 0.2)} to ${Math.floor(S.plain[i] * 5)} mm`); });
  return S;
}
