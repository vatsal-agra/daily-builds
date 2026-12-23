// Bundle the core and the web app into one self-contained dist/belfry.html.
// Every module becomes a function returning its exports, so names cannot collide.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(resolve(root, p), 'utf8');
const done = new Map();
const out = [];

function names(list) {
  return list.split(',').map((s) => s.trim()).filter(Boolean).map((s) => s.split(/\s+as\s+/));
}
function bundle(path) {
  if (done.has(path)) return done.get(path);
  const id = `$${relative(root, path).replace(/[^a-z0-9]/gi, '_')}`;
  done.set(path, id);
  const exported = [];
  let code = readFileSync(path, 'utf8')
    .replace(/^import\s*\{([^}]*)\}\s*from\s*'([^']+)';/gm, (_, list, from) => {
      if (!from.startsWith('.')) throw new Error(`${path}: only local imports can be bundled, not ${from}`);
      const dep = bundle(resolve(dirname(path), from));
      return `const { ${names(list).map(([a, b]) => (b ? `${a}: ${b}` : a)).join(', ')} } = ${dep};`;
    })
    .replace(/^export\s+((?:async\s+)?function\*?|class|const|let)\s+(\w+)/gm, (_, kind, name) => { exported.push(name); return `${kind} ${name}`; })
    .replace(/^export\s*\{([^}]*)\};/gm, (_, list) => { exported.push(...names(list).map((n) => n[0])); return ''; });
  if (/^(import|export)\b/m.test(code)) throw new Error(`${path}: unsupported import or export form`);
  code = code.replace(/<\/script/gi, '<\\/script');
  out.push(`const ${id} = (() => {\n${code}\nreturn { ${exported.join(', ')} };\n})();`);
  return id;
}

bundle(resolve(root, 'web/app.js'));
const library = read('data/library.tsv').split('\n').filter((l) => l && l[0] !== '#')
  .map((l) => l.split('\t').slice(0, 3).join('\t')).join('\n');
if (/<\/script|<!--/i.test(library)) throw new Error('library text would end its script element');
const html = read('web/index.html')
  .replace('/*STYLE*/', () => read('web/style.css'))
  .replace('/*LIBRARY*/', () => library)
  .replace('/*BUNDLE*/', () => out.join('\n'));
mkdirSync(resolve(root, 'dist'), { recursive: true });
writeFileSync(resolve(root, 'dist/belfry.html'), html);
console.log(`dist/belfry.html: ${(html.length / 1e6).toFixed(2)} MB, ${done.size} modules`);
