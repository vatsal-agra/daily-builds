// From a recording of a tap to the partials in it. WAV files, Fourier transform, peaks, ring times.

/** Mono samples in -1..1 from a WAV file (8, 16, 24, 32 bit or float). */
export function readWav(bytes) {
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), v = new DataView(u.buffer, u.byteOffset, u.byteLength);
  const tag = (p) => String.fromCharCode(...u.subarray(p, p + 4));
  if (u.length < 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('this is not a WAV file');
  let fmt, rate, ch, bits, align;
  for (let p = 12; p + 8 <= u.length;) {
    const id = tag(p), size = v.getUint32(p + 4, true), at = p + 8;
    if (id === 'fmt ') { fmt = v.getUint16(at, true); ch = v.getUint16(at + 2, true); rate = v.getUint32(at + 4, true); align = v.getUint16(at + 12, true); bits = v.getUint16(at + 14, true); if (fmt === 0xfffe) fmt = v.getUint16(at + 24, true); }
    if (id === 'data') {
      if (!rate || !ch) throw new Error('this WAV file is damaged: no format before the sound');
      const get = fmt === 3 && bits === 32 ? (q) => v.getFloat32(q, true) : fmt === 3 && bits === 64 ? (q) => v.getFloat64(q, true) : fmt !== 1 ? null : bits === 16 ? (q) => v.getInt16(q, true) / 32768 : bits === 24 ? (q) => ((v.getInt8(q + 2) << 16) | v.getUint16(q, true)) / 8388608 : bits === 32 ? (q) => v.getInt32(q, true) / 2147483648 : bits === 8 ? (q) => (u[q] - 128) / 128 : null;
      if (!get) throw new Error(`this kind of WAV (${bits} bit, type ${fmt}) is not supported; save it as 16-bit PCM`);
      const n = Math.floor(Math.min(size, u.length - at) / align), out = new Float64Array(n);
      for (let i = 0; i < n; i++) { let s = 0; for (let c = 0; c < ch; c++) s += get(at + i * align + c * bits / 8); out[i] = Number.isFinite(s) ? s / ch : 0; }
      if (!n) throw new Error('this WAV file has no sound in it');
      return { rate, samples: out };
    }
    p = at + size + (size & 1);
  }
  throw new Error('this WAV file has no sound in it');
}
/** 16-bit mono WAV, scaled down only if it would clip. */
export function writeWav(samples, rate = 44100) {
  let top = 0; for (const s of samples) top = Math.max(top, Math.abs(s));
  const g = top > 0.98 ? 0.98 / top : 1, u = new Uint8Array(44 + samples.length * 2), v = new DataView(u.buffer), put = (p, s) => { for (let i = 0; i < 4; i++) u[p + i] = s.charCodeAt(i); };
  put(0, 'RIFF'); v.setUint32(4, u.length - 8, true); put(8, 'WAVE'); put(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); put(36, 'data'); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) v.setInt16(44 + 2 * i, Math.round(samples[i] * g * 32767), true);
  return u;
}

/** In-place Fourier transform; length a power of two. */
export function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  const H = n >> 1, cs = new Float64Array(H), sn = new Float64Array(H); for (let k = 0; k < H; k++) { cs[k] = Math.cos(-2 * Math.PI * k / n); sn[k] = Math.sin(-2 * Math.PI * k / n); }
  for (let s = 2; s <= n; s <<= 1) {
    const h = s >> 1, st = n / s;
    for (let i = 0; i < n; i += s) for (let k = 0; k < h; k++) { const p = i + k, q = p + h, c = cs[k * st], d = sn[k * st], x = re[q] * c - im[q] * d, y = re[q] * d + im[q] * c; re[q] = re[p] - x; im[q] = im[p] - y; re[p] += x; im[p] += y; }
  }
}

/** Where taps start: sudden rises well above what came just before. */
export function findTaps(x, rate) {
  const hop = Math.max(1, Math.round(rate * 0.004)), n = Math.floor(x.length / hop), e = new Float64Array(n);
  let mean = 0; for (const v of x) mean += v / x.length;
  for (let i = 0; i < n; i++) { let p = 0; for (let k = 0; k < hop; k++) p = Math.max(p, Math.abs(x[i * hop + k] - mean)); e[i] = p; }
  const top = Math.max(...e), floor = [...e].sort((a, b) => a - b)[Math.floor(n * 0.01)] || 0, out = [];
  if (!(top > 1e-4)) return out;
  const fades = n > 20 && Math.max(...e.subarray(0, 10)) > 1.6 * Math.max(...e.subarray(n - 10));   // cut in right at the tap
  for (let i = 0; i < n; i++) {
    const before = i ? Math.max(...e.subarray(Math.max(0, i - 6), i)) : 0;
    if (e[i] > top * 0.15 && e[i] > before * 1.7 && (e[i] > floor * 2.2 || (i < 10 && fades)) && (!out.length || i * hop - out[out.length - 1] > rate * 0.12)) {
      let k = i; while (k + 1 < n && k < i + 3 && e[k + 1] > e[k]) k++;                    // the loudest moment right after
      out.push(k * hop);
    }
  }
  return out;
}

