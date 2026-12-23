// Compare what Belfry derives from bare notation with the library's own columns.
import { Method } from './method.js';
import { parseNotation, formatNotation } from './notation.js';

const symCode = (s) => (s.palindromic ? 'P' : '') + (s.double ? 'D' : '') + (s.rotational ? 'R' : '');

export function audit(library, { stage = null } = {}) {
  const fields = ['leadHead', 'hunts', 'class', 'little', 'differential', 'code', 'symmetry', 'notation'];
  const result = Object.fromEntries(fields.map((f) => [f, { agree: 0, differ: [] }]));
  let total = 0;
  for (const e of library.entries) {
    if (stage && e.stage !== stage) continue;
    total += 1;
    const m = new Method(e.notation, e.stage);
    const f = m.analyse();
    const pairs = {
      leadHead: [f.leadHead, e.leadHead],
      hunts: [f.hunts.length, e.hunts],
      class: [f.class ?? '', e.class],
      little: [f.little, e.flags.includes('L')],
      differential: [f.differential, e.flags.includes('D')],
      code: [f.code ?? '', e.code],
      symmetry: [symCode(f.symmetry), e.symmetry],
      notation: [joined(parseNotation(formatNotation(m.changes), e.stage)), joined(m.changes)],
    };
    for (const k of fields) {
      const [ours, theirs] = pairs[k];
      if (ours === theirs) result[k].agree += 1;
      else result[k].differ.push({ title: e.title, notation: e.notation, ours, theirs });
    }
  }
  return { total, fields: result };
}
const joined = (cs) => cs.map((c) => c.text).join('.');
