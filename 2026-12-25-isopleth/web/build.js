// Bundles the engine, the worker and the page into one offline HTML file. No dependencies.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url)), src = f => readFileSync(join(here, '..', 'src', f), 'utf8');

/** Each module becomes a function returning its exports, so names never collide. */
export function bundle(files) {
  return 'const M={};\n' + files.map(f => {
    const names = []; let s = src(f);
    s = s.replace(/^import \{([^}]*)\} from '\.\/([\w.]+)';$/gm, (_, n, from) => `const {${n.replace(/\bas\b/g, ':')}}=M[${JSON.stringify(from)}];`);
    s = s.replace(/^export \{([^}]*)\};$/gm, (_, n) => { names.push(...n.split(',').map(x => x.trim()).filter(Boolean)); return ''; });
    s = s.replace(/^export (const|function|class) (\w+)/gm, (_, k, n) => { names.push(n); return `${k} ${n}`; });
    if (/^export |^import /m.test(s)) throw new Error(`${f}: unhandled import/export`);
    if (f === 'expr.js') { names.push('variable', 'fn'); }
    return `M[${JSON.stringify(f)}]=(()=>{\n${s}\nreturn {${names.join(',')}};})();`;
  }).join('\n');
}
export const FILES = ['expr.js', 'linalg.js', 'problem.js', 'layout.js', 'derive.js', 'compound.js', 'approx.js', 'read.js', 'ticks.js', 'render.js', 'index.js', 'gallery.js'];
const page = readFileSync(join(here, 'studio.html'), 'utf8'), lib = bundle(FILES).replace(/<\/script/gi, '<\\/script');
const out = page.replace('/*ENGINE*/', () => lib);
writeFileSync(join(here, '..', 'studio.html'), out); console.log(`studio.html ${(out.length / 1024).toFixed(0)} kB`);