/** Peaks of one ringing stretch. Long looks are exact, short looks catch partials that die fast. */
function peaksOf(x, from, to, rate, lo, hi) {
  const found = [];
  for (const T of [0.9, 0.35, 0.14, 0.055, 0.025]) {
    const len = Math.min(Math.floor(T * rate), to - from); if (len < 256 || len < T * rate * 0.5) continue;
    let size = 1024; while (size < len * 2) size *= 2; const re = new Float64Array(size), im = new Float64Array(size);
    let mean = 0; for (let i = 0; i < len; i++) mean += x[from + i] / len;
    for (let i = 0; i < len; i++) re[i] = (x[from + i] - mean) * (0.5 - 0.5 * Math.cos(2 * Math.PI * (i + 0.5) / len));
    fft(re, im);
    const mag = new Float64Array(size / 2); for (let i = 0; i < size / 2; i++) mag[i] = Math.hypot(re[i], im[i]) / len * 4;
    const df = rate / size, a = Math.max(2, Math.ceil(lo / df)), b = Math.min(size / 2 - 2, Math.floor(hi / df)), wide = Math.ceil(4 / (len / rate) / df);
    let peak = 0; for (let i = a; i < b; i++) peak = Math.max(peak, mag[i]);
    for (let i = a; i < b; i++) {
      if (mag[i] < peak * 8e-4) continue;
      if (!(mag[i] > mag[i - 1] && mag[i] >= mag[i + 1])) continue;
      let under = 0; for (const k of [-5, -4, -3, -2, 2, 3, 4, 5]) { const v = mag[i + k * wide]; if (!(v * 4 > mag[i])) under++; } if (under < 3) continue;           // quick look first
      let higher = false; for (let k = Math.max(0, i - wide); k <= Math.min(size / 2 - 1, i + wide); k++) if (mag[k] > mag[i] * 1.0001) { higher = k !== i && mag[k] > mag[i] * 3; if (higher) break; }
      if (higher) continue;
      // noise nearby: median of the surroundings beyond the peak itself
      const near = []; for (let k = Math.max(a, i - 12 * wide); k < Math.min(b, i + 12 * wide); k += Math.max(1, wide >> 2)) if (Math.abs(k - i) > wide) near.push(mag[k]);
      near.sort((p, q) => p - q); const noise = near[near.length >> 1] || 1e-12, snr = mag[i] / Math.max(noise, 1e-9);
      if (snr < 6) continue;
      const p = Math.log(mag[i - 1]), q = Math.log(mag[i]), r = Math.log(mag[i + 1]), d = (p - r) / (2 * (p - 2 * q + r));
      found.push({ f: (i + d) * df, amp: Math.exp(q - (p - r) * d / 4), snr, T: len / rate });
    }
  }
  // the same partial seen through several looks: keep the clearest. Sharper looks count for more.
  found.sort((p, q) => q.snr * Math.sqrt(q.T) - p.snr * Math.sqrt(p.T)); const out = [];
  for (const p of found) if (!out.some((q) => Math.abs(q.f - p.f) < Math.max(2.2 / q.T, 2.2 / p.T, 0.004 * p.f))) out.push(p);
  return out;
}
/** Time for a partial to fall to 1/e, from its envelope. */
function ringTime(x, from, to, rate, f) {
  const win = Math.max(Math.round(rate * 0.012), Math.round(3 * rate / f)), pts = [];
  for (let s = from; s + win < to && pts.length < 120; s += win >> 1) {
    let c = 0, d = 0; for (let i = 0; i < win; i++) { const w = 1 - Math.cos(2 * Math.PI * (i + 0.5) / win), a = 2 * Math.PI * f * (s + i) / rate; c += w * x[s + i] * Math.cos(a); d += w * x[s + i] * Math.sin(a); }
    pts.push([(s - from) / rate, Math.log(Math.hypot(c, d) / win + 1e-12)]);
  }
  if (pts.length < 3) return NaN;
  const top = Math.max(...pts.slice(0, 4).map((p) => p[1])), tail = Math.min(...pts.map((p) => p[1])); let use = [];
  for (const p of pts) { if (p[1] < Math.max(top - 3, tail + 1)) break; use.push(p); } if (use.length < 3) use = pts.slice(0, 3);
  const mx = use.reduce((s, p) => s + p[0], 0) / use.length, my = use.reduce((s, p) => s + p[1], 0) / use.length;
  const k = use.reduce((s, p) => s + (p[0] - mx) * (p[1] - my), 0) / use.reduce((s, p) => s + (p[0] - mx) ** 2, 0);
  return k < 0 ? -1 / k : NaN;
}

