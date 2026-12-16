import { makeFrames } from '../src/tracks.js';
import { synthesize } from '../src/klatt.js';
const rms = (a, s, e) => { let q = 0; for (let i = s; i < e; i++) q += a[i] * a[i]; return Math.sqrt(q / (e - s)); };
for (const ph of ['AA','IY','UW','AX','M','N','L','W','S','SH','F','TH','Z','V','HH']) {
  const segs = [{ ph, dur: 400, stress: 1 }];
  const { frames } = makeFrames(segs, [[0, 110]]);
  const x = synthesize(frames, { sampleRate: 16000 });
  console.log(ph.padEnd(3), rms(x, 1600, 4800).toFixed(4));
}
