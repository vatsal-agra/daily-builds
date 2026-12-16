// Klatt cascade/parallel formant synthesiser (after D. H. Klatt, "Software for a
// cascade/parallel formant synthesizer", JASA 67(3), 1980, and Klatt & Klatt 1990).
//
// Signal flow
//
//   voicing  ──► tilt LPF ─┐
//   (KLGLOTT88-style       ├─(+)─► nasal zero ─► nasal pole ─► R5 ─► R4 ─► R3 ─► R2 ─► R1 ──┐
//    glottal flow deriv.)  │                                                               (+)─► DC block ─► out
//   aspiration noise ──────┘                                                                 │
//   frication noise ─────► A2·R2' − A3·R3' + A4·R4' − A5·R5' + A6·R6' + AB·bypass ───────────┘
//
// Parameters arrive as frames (default every 5 ms) and are linearly interpolated with
// coefficient updates every UPDATE samples, so formant movements are smooth.

export const FRAME_MS = 5;
const UPDATE = 16;

// Resonator: y[n] = A x[n] + B y[n-1] + C y[n-2]
class Resonator {
  constructor() { this.a = 1; this.b = 0; this.c = 0; this.y1 = 0; this.y2 = 0; }
  // Unity gain at DC (cascade convention).
  setDC(f, bw, fs) {
    const r = Math.exp(-Math.PI * bw / fs);
    this.c = -r * r;
    this.b = 2 * r * Math.cos(2 * Math.PI * f / fs);
    this.a = 1 - this.b - this.c;
  }
  // Unity gain at the centre frequency (parallel convention, so amplitude in dB means peak level).
  setPeak(f, bw, fs) {
    const r = Math.exp(-Math.PI * bw / fs);
    this.c = -r * r;
    this.b = 2 * r * Math.cos(2 * Math.PI * f / fs);
    const w = 2 * Math.PI * f / fs;
    // |1 - b e^{-jw} - c e^{-2jw}|
    const re = 1 - this.b * Math.cos(w) - this.c * Math.cos(2 * w);
    const im = this.b * Math.sin(w) + this.c * Math.sin(2 * w);
    this.a = Math.hypot(re, im);
  }
  step(x) {
    const y = this.a * x + this.b * this.y1 + this.c * this.y2;
    this.y2 = this.y1; this.y1 = y;
    return y;
  }
}

// Anti-resonator (zero pair): y[n] = A x[n] + B x[n-1] + C x[n-2], unity DC gain.
class AntiResonator {
  constructor() { this.a = 1; this.b = 0; this.c = 0; this.x1 = 0; this.x2 = 0; }
  set(f, bw, fs) {
    const r = Math.exp(-Math.PI * bw / fs);
    const c = -r * r;
    const b = 2 * r * Math.cos(2 * Math.PI * f / fs);
    const a = 1 - b - c;
    this.a = 1 / a; this.b = -b / a; this.c = -c / a;
  }
  step(x) {
    const y = this.a * x + this.b * this.x1 + this.c * this.x2;
    this.x2 = this.x1; this.x1 = x;
    return y;
  }
}

/** Seeded PRNG (mulberry32) so synthesis is bit-reproducible. */
export function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** dB → linear with 60 dB ≡ 1.0; anything ≤ 0 dB is silence (Klatt convention). */
export const lin = (db) => (db <= 0 ? 0 : Math.pow(10, (db - 60) / 20));

// one-pole low-pass coefficient giving `tl` dB attenuation at 3 kHz
const tiltCache = new Map();
function tiltCoef(tl, fs) {
  const key = Math.round(tl * 4) + ':' + fs;
  if (tiltCache.has(key)) return tiltCache.get(key);
  const g = Math.pow(10, -Math.max(0, tl) / 20);
  const w = 2 * Math.PI * 3000 / fs;
  // |H(w)|^2 = (1-a)^2 / (1 - 2a cos w + a^2) = g^2, solve for a in [0,1) by bisection
  let lo = 0, hi = 0.99;
  for (let i = 0; i < 40; i++) {
    const a = (lo + hi) / 2;
    const h2 = (1 - a) ** 2 / (1 - 2 * a * Math.cos(w) + a * a);
    if (h2 > g * g) lo = a; else hi = a;
  }
  const a = (lo + hi) / 2;
  tiltCache.set(key, a);
  return a;
}

