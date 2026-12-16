// Evaluate letter-to-sound rules against CMUdict (phonemes only, stress ignored).
import fs from 'node:fs';
import { letterToSound } from '../src/lts.js';
const path = process.argv[2] || '/usr/local/lib/python3.13/site-packages/pocketsphinx/model/en-us/cmudict-en-us.dict';
const N = Number(process.argv[3] || 5000);
const norm = (p) => ({ AX: 'AH', IX: 'IH', AXR: 'ER' }[p] || p);
const dict = new Map();
for (const line of fs.readFileSync(path, 'utf8').split('\n')) {
  const m = /^([a-z']+)(\(\d+\))?\s+(.+)$/.exec(line.trim());
  if (!m) continue;
  const w = m[1]; (dict.get(w) || dict.set(w, []).get(w)).push(m[3].split(' '));
}
function ed(a, b) { const d = Array.from({ length: a.length + 1 }, (_, i) => [i]); for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i-1][j]+1, d[i][j-1]+1, d[i-1][j-1] + (a[i-1]===b[j-1]?0:1)); return d[a.length][b.length]; }
const wl = process.argv.find((a) => a.startsWith('--words='));
const words = wl ? fs.readFileSync(wl.slice(8), 'utf8').split('\n').filter((w) => dict.has(w)) : [...dict.keys()].filter((w) => /^[a-z]{3,}$/.test(w));
// deterministic sample: every k-th word
const step = Math.max(1, Math.floor(words.length / N));
let wc = 0, correct = 0, errs = 0, tot = 0; const bad = [];
for (let i = 0; i < words.length && wc < N; i += step) {
  const w = words[i]; wc++;
  const hyp = letterToSound(w).map((x) => norm(x.ph));
  let best = Infinity, bref;
  for (const r of dict.get(w)) { const e = ed(hyp, r); if (e < best) { best = e; bref = r; } }
  errs += best; tot += bref.length; if (best === 0) correct++; else if (bad.length < Number(process.env.NBAD || 40)) bad.push(`${w}: ${hyp.join(' ')}  |  ${bref.join(' ')}`);
}
console.log(`words ${wc}  word-acc ${(100*correct/wc).toFixed(1)}%  phone-err ${(100*errs/tot).toFixed(1)}%`);
if (process.argv.includes('-v')) console.log(bad.join('\n'));
