#!/usr/bin/env node
// Glottis command-line interface.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { speak, sing, transcribe, encodeWav, decodeWav, VOICES, G2P } from '../src/index.js';
import { spectrogram, renderSpectrogram, pitchTrack, formants, rmsDb } from '../src/analysis.js';
import { encodePng } from '../src/png.js';

const HELP = `glottis — from-scratch text-to-speech

usage:
  glottis say [TEXT] [-o out.wav] [options]     synthesise TEXT (or --file/-f, or stdin)
  glottis phonemes [TEXT] [--json]              show normalised words and their ARPAbet
  glottis sing [SONG] [-o out.wav] [--bpm N] [--transpose K]
                                                sing a song file (see examples/twinkle.song)
  glottis spectrogram (TEXT | --wav FILE) [-o out.png]
                                                spectrogram PNG with F0 track and word marks
  glottis analyze FILE.wav [--json]             duration, level, F0 statistics, formants
  glottis voices                                list voice presets
  glottis serve [--port 8080]                   browser playground at http://localhost:PORT/

options:
  -o, --out FILE         output WAV (default: glottis.wav)
  -f, --file FILE        read text from a file
  -v, --voice NAME       ${Object.keys(VOICES).join(' | ')} (default male)
  -r, --rate X           speaking rate multiplier, 0.3–4 (default 1)
  -p, --pitch X          pitch multiplier, 0.25–4 (default 1)
      --sample-rate HZ   8000…48000 (default 16000)
      --lexicon FILE     extra pronunciations in CMUdict format
      --seed N           noise/jitter seed (default 1)
      --bpm N            tempo for sing (default: file's "bpm" line, else 100)
      --transpose K      shift a song by K semitones
      --wav FILE         analyse an existing WAV instead of synthesising
  -h, --help             this help
`;

function fail(msg, code = 1) {
  process.stderr.write(`glottis: ${msg}\n`);
  process.exit(code);
}

function readText(positionals, values) {
  if (values.file) {
    if (!fs.existsSync(values.file)) fail(`no such file: ${values.file}`);
    return fs.readFileSync(values.file, 'utf8');
  }
  if (positionals.length) return positionals.join(' ');
  if (!process.stdin.isTTY) return fs.readFileSync(0, 'utf8');
  fail('no text given (pass TEXT, --file, or pipe text on stdin)');
}

/** Strict decimal parsing for CLI numbers: rejects "", "abc", "0x2", "1e3". */
function num(name, v, { integer = false } = {}) {
  const t = String(v).trim();
  if (!(integer ? /^-?\d+$/ : /^-?(\d+\.?\d*|\.\d+)$/).test(t)) fail(`--${name} needs ${integer ? 'an integer' : 'a number'} (got "${v}")`);
  return Number(t);
}

function common(values) {
  const opts = { voice: values.voice, seed: values.seed !== undefined ? num('seed', values.seed, { integer: true }) : 1 };
  if (values.rate !== undefined) opts.rate = num('rate', values.rate);
  if (values.pitch !== undefined) opts.pitch = num('pitch', values.pitch);
  if (values['sample-rate'] !== undefined) opts.sampleRate = num('sample-rate', values['sample-rate'], { integer: true });
  if (values.lexicon) {
    if (!fs.existsSync(values.lexicon)) fail(`no such lexicon: ${values.lexicon}`);
    opts.g2p = new G2P(fs.readFileSync(values.lexicon, 'utf8'));
  }
  return opts;
}

