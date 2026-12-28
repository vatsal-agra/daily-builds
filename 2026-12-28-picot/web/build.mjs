// Bundles the engine, worker and page into one offline file, studio.html. No tools needed.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)), root = path.dirname(here);
const examples = Object.fromEntries(['bear', 'whale', 'snail', 'mushroom'].map(n => [n[0].toUpperCase() + n.slice(1), fs.readFileSync(path.join(root, 'examples', `${n}.toy`), 'utf8')]));
const virtual = { [path.join(here, 'gallery.js')]: `export const GALLERY = ${JSON.stringify(examples)};\nexport const SAMPLE = ${JSON.stringify(fs.readFileSync(path.join(root, 'examples', 'typo.txt'), 'utf8'))};` };

export function bundle(entry) {
  const done = new Map(), out = [];
  const visit = file => {
    if (done.has(file)) return done.get(file);
    const id = `m${done.size}`; done.set(file, id);
    let src = virtual[file] ?? fs.readFileSync(file, 'utf8'); const names = [];
    src = src.replace(/^import \{([^}]+)\} from '(\.[^']+)';/gm, (_, list, rel) => `const {${list.replace(/ as /g, ': ')}} = ${visit(path.resolve(path.dirname(file), rel))};`);
    src = src.replace(/^export ((?:async )?function|const|class) (\w+)/gm, (_, k, n) => { names.push(n); return `${k} ${n}`; });
    if (/^(import|export) /m.test(src)) throw new Error(`cannot bundle ${file}`);
    out.push(`const ${id} = (() => {\n${src}\nreturn { ${names.join(', ')} };\n})();`);
    return id;
  };
  visit(path.resolve(entry)); return out.join('\n');
}
const safe = s => s.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
const worker = bundle(path.join(here, 'worker.js')), app = bundle(path.join(here, 'app.js'));
const html = fs.readFileSync(path.join(here, 'index.src.html'), 'utf8').replace('/*BUNDLE*/', () => safe(`'use strict';\nconst WORKER_SOURCE = ${JSON.stringify(worker)};\n${app}`));
fs.writeFileSync(path.join(root, 'studio.html'), html); console.log(`studio.html, ${(html.length / 1024).toFixed(0)} kB`);