/** Everything heard in a recording of one or more taps on the same bar: [{ f, level (dB), ring (s), seen }]. */
export function listen(samples, rate, { low = 50, high = 14000 } = {}) {
  const taps = findTaps(samples, rate); if (!taps.length) throw new Error('no tap found in the recording: is it silent, or one steady sound?');
  const each = taps.map((t, i) => { const from = t + Math.round(rate * 0.003), to = Math.min(samples.length, (taps[i + 1] || samples.length) - Math.round(rate * 0.01)); return to - from > rate * 0.03 ? { from, to, peaks: peaksOf(samples, from, to, rate, low, Math.min(high, rate * 0.45)) } : null; }).filter(Boolean);
  if (!each.length) throw new Error('the recording stops right after the tap');
  const groups = [];
  each.forEach((e, t) => e.peaks.forEach((p) => { const g = groups.find((q) => Math.abs(q.list[0].f - p.f) < Math.max(0.006 * p.f, 1.5 / p.T) && !q.list.some((o) => o.t === t)); if (g) g.list.push({ ...p, t }); else groups.push({ list: [{ ...p, t }] }); }));
  const mid = (a) => { const s = a.filter(Number.isFinite).sort((p, q) => p - q); return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : NaN; };
  const out = groups.filter((g) => g.list.length >= Math.max(1, each.length / 2)).map((g) => {
    const f = mid(g.list.map((p) => p.f)), fs = g.list.map((p) => p.f);
    return { f, amp: mid(g.list.map((p) => p.amp)), snr: mid(g.list.map((p) => p.snr)), ring: mid(g.list.map((p) => ringTime(samples, each[p.t].from, each[p.t].to, rate, f))), spread: fs.length > 1 ? 1200 * Math.log2(Math.max(...fs) / Math.min(...fs)) : NaN, seen: g.list.length };
  });
  const top = Math.max(1e-12, ...out.map((p) => p.amp));
  return { taps: each.length, partials: out.map((p) => ({ ...p, level: 20 * Math.log10(p.amp / top) })).filter((p) => p.level > -60).sort((a, b) => a.f - b.f) };
}

/**
 * Which of the peaks are the partials expected at `expect` (bending) given that the whole
 * pattern may be off by `span`, and that twisting peaks near `decoys` are to be passed over.
 */
export function pick(partials, expect, { span = 0.35, decoys = [] } = {}) {
  let best = null;
  // a tap in the middle hardly twists the bar, so of two peaks close together the louder one is bending
  const score = (p, want) => { const d = Math.log(p.f / want) / 0.05; return Math.exp(-d * d / 2) * (1 + 0.6 * Math.max(0, 1 + p.level / 40)); };
  for (let s = -span; s <= span; s += 0.004) {
    const k = Math.exp(s); let sum = -0.3 * (s / span) ** 2, got = [];
    const taken = new Set();
    expect.forEach((e, i) => { let b = null; partials.forEach((p, j) => { if (taken.has(j)) return; const v = score(p, e * k); if (v > 0.02 && (!b || v > b.v)) b = { v, j }; }); if (b) { taken.add(b.j); sum += b.v * (i ? 1 : 1.6); got[i] = partials[b.j]; } });
    for (const d of decoys) { let b = 0; partials.forEach((p, j) => { if (!taken.has(j)) b = Math.max(b, score(p, d * k)); }); sum += 0.25 * b; }
    if (!best || sum > best.sum) best = { sum, got, scale: k };
  }
  if (!best || !best.got[0]) throw new Error('the recording does not fit this bar: no peak near where its note should be');
  return expect.map((_, i) => best.got[i] || null);
}
