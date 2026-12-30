// The Sun's position as seen from the ground, and civil time.
// Directions are unit vectors [east, north, up]. Angles are degrees, times are UTC milliseconds.

export const RAD = Math.PI / 180;
export const TILT = 23.4365;           // the Sun's greatest declination, degrees
export const DAY = 86400000;
/** The year to design for: from December on, the next one. */
export const thisYear = () => new Date(Date.now() + 31 * DAY).getUTCFullYear();
const sind = (a) => Math.sin(a * RAD), cosd = (a) => Math.cos(a * RAD);
const wrap180 = (a) => a - 360 * Math.round(a / 360);
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Apparent right ascension, declination and equation of time (minutes). Meeus, Astronomical Algorithms, ch. 25. */
export function solar(ms) {
  const jd = ms / DAY + 2440587.5, t = (jd + 69 / 86400 - 2451545) / 36525; // 69 s: terrestrial minus universal time
  const L = 280.46646 + 36000.76983 * t + 0.0003032 * t * t, M = 357.52911 + 35999.05029 * t - 0.0001537 * t * t;
  const C = (1.914602 - 0.004817 * t - 0.000014 * t * t) * sind(M) + (0.019993 - 0.000101 * t) * sind(2 * M) + 0.000289 * sind(3 * M);
  const node = 125.04 - 1934.136 * t, nut = -0.00478 * sind(node);
  const lam = L + C - 0.00569 + nut, eps = 23.439291 - 0.0130042 * t + 0.00256 * cosd(node);
  const ra = Math.atan2(cosd(eps) * sind(lam), cosd(lam)) / RAD, dec = Math.asin(sind(eps) * sind(lam)) / RAD;
  const d = jd - 2451545, gast = 280.46061837 + 360.98564736629 * d + nut * cosd(eps);
  const gha = wrap180(gast - ra);      // hour angle at Greenwich
  const mean = wrap180((((jd + 0.5) % 1) * 360) - 180);
  return { ra: (ra + 360) % 360, dec, gha, eot: wrap180(gha - mean) * 4 };
}

/** Direction to a Sun at hour angle H (degrees, afternoon positive) and declination dec. */
export function sunDir(lat, H, dec) {
  const cd = cosd(dec), sd = sind(dec), ch = cosd(H), sl = sind(lat), cl = cosd(lat);
  return [-cd * sind(H), sd * cl - cd * ch * sl, sd * sl + cd * ch * cl];
}

/** How much the air lifts the Sun, in degrees, for a true altitude in degrees (Saemundsson). */
export function refraction(alt) {
  if (alt < -1) return 0;
  return 1.02 / Math.tan((alt + 10.3 / (alt + 5.11)) * RAD) / 60;
}

/** Where the Sun appears to be: unit vector, altitude, azimuth (clockwise from north), hour angle, declination. */
export function sunAt(ms, lat, lon, { air = true } = {}) {
  const s = solar(ms), H = wrap180(s.gha + lon);
  const v = sunDir(lat, H, s.dec), trueAlt = Math.asin(Math.max(-1, Math.min(1, v[2]))) / RAD;
  const alt = air ? trueAlt + refraction(trueAlt) : trueAlt, az = (Math.atan2(v[0], v[1]) / RAD + 360) % 360;
  return { dir: [sind(az) * cosd(alt), cosd(az) * cosd(alt), sind(alt)], alt, trueAlt, az, H, dec: s.dec, eot: s.eot };
}

// ---- civil time

const formats = new Map();
function format(zone) {
  if (!formats.has(zone)) {
    try {
      formats.set(zone, new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }));
    } catch { throw new Error(`unknown time zone "${zone}" (use a name like Europe/London)`); }
  }
  return formats.get(zone);
}

/** Minutes that clocks in the zone are ahead of UTC at an instant. */
export function offsetAt(ms, zone) {
  const p = {};
  for (const { type, value } of format(zone).formatToParts(ms)) p[type] = +value;
  return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000) / 60000);
}

