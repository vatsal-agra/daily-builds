// Inlines the studio's modules, styles and markup into one HTML file that
// works from disk. Supports exactly the import/export forms this repo uses.
import fs from 'node:fs';
import path from 'node:path';

export function bundle(root) {
  const mods = [], done = new Map();
  const visit = (file) => {
    if (done.has(file)) return done.get(file);
    const id = `m${done.size}`;
    done.set(file, id);
    let src = fs.readFileSync(file, 'utf8');
    src = src.replace(/^import\s*\{([^}]*)\}\s*from\s*'(\.[^']+)';$/gm, (_, names, rel) => {
      const dep = visit(path.resolve(path.dirname(file), rel));
      return `const {${names.replace(/\bas\b/g, ':')}} = ${dep};`;
    });
    const names = [];
    src = src.replace(/^export\s+((?:async\s+)?(?:function\*?|class|const|let))\s+(\w+)/gm, (_, kw, n) => { names.push(n); return `${kw} ${n}`; });
    src = src.replace(/^export\s*\{([^}]*)\};?$/gm, (_, l) => { names.push(...l.split(',').map((x) => x.trim()).filter(Boolean)); return ''; });
    if (/^(import|export)\b/m.test(src)) throw new Error(`Unsupported import/export form in ${file}`);
    mods.push(`const ${id} = (() => {\n${src}\nreturn {${names.join(', ')}};\n})();`);
    return id;
  };
  visit(path.join(root, 'web', 'app.js'));
  const read = (f) => fs.readFileSync(path.join(root, 'web', f), 'utf8');
  const js = `'use strict';\n${mods.join('\n')}`.replaceAll('</script', '<\\/script');
  return read('index.html').replace('/*STYLE*/', () => read('style.css')).replace('/*SCRIPT*/', () => js);
}
