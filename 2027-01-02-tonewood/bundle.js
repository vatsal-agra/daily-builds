// Packs the engine and the studio into one offline HTML file.
import fs from 'node:fs';
const here = (p) => new URL(p, import.meta.url), read = (p) => fs.readFileSync(here(p), 'utf8');
const mods = ['materials', 'beam', 'solid', 'design', 'tap', 'sound', 'tune', 'make'];
const wrap = (name) => {
  const names = [], src = read(`src/${name}.js`)
    .replace(/^import \{([^}]*)\} from '\.\/(\w+)\.js';$/gm, (_, what, from) => { if (mods.indexOf(from) < 0 || mods.indexOf(from) >= mods.indexOf(name)) throw new Error(`${name} needs ${from} earlier`); return `const {${what}} = Tonewood;`; })
    .replace(/^export (const|function) (\w+)/gm, (_, k, n) => { names.push(n); return `${k} ${n}`; });
  if (/^(import|export) /m.test(src)) throw new Error(`unhandled import or export in ${name}`);
  return `// ---- ${name}\n(() => {\n${src}\nObject.assign(Tonewood, {${names.join(', ')}});\n})();`;
};
// the instrument shown at the start, worked out here by the same engine so that the page opens at once
const { parseNotes, designInstrument } = await import('./src/design.js'), { material } = await import('./src/materials.js'), { pool } = await import('./pool.js');
const first = designInstrument(parseNotes('C4-C7')); first.bars = await pool('./src/design.js', 'refineBar', first.bars.map((b) => [b, first.settings, material(first.settings.material)]));
const ready = JSON.stringify(first, (k, v) => (typeof v === 'number' ? Number(v.toPrecision(10)) : v));
const engine = `'use strict';\nglobalThis.Tonewood = {};\n${mods.map(wrap).join('\n')}\n${read('studio/worker.js')}`, app = `Tonewood.READY = ${ready};\n${read('studio/app.js')}`;
for (const s of [engine, app]) if (/<\/script/i.test(s)) throw new Error('a script contains a closing tag');
const html = read('studio/index.html').replace('/*STYLE*/', () => read('studio/style.css')).replace('/*ENGINE*/', () => engine).replace('/*APP*/', () => app);
fs.writeFileSync(here('tonewood.html'), html);
console.log(`tonewood.html, ${(html.length / 1024).toFixed(0)} KB`);