/** The instant a wall clock shows a time. A time skipped in spring reads as if the clocks had not moved yet. */
export function fromClock(y, mo, d, hours, zone) {
  const wall = Date.UTC(y, mo - 1, d) + hours * 3600000;
  const before = offsetAt(wall - DAY, zone), after = offsetAt(wall + DAY, zone);
  for (const o of [before, after]) if (offsetAt(wall - o * 60000, zone) === o) return wall - o * 60000;
  return wall - before * 60000;
}

/** Offsets for each day of a year at local noon, with the lowest (standard) and highest (summer). */
export function yearOffsets(year, zone) {
  const days = [];
  for (let ms = Date.UTC(year, 0, 1, 12); new Date(ms).getUTCFullYear() === year; ms += DAY) {
    const at = fromClock(year, new Date(ms).getUTCMonth() + 1, new Date(ms).getUTCDate(), 12, zone);
    days.push({ day: ms - DAY / 2, ms: at, offset: offsetAt(at, zone) });
  }
  const o = days.map((d) => d.offset);
  return { days, standard: Math.min(...o), summer: Math.max(...o) };
}

/** Sunrise, sunset and solar noon for a local date; rise and set are null when the Sun does not cross the horizon. */
export function dayEvents(y, mo, d, lat, lon, zone) {
  const start = fromClock(y, mo, d, 0, zone), end = fromClock(y, mo, d + 1, 0, zone), step = 600000;
  const alt = (t) => sunAt(t, lat, lon, { air: false }).trueAlt + 0.833;
  const root = (f, a, b) => { const sa = f(a) > 0; while (b - a > 200) { const m = (a + b) / 2; if (f(m) > 0 === sa) a = m; else b = m; } return (a + b) / 2; };
  const out = { rise: null, set: null, noon: null, up: false };
  for (let t = start; t < end; t += step) {
    const u = Math.min(t + step, end), a = alt(t), b = alt(u);
    if (a > 0 || b > 0) out.up = true;
    if (a <= 0 && b > 0) out.rise = root(alt, t, u);
    if (a > 0 && b <= 0) out.set = root(alt, t, u);
    const H = (x) => sunAt(x, lat, lon).H;
    if (H(t) <= 0 && H(u) > 0 && H(u) - H(t) < 90) out.noon = root(H, t, u);
  }
  return out;
}

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const dayName = (ms) => `${new Date(ms).getUTCDate()} ${MONTHS[new Date(ms).getUTCMonth()]}`;
/** Hours as h:mm. */
export function hm(h) { const m = Math.round(h * 60), x = ((m % 1440) + 1440) % 1440; return `${Math.floor(x / 60)}:${String(x % 60).padStart(2, '0')}`; }
export function clock(ms, zone) { const w = new Date(ms + offsetAt(ms, zone) * 60000); return hm(w.getUTCHours() + w.getUTCMinutes() / 60 + w.getUTCSeconds() / 3600); }

/** A flat surface: x to the viewer's right, y up the slope, n out of the face. facing is a compass bearing; tilt is 0 flat, 90 a wall. */
export function surface(facing, tilt) {
  const sa = sind(facing), ca = cosd(facing), st = sind(tilt), ct = cosd(tilt);
  const n = [st * sa, st * ca, ct], y = [-ct * sa, -ct * ca, st];
  return { n, y, x: cross(y, n) };
}

/** Checks a place and fills in nothing: wrong input is an error with a reason. */
export function checkPlace(p) {
  if (!Number.isFinite(p.lat) || Math.abs(p.lat) > 90) throw new Error('latitude must be a number from -90 to 90');
  if (!Number.isFinite(p.lon) || Math.abs(p.lon) > 180) throw new Error('longitude must be a number from -180 to 180 (east positive)');
  format(p.zone);
  return p;
}
export function checkRange(name, v, lo, hi) {
  if (!Number.isFinite(v) || v < lo || v > hi) throw new Error(`${name} must be a number from ${lo} to ${hi}`);
  return v;
}
