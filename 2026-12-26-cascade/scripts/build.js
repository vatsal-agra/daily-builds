// Bundle the engine and the studio into one offline HTML file.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const done = new Set(); const names = new Map(); let js = '';
function add(file) {
  if (done.has(file)) return; done.add(file);
  const src = fs.readFileSync(file, 'utf8');
  for (const m of src.matchAll(/^import .*? from '(\.[^']+)';$/gm)) add(path.resolve(path.dirname(file), m[1]));
  const body = src.replace(/^import .*? from '\.[^']+';$/gm, '').replace(/^export (?=(async )?(function|const|class|let))/gm, '');
  // Everything shares one scope, so top-level names must be unique.
  for (const m of body.matchAll(/^(?:async )?(?:function|const|class|let) (?:\{([^}]*)\}|([\w$]+))/gm)) {
    for (const n of (m[1] ?? m[2]).split(',').map((q) => q.trim())) {
      if (names.has(n)) throw new Error(`"${n}" is defined in both ${names.get(n)} and ${path.basename(file)}`);
      names.set(n, path.basename(file));
    }
  }
  js += `// ${path.basename(file)}\n${body}\n`;
}
add(path.join(root, 'web/app.js'));
if (js.includes('</script')) throw new Error('A script tag inside the code would end the page early.');
const css = fs.readFileSync(path.join(root, 'web/style.css'), 'utf8');
const html = fs.readFileSync(path.join(root, 'web/index.html'), 'utf8')
  .replace('<link rel="stylesheet" href="style.css">', () => `<style>\n${css}</style>`)
  .replace('<script type="module" src="app.js"></script>', () => `<script type="module">\n${js}</script>`);
fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
fs.writeFileSync(path.join(root, 'dist/cascade.html'), html);
console.log(`dist/cascade.html ${Math.round(html.length / 1024)} KB`);
