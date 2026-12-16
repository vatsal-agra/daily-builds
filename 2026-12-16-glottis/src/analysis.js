// Speech analysis toolkit: FFT, spectrogram, LPC formant estimation, pitch tracking.
// Used to verify the synthesiser (does /i/ really have F1≈270, F2≈2290?) and by the
// CLI/playground to draw spectrograms.

/** In-place iterative radix-2 FFT. re/im are Float64Arrays of power-of-two length. */
export function fft(re, im) {
  const n = re.length;
  if (n & (n - 1)) throw new Error('FFT size must be a power of two');
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti;
        re[a] += tr; im[a] += ti;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}

const hann = (n) => Float64Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1)));

/**
 * Magnitude spectrogram in dB. Returns {frames: [Float32Array(nfft/2)], hopMs, binHz, maxDb}.
 */
export function spectrogram(samples, sampleRate, { windowMs = 6, hopMs = 4, nfft = 512 } = {}) {
  const win = Math.max(16, Math.round(sampleRate * windowMs / 1000));
  const N = Math.max(nfft, 1 << Math.ceil(Math.log2(win)));
  const hop = Math.max(1, Math.round(sampleRate * hopMs / 1000));
  const w = hann(win);
  const frames = [];
  let maxDb = -Infinity;
  for (let s = 0; s + win <= samples.length; s += hop) {
    const re = new Float64Array(N), im = new Float64Array(N);
    for (let i = 0; i < win; i++) re[i] = (samples[s + i] - (i ? 0.97 * samples[s + i - 1] : 0)) * w[i]; // pre-emphasis for display
    fft(re, im);
    const mag = new Float32Array(N / 2);
    for (let k = 0; k < N / 2; k++) {
      const db = 10 * Math.log10(re[k] * re[k] + im[k] * im[k] + 1e-12);
      mag[k] = db;
      if (db > maxDb) maxDb = db;
    }
    frames.push(mag);
  }
  return { frames, hopMs: hop * 1000 / sampleRate, binHz: sampleRate / N, maxDb };
}

/** Autocorrelation LPC via Levinson–Durbin. Returns {a: [1, a1..ap], err}. */
export function lpc(x, order) {
  const n = x.length;
  const r = new Float64Array(order + 1);
  for (let k = 0; k <= order; k++) {
    let s = 0;
    for (let i = k; i < n; i++) s += x[i] * x[i - k];
    r[k] = s;
  }
  r[0] *= 1 + 1e-9; // white-noise correction for numerical safety
  if (r[0] <= 0) return { a: [1, ...new Array(order).fill(0)], err: 0 };
  let a = new Float64Array(order + 1); a[0] = 1;
  let err = r[0];
  for (let i = 1; i <= order; i++) {
    let acc = r[i];
    for (let j = 1; j < i; j++) acc += a[j] * r[i - j];
    const k = -acc / err;
    const na = Float64Array.from(a);
    for (let j = 1; j < i; j++) na[j] = a[j] + k * a[i - j];
    na[i] = k;
    a = na;
    err *= 1 - k * k;
    if (err <= 0) break;
  }
  return { a: Array.from(a), err };
}

/** Roots of a real polynomial (coefficients highest power first) via Durand–Kerner. */
export function polyRoots(c) {
  const n = c.length - 1;
  const a = c.map((x) => x / c[0]);
  let roots = Array.from({ length: n }, (_, i) => {
    const ang = 2 * Math.PI * i / n + 0.4;
    return [0.9 * Math.cos(ang), 0.9 * Math.sin(ang)];
  });
  const mul = (p, q) => [p[0] * q[0] - p[1] * q[1], p[0] * q[1] + p[1] * q[0]];
  const div = (p, q) => { const d = q[0] * q[0] + q[1] * q[1] || 1e-30; return [(p[0] * q[0] + p[1] * q[1]) / d, (p[1] * q[0] - p[0] * q[1]) / d]; };
  for (let it = 0; it < 500; it++) {
    let delta = 0;
    roots = roots.map((z, i) => {
      let num = [1, 0];
      for (let k = 1; k <= n; k++) num = [num[0] * z[0] - num[1] * z[1] + a[k], num[0] * z[1] + num[1] * z[0]];
      let den = [1, 0];
      roots.forEach((w, j) => { if (j !== i) den = mul(den, [z[0] - w[0], z[1] - w[1]]); });
      const step = div(num, den);
      delta = Math.max(delta, Math.hypot(step[0], step[1]));
      return [z[0] - step[0], z[1] - step[1]];
    });
    if (delta < 1e-12) break;
  }
  return roots;
}