export async function main(argv) {
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === '-h' || cmd === '--help' || cmd === 'help') { process.stdout.write(HELP); return; }
  let parsed;
  try {
    parsed = parseArgs({
      args: rest, allowPositionals: true,
      options: {
        out: { type: 'string', short: 'o' }, file: { type: 'string', short: 'f' }, voice: { type: 'string', short: 'v' },
        rate: { type: 'string', short: 'r' }, pitch: { type: 'string', short: 'p' }, 'sample-rate': { type: 'string' },
        lexicon: { type: 'string' }, seed: { type: 'string' }, json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
        port: { type: 'string' }, bpm: { type: 'string' }, transpose: { type: 'string' }, wav: { type: 'string' },
      },
    });
  } catch (e) { fail(e.message); }
  const { values, positionals } = parsed;
  if (values.help) { process.stdout.write(HELP); return; }

  try {
    switch (cmd) {
      case 'say': {
        const text = readText(positionals, values);
        if (!text.trim()) fail('text is empty');
        const r = speak(text, common(values));
        if (r.samples.length === 0 || r.segs.length <= 2) fail('nothing speakable in the input');
        if (values.out !== undefined && !values.out.trim()) fail('--out needs a file name');
        const out = values.out || 'glottis.wav';
        fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
        fs.writeFileSync(out, encodeWav(r.samples, r.sampleRate));
        const words = r.phrases.reduce((a, p) => a + p.words.length, 0);
        process.stdout.write(`wrote ${out}: ${(r.durationMs / 1000).toFixed(2)} s, ${words} words, ${r.segs.length} segments @ ${r.sampleRate} Hz\n`);
        break;
      }
      case 'phonemes': {
        const text = readText(positionals, values);
        if (!text.trim()) fail('text is empty');
        const t = transcribe(text, common(values));
        if (!t.length) fail('nothing speakable in the input');
        if (values.json) { process.stdout.write(JSON.stringify(t, null, 2) + '\n'); break; }
        for (const p of t) {
          for (const w of p.words) process.stdout.write(`${w.text.padEnd(16)} ${w.arpabet.padEnd(36)} ${w.source}\n`);
          process.stdout.write(`  ‖ ${p.boundary} (${p.type})\n`);
        }
        break;
      }
      case 'voices':
        for (const [k, v] of Object.entries(VOICES)) process.stdout.write(`${k.padEnd(8)} F0 ${String(v.f0).padStart(3)} Hz  ${v.description}\n`);
        break;
      case 'sing': {
        const text = readText(positionals, values);
        if (!text.trim()) fail('song is empty');
        const o = common(values);
        if (values.bpm !== undefined) o.bpm = num('bpm', values.bpm);
        if (values.transpose !== undefined) o.transpose = num('transpose', values.transpose);
        if (o.bpm !== undefined && (o.bpm < 20 || o.bpm > 400)) fail('--bpm must be 20–400');
        if (o.transpose !== undefined && Math.abs(o.transpose) > 24) fail('--transpose must be within ±24 semitones');
        const r = sing(text, o);
        const out = values.out || 'song.wav';
        fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
        fs.writeFileSync(out, encodeWav(r.samples, r.sampleRate));
        process.stdout.write(`wrote ${out}: ${(r.durationMs / 1000).toFixed(2)} s sung\n`);
        break;
      }
      case 'spectrogram': {
        let samples, sampleRate, labels = null, totalMs = null;
        if (values.wav) {
          if (!fs.existsSync(values.wav)) fail(`no such file: ${values.wav}`);
          ({ samples, sampleRate } = decodeWav(fs.readFileSync(values.wav)));
        } else {
          const text = readText(positionals, values);
          if (!text.trim()) fail('text is empty');
          const r = speak(text, common(values));
          ({ samples, sampleRate } = r);
          labels = r.words.map((w) => ({ start: r.segs[w.first].start }));
          totalMs = r.durationMs;
        }
        if (samples.length < sampleRate * 0.02) fail('audio is too short for a spectrogram');
        const sp = spectrogram(samples, sampleRate, { hopMs: 4 });
        const img = renderSpectrogram(sp, { height: 300, maxHz: Math.min(8000, sampleRate / 2), f0: pitchTrack(samples, sampleRate, { hopMs: 4 }), labels, totalMs });
        const out = values.out || 'spectrogram.png';
        fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
        fs.writeFileSync(out, encodePng(img));
        process.stdout.write(`wrote ${out}: ${img.width}×${img.height} (4 ms per column, 0–${Math.min(8000, sampleRate / 2)} Hz)\n`);
        break;
      }
      case 'analyze': {
        const file = positionals[0] || values.wav;
        if (!file) fail('analyze needs a WAV file');
        if (!fs.existsSync(file)) fail(`no such file: ${file}`);
        const { samples, sampleRate } = decodeWav(fs.readFileSync(file));
        const rep = analyzeAudio(samples, sampleRate);
        if (values.json) { process.stdout.write(JSON.stringify(rep, null, 2) + '\n'); break; }
        process.stdout.write(`file          ${file}\nduration      ${rep.durationS.toFixed(2)} s @ ${sampleRate} Hz\nlevel         ${rep.rmsDb.toFixed(1)} dBFS RMS, peak ${rep.peak.toFixed(3)}\n`);
        process.stdout.write(rep.f0 ? `F0            mean ${rep.f0.mean.toFixed(0)} Hz, range ${rep.f0.min.toFixed(0)}–${rep.f0.max.toFixed(0)} Hz, ${(100 * rep.voicedFraction).toFixed(0)} % voiced\n` : 'F0            no voiced frames found\n');
        if (rep.formants) process.stdout.write(`formants      ${rep.formants.map((f) => f.toFixed(0)).join(', ')} Hz (LPC, loudest voiced 32 ms)\n`);
        break;
      }
      case 'serve':
        serve(values.port === undefined ? 8080 : num('port', values.port, { integer: true }));
        break;
      default:
        fail(`unknown command "${cmd}" (try: say, phonemes, sing, spectrogram, analyze, voices, serve)`);
    }
  } catch (e) {
    fail(e.message);
  }
}

