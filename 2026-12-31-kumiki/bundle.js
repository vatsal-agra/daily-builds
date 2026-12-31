// Packs the engine, the examples and the studio into one offline HTML file.
import fs from 'node:fs';
import { parsePuzzle } from './src/puzzle.js';
import { solvePuzzle } from './src/solve.js';
const here = (p) => new URL(p, import.meta.url), read = (p) => fs.readFileSync(here(p), 'utf8');
const mods = ['cells', 'burr', 'puzzle', 'fit', 'apart', 'referee', 'words', 'solve', 'invent', 'shapes', 'carve', 'stage', 'iso', 'workshop'];
const wrap = (name) => {
  const names = [], src = read(`src/${name}.js`)
    .replace(/^import \{([^}]*)\} from '\.\/(\w+)\.js';$/gm, (_, what, from) => { if (mods.indexOf(from) >= mods.indexOf(name)) throw new Error(`${name} needs ${from} earlier`); return `const {${what}} = Kumiki;`; })
    .replace(/^export (const|function|class) (\w+)/gm, (_, k, n) => { names.push(n); return `${k} ${n}`; });
  if (/^(import|export) /m.test(src)) throw new Error(`unhandled import or export in ${name}`);
  return `// ---- ${name}\n(() => {\n${src}\nfor (const [k, v] of Object.entries({${names.join(', ')}})) { if (k in Kumiki) throw new Error('two exports called ' + k); Kumiki[k] = v; }\n})();`;
};
const SHELF = [['classic', 'Six sticks, no gaps. Find the key.'], ['saw-level5', 'Five moves before anything is free.'], ['level9', 'Nine moves. Only one way to build it.'], ['three-level7', 'Only three pieces, seven moves.'], ['heart', 'One key, then each piece frees the next.'], ['duck', 'Six pieces in a chain of locks.'], ['letter-k', 'Four pieces.'], ['soma', '480 ways to build a cube.']].map(([file, note]) => { const text = read(`examples/${file}.txt`); return { text, note, fit: solvePuzzle(parsePuzzle(text), { keep: 1 }).solutions[0].fit }; });
const engine = `'use strict';\nglobalThis.Kumiki = {};\n${mods.map(wrap).join('\n')}\nKumiki.SHELF = ${JSON.stringify(SHELF)};`, app = read('studio/app.js');
for (const s of [engine, app]) if (/<\/script/i.test(s)) throw new Error('a script contains a closing tag');
const html = read('studio/index.html').replace('/*STYLE*/', () => read('studio/style.css')).replace('/*ENGINE*/', () => engine).replace('/*APP*/', () => app);
fs.writeFileSync(here('kumiki.html'), html);
console.log(`kumiki.html, ${(html.length / 1024).toFixed(0)} KB`);
