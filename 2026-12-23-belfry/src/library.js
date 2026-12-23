// The method library: names → notation, and notation → name.
import { STAGE_NAMES, RingingError } from './row.js';
import { parseNotation } from './notation.js';
import { Method } from './method.js';

const norm = (s) => s.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const keyOf = (changes) => changes.map((c) => c.text).join('.');

export class Library {
  /** `text` is tab-separated: stage, title, notation, then optional reference columns. */
  constructor(text) {
    this.entries = text.split('\n').filter((l) => l && l[0] !== '#').map((l) => {
      const [stage, title, notation, klass, flags, leadHead, code, symmetry, hunts] = l.split('\t');
      return { stage: +stage, title, notation, class: klass, flags, leadHead, code, symmetry, hunts: +hunts, norm: norm(title) };
    });
    this.byName = new Map(this.entries.map((e) => [e.norm, e]));
    this._byNotation = new Map();
  }

  /** Best matches for free text, exact and prefix matches first, short titles before long. */
  search(query, { stage = null, limit = 20 } = {}) {
    const words = norm(query).split(' ').filter(Boolean);
    const q = words.join(' ');
    const hits = [];
    for (const e of this.entries) {
      if (stage && e.stage !== stage) continue;
      if (!words.every((w) => e.norm.includes(w))) continue;
      hits.push([e.norm === q ? 0 : e.norm.startsWith(`${q} `) ? 1 : e.norm.startsWith(q) ? 2 : 3, e]);
    }
    return hits.sort((a, b) => a[0] - b[0] || a[1].title.length - b[1].title.length || a[1].stage - b[1].stage)
      .slice(0, limit).map((h) => h[1]);
  }

  /** Name of a method with exactly these changes, if it has one. */
  nameOf(changes) {
    const stage = changes[0].perm.length;
    if (!this._byNotation.has(stage)) {
      const m = new Map();
      for (const e of this.entries) if (e.stage === stage) m.set(keyOf(parseNotation(e.notation, stage)), e.title);
      this._byNotation.set(stage, m);
    }
    return this._byNotation.get(stage).get(keyOf(changes)) ?? null;
  }

  /**
   * A method from whatever the user typed: a full title, an unambiguous part of one,
   * or raw place notation written "6:-16-16-16,12".
   */
  resolve(text, stage = null) {
    const raw = text.trim();
    const m = raw.match(/^(\d+)\s*:\s*(.+)$/);
    if (m) {
      const method = new Method(m[2], +m[1]);
      method.title = this.nameOf(method.changes);
      return method;
    }
    const exact = this.byName.get(norm(raw));
    if (exact && (!stage || exact.stage === stage)) return new Method(exact.notation, exact.stage, exact.title);
    const hits = norm(raw) ? this.search(raw, { stage, limit: 6 }) : [];
    if (!hits.length) {
      throw new RingingError(`no method called "${raw}"${stage ? ` on ${stage} bells` : ''}. Try "belfry search ${raw.split(' ')[0]}", or give place notation as "6:-16-16-16,12"`);
    }
    if (hits.length > 1) {
      const names = hits.map((h) => h.title);
      // Accept "cambridge minor" for "Cambridge Surprise Minor" when it is the plain reading.
      const words = norm(raw).split(' ');
      const tight = this.search(raw, { stage, limit: 1000 }).filter((e) => {
        const extra = e.norm.split(' ').filter((w) => !words.includes(w));
        return extra.every((w) => (stage && w === STAGE_NAMES[stage]?.toLowerCase()) || ['surprise', 'bob', 'delight', 'treble', 'place'].includes(w))
          && words.every((w) => e.norm.split(' ').includes(w));
      });
      const pref = ['surprise', 'bob', 'treble bob', 'delight', 'place'];
      const stages = new Set(tight.map((e) => e.stage));
      if (tight.length && stages.size === 1) {
        const rank = (e) => {
          const x = e.norm.split(' ').filter((w) => !words.includes(w) && w !== STAGE_NAMES[e.stage]?.toLowerCase()).join(' ');
          return x === '' ? -1 : (pref.indexOf(x) + 99) % 99;
        };
        tight.sort((a, b) => rank(a) - rank(b));
        return new Method(tight[0].notation, tight[0].stage, tight[0].title);
      }
      throw new RingingError(`"${raw}" could be: ${names.join('; ')}${hits.length === 6 ? '; ...' : ''}. Add the stage (${Object.values(STAGE_NAMES).slice(2, 6).join(', ')}...) or more of the name`);
    }
    return new Method(hits[0].notation, hits[0].stage, hits[0].title);
  }
}