// exit quietly when the reader of our stdout goes away (e.g. `glottis phonemes … | head`)
process.stdout.on('error', (e) => { if (e.code === 'EPIPE') process.exit(0); throw e; });

/** Summary statistics for a WAV: level, F0 and formants of the loudest voiced stretch. */
export function analyzeAudio(samples, sampleRate) {
  let peak = 0;
  for (const x of samples) peak = Math.max(peak, Math.abs(x));
  const tr = pitchTrack(samples, sampleRate);
  const v = tr.filter((p) => p.f0 > 0);
  const rep = { durationS: samples.length / sampleRate, sampleRate, rmsDb: rmsDb(samples), peak, voicedFraction: tr.length ? v.length / tr.length : 0, f0: null, formants: null };
  if (v.length) {
    const f = v.map((p) => p.f0).sort((a, b) => a - b);
    rep.f0 = { mean: f.reduce((a, b) => a + b, 0) / f.length, min: f[Math.floor(f.length * 0.05)], max: f[Math.floor(f.length * 0.95)] };
    const win = Math.round(sampleRate * 0.032);
    let best = null, bestE = -Infinity;
    for (const p of v) {
      const s = Math.round(p.t * sampleRate / 1000 - win / 2);
      if (s < 0 || s + win > samples.length) continue;
      const e = rmsDb(samples.subarray(s, s + win));
      if (e > bestE) { bestE = e; best = s; }
    }
    if (best !== null) rep.formants = formants(samples.subarray(best, best + win), sampleRate).slice(0, 4).map((x) => x.freq);
  }
  return rep;
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.wav': 'audio/wav', '.png': 'image/png', '.json': 'application/json' };

/** Static server for the playground: only files under web/ and src/ are reachable. */
export function serve(port, { quiet = false } = {}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) fail(`invalid port: ${port}`);
  const server = http.createServer((req, res) => {
    let url;
    try { url = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400).end('bad request'); return; }
    if (url === '/') { res.writeHead(302, { location: '/web/' }).end(); return; }
    if (url.endsWith('/')) url += 'index.html';
    const file = path.resolve(ROOT, '.' + url);
    const allowed = [path.join(ROOT, 'web') + path.sep, path.join(ROOT, 'src') + path.sep];
    if (!allowed.some((a) => file.startsWith(a)) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
      return;
    }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
  });
  server.on('error', (e) => fail(e.code === 'EADDRINUSE' ? `port ${port} is already in use (try --port)` : e.message));
  server.listen(port, () => { if (!quiet) process.stdout.write(`Glottis playground: http://localhost:${server.address().port}/\n`); });
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