/**
 * Estimate formants of a voiced stretch with LPC root-solving.
 * Returns [{freq, bw}] sorted by frequency (only resonances with bw < 600 Hz, 90 Hz < f < fs/2-200).
 */
export function formants(samples, sampleRate, { order } = {}) {
  const p = order ?? Math.round(sampleRate / 1000) + 2;
  const n = samples.length;
  const w = hann(n);
  const x = new Float64Array(n);
  for (let i = 0; i < n; i++) x[i] = (samples[i] - (i ? 0.63 * samples[i - 1] : 0)) * w[i];
  const { a } = lpc(x, p);
  const roots = polyRoots(a);
  const out = [];
  for (const [re, im] of roots) {
    if (im <= 0) continue;
    const freq = Math.atan2(im, re) * sampleRate / (2 * Math.PI);
    const bw = -Math.log(Math.hypot(re, im)) * sampleRate / Math.PI;
    if (freq > 90 && freq < sampleRate / 2 - 200 && bw < 600) out.push({ freq, bw });
  }
  return out.sort((a2, b) => a2.freq - b.freq);
}

/**
 * Autocorrelation pitch tracker with voicing decision.
 * Returns [{t (ms), f0 (Hz) | 0 when unvoiced, clarity}].
 */
export function pitchTrack(samples, sampleRate, { hopMs = 10, minHz = 50, maxHz = 500, threshold = 0.45 } = {}) {
  const win = Math.round(sampleRate * 0.04);
  const hop = Math.round(sampleRate * hopMs / 1000);
  const minLag = Math.floor(sampleRate / maxHz), maxLag = Math.ceil(sampleRate / minHz);
  const out = [];
  let globalE = 0;
  for (let i = 0; i < samples.length; i++) globalE = Math.max(globalE, Math.abs(samples[i]));
  for (let s = 0; s + win + maxLag < samples.length; s += hop) {
    let e0 = 0;
    for (let i = 0; i < win; i++) e0 += samples[s + i] * samples[s + i];
    const rms = Math.sqrt(e0 / win);
    if (rms < globalE * 0.03) { out.push({ t: (s + win / 2) * 1000 / sampleRate, f0: 0, clarity: 0 }); continue; }
    // frication is noise: a high zero-crossing rate (> ~3 kHz equivalent) means unvoiced
    let zc = 0;
    for (let i = 1; i < win; i++) if ((samples[s + i] >= 0) !== (samples[s + i - 1] >= 0)) zc++;
    if (zc / win * sampleRate / 2 > 2500) { out.push({ t: (s + win / 2) * 1000 / sampleRate, f0: 0, clarity: 0 }); continue; }
    // centre clipping (Sondhi 1968): keep only the peaks so formant ringing does not
    // masquerade as periodicity
    const span = win + maxLag + 1;
    let pk = 0;
    for (let i = 0; i < span; i++) pk = Math.max(pk, Math.abs(samples[s + i]));
    const C = 0.3 * pk;
    const y = new Float64Array(span);
    for (let i = 0; i < span; i++) { const v = samples[s + i]; y[i] = v > C ? v - C : v < -C ? v + C : 0; }
    let ey = 0;
    for (let i = 0; i < win; i++) ey += y[i] * y[i];
    let best = 0, bestLag = 0;
    const nacf = new Float64Array(maxLag + 2);
    for (let lag = minLag; lag <= maxLag + 1; lag++) {
      let c = 0, e1 = 0;
      for (let i = 0; i < win; i++) { c += y[i] * y[i + lag]; e1 += y[i + lag] * y[i + lag]; }
      nacf[lag] = c / Math.sqrt(ey * e1 + 1e-12);
    }
    for (let lag = minLag + 1; lag <= maxLag; lag++) {
      if (nacf[lag] > nacf[lag - 1] && nacf[lag] >= nacf[lag + 1] && nacf[lag] > best) { best = nacf[lag]; bestLag = lag; }
    }
    // prefer the shortest lag whose peak is close to the best (avoids octave errors)
    for (let lag = minLag + 1; lag < bestLag; lag++) {
      // only true sub-multiples (T0/2, T0/3…) count, not a formant's ringing period
      const ratio = bestLag / lag;
      if (nacf[lag] > nacf[lag - 1] && nacf[lag] >= nacf[lag + 1] && nacf[lag] > 0.9 * best && Math.abs(ratio - Math.round(ratio)) < 0.08) { bestLag = lag; best = nacf[lag]; break; }
    }
    let f0 = 0;
    if (best > threshold && bestLag > 0) {
      // parabolic interpolation
      const y0 = nacf[bestLag - 1], y1 = nacf[bestLag], y2 = nacf[bestLag + 1];
      const d = (y0 - 2 * y1 + y2) ? 0.5 * (y0 - y2) / (y0 - 2 * y1 + y2) : 0;
      f0 = sampleRate / (bestLag + d);
    }
    out.push({ t: (s + win / 2) * 1000 / sampleRate, f0, clarity: best });
  }
  return out;
}

