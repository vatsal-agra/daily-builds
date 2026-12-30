// Packs the engine and the studio into one offline HTML file.
import fs from 'node:fs';
const here = (p) => new URL(p, import.meta.url), read = (p) => fs.readFileSync(here(p), 'utf8');
const mods = ['sun', 'font', 'sheet', 'places', 'dial', 'lightclock', 'garden', 'wall', 'prove'];
const wrap = (name) => {
  const names = [], src = read(`src/${name}.js`)
    .replace(/^import \{([^}]*)\} from '\.\/(\w+)\.js';$/gm, (_, what, from) => { if (mods.indexOf(from) >= mods.indexOf(name)) throw new Error(`${name} needs ${from} earlier`); return `const {${what}} = Umbra;`; })
    .replace(/^export (const|function|class) (\w+)/gm, (_, k, n) => { names.push(n); return `${k} ${n}`; });
  if (/^(import|export) /m.test(src)) throw new Error(`unhandled import or export in ${name}`);
  if (name === 'lightclock') names.push('CELL', 'COLS', 'ROWS');
  return `// ---- ${name}\n(() => {\n${src}\nObject.assign(Umbra, {${names.join(', ')}});\n})();`;
};
const engine = `'use strict';\nglobalThis.Umbra = {};\n${mods.map(wrap).join('\n')}`, app = read('studio/app.js');
for (const s of [engine, app]) if (/<\/script/i.test(s)) throw new Error('a script contains a closing tag');
const html = read('studio/index.html').replace('/*STYLE*/', () => read('studio/style.css')).replace('/*ENGINE*/', () => engine).replace('/*APP*/', () => app);
fs.writeFileSync(here('umbra.html'), html);
console.log(`umbra.html, ${(html.length / 1024).toFixed(0)} KB`);
