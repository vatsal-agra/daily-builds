import { readFileSync } from 'node:fs';
import { Library } from './library.js';

let cached = null;
export function loadLibrary() {
  cached ??= new Library(readFileSync(new URL('../data/library.tsv', import.meta.url), 'utf8'));
  return cached;
}