/** Spectral centroid (Hz) of a stretch of samples. */
export function spectralCentroid(samples, sampleRate) {
  const N = 1 << Math.ceil(Math.log2(Math.max(64, samples.length)));
  const re = new Float64Array(N), im = new Float64Array(N);
  const w = hann(samples.length);
  for (let i = 0; i < samples.length; i++) re[i] = samples[i] * w[i];
  fft(re, im);
  let num = 0, den = 0;
  for (let k = 1; k < N / 2; k++) { const p = re[k] * re[k] + im[k] * im[k]; num += p * k * sampleRate / N; den += p; }
  return den > 0 ? num / den : 0;
}

/** RMS level in dBFS of a stretch. */
export function rmsDb(samples) {
  let s = 0;
  for (let i = 0; i < samples.length; i++) s += samples[i] * samples[i];
  return 10 * Math.log10(s / Math.max(1, samples.length) + 1e-20);
}

/**
 * Render a spectrogram (+ optional F0 curve and segment labels) to an RGBA pixel buffer.
 * Returns {width, height, data: Uint8ClampedArray}.
 */
export function renderSpectrogram(spec, { height = 256, maxHz = 8000, rangeDb = 70, f0 = null, labels = null, totalMs = null } = {}) {
  const width = spec.frames.length;
  const data = new Uint8ClampedArray(width * height * 4);
  const bins = spec.frames[0] ? spec.frames[0].length : 0;
  const maxBin = Math.min(bins - 1, Math.floor(maxHz / spec.binHz));
  for (let x = 0; x < width; x++) {
    const col = spec.frames[x];
    for (let y = 0; y < height; y++) {
      const bin = Math.round((1 - y / (height - 1)) * maxBin);
      const v = Math.max(0, Math.min(1, (col[bin] - (spec.maxDb - rangeDb)) / rangeDb));
      const [r, g, b] = inferno(v);
      const o = (y * width + x) * 4;
      data[o] = r; data[o + 1] = g; data[o + 2] = b; data[o + 3] = 255;
    }
  }
  if (f0) {
    // overlay the F0 track on a 0–400 Hz scale in the bottom quarter, cyan
    for (const p of f0) {
      if (!p.f0) continue;
      const x = Math.round(p.t / spec.hopMs);
      const y = Math.round(height - 1 - Math.min(1, p.f0 / 400) * (height / 4));
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 0; dy++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || xx >= width || yy < 0 || yy >= height) continue;
        const o = (yy * width + xx) * 4;
        data[o] = 80; data[o + 1] = 230; data[o + 2] = 255;
      }
    }
  }
  if (labels && totalMs) {
    for (const l of labels) {
      const x = Math.round(l.start / spec.hopMs);
      if (x < 0 || x >= width) continue;
      for (let y = 0; y < height; y += 3) {
        const o = (y * width + x) * 4;
        data[o] = data[o] * 0.4 + 255 * 0.6; data[o + 1] = data[o + 1] * 0.4 + 255 * 0.6; data[o + 2] = data[o + 2] * 0.4 + 255 * 0.6;
      }
    }
  }
  return { width, height, data };
}

// compact "inferno"-like colour map
const STOPS = [[0, 0, 0, 4], [0.25, 87, 16, 110], [0.5, 188, 55, 84], [0.75, 249, 142, 9], [1, 252, 255, 164]];
function inferno(v) {
  for (let i = 1; i < STOPS.length; i++) {
    if (v <= STOPS[i][0]) {
      const [a, ...ca] = STOPS[i - 1], [b, ...cb] = STOPS[i];
      const t = (v - a) / (b - a);
      return ca.map((c, k) => Math.round(c + (cb[k] - c) * t));
    }
  }
  return STOPS[STOPS.length - 1].slice(1);
}
