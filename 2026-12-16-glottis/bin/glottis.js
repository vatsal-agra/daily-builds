#!/usr/bin/env node
// Glottis command-line interface.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { speak, transcribe, encodeWav, VOICES, G2P } from '../src/index.js';

const HELP = `glottis — from-scratch text-to-speech

usage:
  glottis say [TEXT] [-o out.wav] [options]     synthesise TEXT (or --file/-f, or stdin)
  glottis phonemes [TEXT] [--json]              show normalised words and their ARPAbet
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
        port: { type: 'string' },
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
      case 'serve':
        serve(values.port === undefined ? 8080 : num('port', values.port, { integer: true }));
        break;
      default:
        fail(`unknown command "${cmd}" (try: say, phonemes, voices, serve)`);
    }
  } catch (e) {
    fail(e.message);
  }
}

// exit quietly when the reader of our stdout goes away (e.g. `glottis phonemes … | head`)
process.stdout.on('error', (e) => { if (e.code === 'EPIPE') process.exit(0); throw e; });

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
