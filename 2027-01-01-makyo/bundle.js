// Packs the engine and the studio into one offline HTML file.
import fs from 'node:fs';
const here = (p) => new URL(p, import.meta.url), read = (p) => fs.readFileSync(here(p), 'utf8');
const mods = ['font', 'picture', 'png', 'grid', 'transport', 'optics', 'design', 'make', 'prove'];
const wrap = (name) => {
  const names = [], src = read(`src/${name}.js`)
    .replace(/^import \{([^}]*)\} from '\.\/(\w+)\.js';$/gm, (_, what, from) => { if (mods.indexOf(from) >= mods.indexOf(name)) throw new Error(`${name} needs ${from} earlier`); return `const {${what}} = Makyo;`; })
    .replace(/^export (const|function|class) (\w+)/gm, (_, k, n) => { names.push(n); return `${k} ${n}`; });
  if (/^(import|export) /m.test(src)) throw new Error(`unhandled import or export in ${name}`);
  if (name === 'make') names.push('expected');
  return `// ---- ${name}\n(() => {\n${src}\nObject.assign(Makyo, {${names.join(', ')}});\n})();`;
};
const engine = `'use strict';\nglobalThis.Makyo = {};\n${mods.map(wrap).join('\n')}\n${read('studio/worker.js')}`, app = read('studio/stage.js') + read('studio/app.js');
for (const s of [engine, app]) if (/<\/script/i.test(s)) throw new Error('a script contains a closing tag');
const html = read('studio/index.html').replace('/*STYLE*/', () => read('studio/style.css')).replace('/*ENGINE*/', () => engine).replace('/*APP*/', () => app);
fs.writeFileSync(here('makyo.html'), html);
console.log(`makyo.html, ${(html.length / 1024).toFixed(0)} KB`);
