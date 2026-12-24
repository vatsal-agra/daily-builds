// Bundles the engine and the studio into one offline HTML file. Each module becomes a function scope.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = f => readFileSync(join(root, f), 'utf8');
const ORDER = ['draft', 'wif', 'library', 'structure', 'fit', 'colour', 'image', 'project', 'census', 'render'];

function wrap(name) {
  const names = [];
  let s = read(`src/${name}.js`).replace(/^import \{([^}]+)\} from '\.\/([\w]+)\.js';$/gm, (_, list, from) => {
    if (!ORDER.includes(from) || ORDER.indexOf(from) >= ORDER.indexOf(name)) throw new Error(`${name} imports ${from} out of order`);
    return `const {${list}} = $${from};`;
  });
  s = s.replace(/^export (async function|function|const|class) ([\w$]+)/gm, (_, kind, id) => { names.push(id); return `${kind} ${id}`; });
  if (/^(import|export)\b/m.test(s)) throw new Error(`unhandled import or export in ${name}`);
  return `const $${name} = (() => {\n${s}\nreturn { ${names.join(', ')} };\n})();`;
}
const engine = `${ORDER.map(wrap).join('\n')}\nconst Heddle = Object.assign({}, ${ORDER.map(n => '$' + n).join(', ')});`;
if (/<\/script/i.test(engine)) throw new Error('the engine contains a closing script tag');
const put = (html, mark, text) => { if (!html.includes(mark)) throw new Error(`no ${mark}`); return html.split(mark).join(text); };
let html = read('web/index.html');
html = put(html, '/*STYLE*/', read('web/style.css'));
html = put(html, '/*ENGINE*/', engine);
html = put(html, '/*APP*/', read('web/app.js'));
mkdirSync(join(root, 'dist'), { recursive: true });
writeFileSync(join(root, 'dist/heddle.html'), html);
console.log(`dist/heddle.html, ${Math.round(html.length / 1024)} KB`);