// Fixed upper formants (scaled by the voice's formant factor at track level)
export const DEFAULT_FIXED = { f4: 3300, b4: 250, f5: 3750, b5: 200, f6: 4900, b6: 1000, fnp: 270, bnp: 100, bnz: 100 };
const PAR_BW = { b2: 200, b3: 350, b4: 500, b5: 600, b6: 1000 };

// Calibration (measured with tools/calibrate: /AA/ at AV 60 ≈ 0.25 RMS)
const VOICE_GAIN = 0.43;
const ASP_GAIN = 0.13;
const FRIC_GAIN = 0.42;

/**
 * Synthesise frames into a Float32Array.
 * Each frame: {f0, av, ah, af, tl, oq, f1..f5, b1..b5, fnz, a2..a6, ab}
 * opts: {sampleRate, frameMs, seed, jitter, shimmer, fixed:{f4,f5,f6,...}, source:'natural'|'impulse'}
 */
export function synthesize(frames, opts = {}) {
  const fs = opts.sampleRate || 16000;
  const frameMs = opts.frameMs || FRAME_MS;
  const spfExact = fs * frameMs / 1000; // may be fractional (11025 Hz); frames start at round(k·spfExact)
  const fixed = { ...DEFAULT_FIXED, ...(opts.fixed || {}) };
  const jitter = opts.jitter ?? 0.01;
  const shimmer = opts.shimmer ?? 0.04;
  const impulse = opts.source === 'impulse';
  const rand = rng(opts.seed ?? 1);
  const gauss = () => (rand() + rand() + rand() + rand() - 2) * 0.866; // ~N(0,1)

  const n = Math.round(frames.length * spfExact);
  const out = new Float32Array(n);
  if (frames.length === 0) return out;

  const casc = [new Resonator(), new Resonator(), new Resonator(), new Resonator(), new Resonator(), new Resonator()];
  const useR6 = (fixed.f6 * 1.05) < fs * 0.45; // sixth cascade formant only when below Nyquist
  const npole = new Resonator();
  const nzero = new AntiResonator();
  const par = [null, null, new Resonator(), new Resonator(), new Resonator(), new Resonator(), new Resonator()];
  npole.setDC(fixed.fnp, fixed.bnp, fs);

  // source state
  let periodLeft = 0, T0 = 0, Te = 0, pos = 0, pulseAmp = 1, tiltY = 0, aspLP = 0;
  let dc1x = 0, dc1y = 0;
  const flutterPhase = rand() * 6.283;

  const P = {};
  const keys = Object.keys(frames[0]);
  let idx = 0;
  for (let fi = 0; fi < frames.length; fi++) {
    const p0 = frames[fi];
    const p1 = frames[Math.min(fi + 1, frames.length - 1)];
    const spf = Math.round((fi + 1) * spfExact) - Math.round(fi * spfExact);
    for (let s0 = 0; s0 < spf; s0 += UPDATE) {
      const t = s0 / spf;
      for (const k of keys) P[k] = p0[k] + (p1[k] - p0[k]) * t;
      // coefficient update
      // every resonance is kept below 0.45·fs so low sample rates (8 kHz) stay stable
      const ny = fs * 0.45;
      casc[0].setDC(Math.min(P.f1, ny), P.b1, fs);
      casc[1].setDC(Math.min(P.f2, ny), P.b2, fs);
      casc[2].setDC(Math.min(P.f3, ny), P.b3, fs);
      const f4 = P.f4 ?? fixed.f4, f5 = P.f5 ?? fixed.f5;
      // above Nyquist a cascade formant is dropped (unity pass-through) instead of piling up at the band edge
      if (f4 < fs * 0.4) casc[3].setDC(f4, P.b4 ?? fixed.b4, fs); else casc[3].setDC(0, ny, fs);
      if (f5 < fs * 0.4) casc[4].setDC(f5, P.b5 ?? fixed.b5, fs); else casc[4].setDC(0, ny, fs);
      if (useR6) casc[5].setDC(P.f6 ?? fixed.f6, fixed.b6, fs);
      nzero.set(P.fnz, fixed.bnz, fs);
      par[2].setPeak(Math.min(P.f2, ny), PAR_BW.b2, fs);
      par[3].setPeak(Math.min(P.f3, ny), PAR_BW.b3, fs);
      par[4].setPeak(Math.min(f4, ny), PAR_BW.b4, fs);
      par[5].setPeak(Math.min(f5, ny), PAR_BW.b5, fs);
      par[6].setPeak(Math.min(P.f6 ?? fixed.f6, ny), PAR_BW.b6, fs);
      const av = lin(P.av) * VOICE_GAIN;
      const ah = lin(P.ah) * ASP_GAIN;
      const af = lin(P.af) * FRIC_GAIN;
      const g2 = lin(P.a2), g3 = lin(P.a3), g4 = lin(P.a4), g5 = lin(P.a5), g6 = lin(P.a6), gb = lin(P.ab);
      const ta = tiltCoef(P.tl, fs);
      const oq = Math.min(0.9, Math.max(0.2, P.oq));
      const end = Math.min(s0 + UPDATE, spf);
      for (let s = s0; s < end; s++, idx++) {
        // ---- glottal source --------------------------------------------------
        if (periodLeft <= 0) {
          const time = idx / fs;
          // Klatt's flutter: slow quasi-random F0 wander
          const flutter = 1 + jitter * 0.5 * (Math.sin(2 * Math.PI * 12.7 * time + flutterPhase) + Math.sin(2 * Math.PI * 7.1 * time) + Math.sin(2 * Math.PI * 4.7 * time));
          const f0 = Math.max(30, P.f0 * flutter * (1 + jitter * gauss()));
          T0 = fs / f0;
          Te = oq * T0;
          periodLeft = T0;
          pos = 0;
          pulseAmp = 1 + shimmer * gauss();
        }
        let dU;
        if (impulse) dU = pos < 1 ? -1.5 : 0;
        else if (pos < Te) {
          const tau = pos / Te;
          dU = (2 * tau - 3 * tau * tau) * pulseAmp;
        } else dU = 0;
        pos += 1;
        periodLeft -= 1;
        tiltY = (1 - ta) * dU + ta * tiltY;
        const voice = tiltY * av;
        // aspiration: low-passed noise, amplitude-modulated by the glottal cycle when voicing
        aspLP = 0.75 * gauss() + 0.25 * aspLP;
        const open = pos < Te ? 1 : 0.5;
        const asp = aspLP * ah * (av > 0 ? open : 1);
        // ---- cascade branch ---------------------------------------------------
        let x = voice + asp;
        x = nzero.step(x);
        x = npole.step(x);
        if (useR6) x = casc[5].step(x);
        x = casc[4].step(x);
        x = casc[3].step(x);
        x = casc[2].step(x);
        x = casc[1].step(x);
        x = casc[0].step(x);
        // ---- parallel branch (frication + bursts) ----------------------------
        let y = 0;
        if (af > 0) {
          const fr = gauss() * af;
          y = g2 * par[2].step(fr) - g3 * par[3].step(fr) + g4 * par[4].step(fr) - g5 * par[5].step(fr) + g6 * par[6].step(fr) + gb * fr;
        } else {
          // keep filter state decaying smoothly
          par[2].step(0); par[3].step(0); par[4].step(0); par[5].step(0); par[6].step(0);
        }
        const v = x + y;
        // DC blocker
        const o = v - dc1x + 0.995 * dc1y;
        dc1x = v; dc1y = o;
        out[idx] = o;
      }
    }
  }
  return out;
}

/** Peak-normalise (or soft-limit) in place; returns the applied gain. */
export function normalize(samples, peak = 0.89) {
  let m = 0;
  for (let i = 0; i < samples.length; i++) m = Math.max(m, Math.abs(samples[i]));
  if (m === 0) return 1;
  const g = peak / m;
  for (let i = 0; i < samples.length; i++) samples[i] *= g;
  return g;
}
