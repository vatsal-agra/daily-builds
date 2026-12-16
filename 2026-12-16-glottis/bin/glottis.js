#!/usr/bin/env node
// Glottis command-line interface.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { speak, transcribe, encodeWav, VOICES, G2P } from '../src/index.js';

const HELP = `glottis — from-scratch text-to-speech

usage:
  glottis say [TEXT] [-o out.wav] [options]     synthesise TEXT (or --file/-f, or stdin)
  glottis phonemes [TEXT] [--json]              show normalised words and their ARPAbet
  glottis voices                                list voice presets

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

function common(values) {
  const opts = { voice: values.voice, seed: values.seed !== undefined ? Number(values.seed) : 1 };
  if (values.rate !== undefined) opts.rate = Number(values.rate);
  if (values.pitch !== undefined) opts.pitch = Number(values.pitch);
  if (values['sample-rate'] !== undefined) opts.sampleRate = Number(values['sample-rate']);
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
        const out = values.out || 'glottis.wav';
        fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
        fs.writeFileSync(out, encodeWav(r.samples, r.sampleRate));
        const words = r.phrases.reduce((a, p) => a + p.words.length, 0);
        process.stdout.write(`wrote ${out}: ${(r.durationMs / 1000).toFixed(2)} s, ${words} words, ${r.segs.length} segments @ ${r.sampleRate} Hz\n`);
        break;
      }
      case 'phonemes': {
        const text = readText(positionals, values);
        const t = transcribe(text, common(values));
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
      default:
        fail(`unknown command "${cmd}" (try: say, phonemes, voices)`);
    }
  } catch (e) {
    fail(e.message);
  }
}

main(process.argv.slice(2));
