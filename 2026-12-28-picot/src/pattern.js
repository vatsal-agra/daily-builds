// Reads written crochet patterns worked in the round, and checks their arithmetic.
//
// Model: { title, gauge, colors, pieces: [{ name, make, rounds, closed, start, notes }] }
// A round, once expanded, is a list of ops { t, into, out, h, color, line }:
// one op uses `into` stitches of the round below and makes `out` new ones.

export const STITCH = {
  sc: { h: 1 }, hdc: { h: 1.5 }, dc: { h: 2 }, tr: { h: 3 },
};
const UK = { dc: 'sc', htr: 'hdc', tr: 'dc', dtr: 'tr' };
const MAX_STITCHES = 2000, MAX_ROUNDS = 400;

export class PatternError extends Error {
  constructor(msg, at = null) { super(msg); this.at = at; }
}

// ---------------------------------------------------------------- tokens

function tokenise(src) {
  const out = [];
  const re = /\s+|(\d+)(?:st|nd|rd|th)?(?![a-z0-9])|(\d+)(?=[a-z])|([a-z][a-z0-9]*(?:'s)?)|([()[\]{}*,;:.=+&/-])/gy;
  let m;
  re.lastIndex = 0;
  src = src.replace(/(^|[^a-z])x(?=\d)/g, (m, a) => `${a}*`)                       // "x6"
    .replace(/\b(one|two|three|four|five|six|seven|eight|nine)(?= (times|more times)\b)/g, m => String(['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'].indexOf(m) + 1).padEnd(m.length));
  while (re.lastIndex < src.length) {
    const at = re.lastIndex;
    m = re.exec(src);
    if (!m) throw new PatternError(`did not expect "${String.fromCodePoint(src.codePointAt(at))}"`, at);
    if (m[1] || m[2]) out.push({ k: 'n', v: +(m[1] || m[2]), at });
    else if (m[3]) out.push({ k: 'w', v: m[3], at });
    else if (m[4]) out.push({ k: 'p', v: m[4], at });
  }
  return out;
}

// Same length in and out, so error positions still point into the source line.
const normalise = s => s.toLowerCase().replace(/×/g, 'x').replace(/[–—−]/g, '-').replace(/[‘’]/g, "'")
  .replace(/\u00a0/g, ' ');

// ---------------------------------------------------------------- one round

const OPEN = { '(': ')', '[': ']', '{': '}' };
const COUNT_TAIL = /(?:[([{<]\s*(\d+)\s*(?:sc|sts?|stitches|total)?\s*[)\]}>]|(?:=|-|:)\s*(\d+)\s*(?:sc|sts?|stitches|total)?|[.,;]\s*(\d+)\s*(?:sts?|stitches))\s*\.?\s*$/;

class RoundParser {
  constructor(body, terms) {
    this.src = body; this.terms = terms;
    this.toks = tokenise(body); this.i = 0;
  }
  peek(o = 0) { return this.toks[this.i + o]; }
  is(v, o = 0) { const t = this.peek(o); return !!t && t.v === v; }
  num(o = 0) { const t = this.peek(o); return t && t.k === 'n' ? t.v : null; }
  eat(...words) {
    for (let j = 0; j < words.length; j++) if (!this.is(words[j], j)) return false;
    this.i += words.length; return true;
  }
  any(...options) { return options.some(o => this.eat(...o.split(' '))); }
  fail(msg, tok = this.peek()) {
    throw new PatternError(msg, tok ? tok.at : this.src.length);
  }

  parse() {
    let items = this.list(null);
    // "4 sc, inc, repeat around": with no "*", the whole round is what repeats
    const last = items.at(-1);
    if (last?.k === 'rep' && items.length > 1 && !items.slice(0, -1).some(x => x.k === 'rep')) items = [{ k: 'grp', items: items.slice(0, -1), n: last.n ?? 1, fill: !!last.fill, at: last.at }];
    if (this.i < this.toks.length) this.fail(`did not expect "${this.peek().v}"`);
    if (!items.length) this.fail('this round has no stitches in it');
    return items;
  }

  list(end) {
    const items = [];
    for (;;) {
      while (this.any(',', ';', '.', 'then', 'and', '&', '+', ':')) { /* separators */ }
      const t = this.peek();
      if (!t || (end && t.v === end)) return items;
      if (end === '*' && t.v === '*') return items;
      const it = this.item();
      if (it) items.push(it);
    }
  }

  times() { // "x 6", "* 6", "6 times", "6x", "around", "repeat 6 times", "to end"
    this.any(',', ';');
    let rep = false;
    if (this.any('repeat', 'rep')) {
      rep = true;
      this.any('from * to *', 'from *', 'from', 'this', 'between *');
      this.any('to', 'for');
    }
    if (this.any('around', 'to end of round', 'to end of rnd', 'to the end', 'to end', 'until end', 'across', 'all around', 'all the way around')) return { fill: true };
    if ((this.is('x') || this.is('*')) && this.num(1) !== null) {
      const n = this.num(1); this.i += 2; this.any('times'); return { n };
    }
    const n = this.num();
    if (n !== null && this.is('more', 1) && this.is('times', 2)) { this.i += 3; return { n: n + 1 }; }
    if (n !== null && (this.is('times', 1) || this.is('time', 1))) { this.i += 2; return { n }; }
    if (n !== null && this.is('x', 1)) { this.i += 2; return { n }; }
    if (this.any('twice')) return { n: 2 };
    if (rep) {
      if (n !== null) { this.i++; return { n }; }
      return { fill: true };
    }
    return null;
  }

  item() {
    const t = this.peek();
    if (t.k === 'p' && OPEN[t.v]) {
      this.i++;
      const items = this.list(OPEN[t.v]);
      if (!this.eat(OPEN[t.v])) this.fail(`"${t.v}" is never closed`, t);
      if (!items.length) this.fail('nothing inside these brackets', t);
      // "(sc, inc) in next st": several stitches in one
      if (this.is('in') && items.every(x => x.k === 'st' && !x.fill)) {
        const p = this.place();
        if (p) {
          const out = items.reduce((a, x) => a + x.n * x.out, 0);
          const h = Math.max(...items.map(x => x.h));
          return this.finish({ k: 'st', t: 'shell', into: 1, out, h, n: p.n ?? 1, fill: p.fill, at: t.at });
        }
      }
      const r = this.times();
      return { k: 'grp', items, n: r?.n ?? 1, fill: !!r?.fill, at: t.at };
    }
    if (t.v === '*') {
      this.i++;
      const outer = this.star; this.star = true;
      const items = this.list('*');
      this.star = outer;
      if (!items.length) this.fail('nothing after this "*"', t);
      // either "*a, b* x 6" or "*a, b; rep from * around" (the list stops at the * in "from *")
      const last = items[items.length - 1];
      if (last && last.k === 'rep') { items.pop(); return { k: 'grp', items, n: last.n ?? 1, fill: !!last.fill, at: t.at }; }
      if (!this.eat('*')) this.fail('this "*" starts a repeat that never says how often', t);
      const r = this.times();
      if (!r) this.fail('how many times is this repeated?', t);
      return { k: 'grp', items, n: r.n ?? 1, fill: !!r.fill, at: t.at };
    }
    if ((this.is('repeat') || this.is('rep')) && /^(r|rd|rnd|round)$/.test(this.peek(1)?.v ?? '')) this.fail('"repeat round" is not followed; write the round out again', t);
    if (t.v === 'rep' || t.v === 'repeat') {
      const r = this.times();
      return { k: 'rep', ...r, at: t.at };
    }
    if (this.any('change to', 'switch to', 'change color to', 'change colour to', 'with', 'using')) {
      const c = this.peek();
      if (!c || c.k !== 'w') this.fail('which colour?');
      this.i++;
      return { k: 'color', color: c.v, at: t.at };
    }
    // working notes that do not change the count
    if (this.any('join with a sl st', 'join with sl st', 'join with ss', 'join with slst', 'sl st to join', 'slst to join',
      'ss to join', 'sl st in first st', 'sl st to first st', 'sl st into first st', 'sl st in first sc', 'sl st to first sc', 'join')) {
      this.any('to first st', 'to first sc', 'in first st', 'in first sc', 'to the first st', 'in the first st'); return null;
    }
    if (this.is('ch') && this.num(1) === 1) { this.i += 2; return null; }
    if (this.any('work even', 'work evenly')) { this.any('around'); return { k: 'st', t: 'sc', into: 1, out: 1, h: 1, n: 1, fill: true, at: t.at }; }
    if (this.any('turn')) this.fail('rows worked back and forth ("turn") are not supported, only rounds', t);
    if (this.any('ch', 'chain')) this.fail('chain spaces are not supported inside a round', t);
    if (this.any('sl', 'ss', 'slst')) this.fail('slip stitches inside a round are not supported', t);
    if (this.any('skip', 'sk', 'miss')) {
      this.any('next', 'the next'); const n = this.num(); if (n !== null) this.i++;
      this.any('sts', 'st', 'stitches', 'stitch');
      return { k: 'skip', n: n ?? 1, at: t.at };
    }
    const loop = this.loop();
    if (loop) this.any(',', ':');
    if (loop && !this.peek()) this.fail('no stitch named after this');
    let n = null;
    if (this.num() !== null) { n = this.num(); this.i++; }
    if (this.is('x') && n !== null) this.i++;            // "6x sc"
    const st = this.stitch();
    if (!st) this.fail(n === null ? `"${this.peek()?.v ?? 'end of round'}" is not a stitch I know` : `${n} of what?`, this.peek() ?? t);
    st.at = t.at; if (loop) st.line = loop;
    if (n !== null) { st.n = n; st.counted = true; }
    return this.finish(st);
  }

  loop() {
    if (this.any('in blo', 'in the blo', 'blo', 'in back loop only', 'in back loops only', 'in bl', 'working in blo', 'working in back loops only')) return 'blo';
    if (this.any('in flo', 'in the flo', 'flo', 'in front loop only', 'in front loops only', 'in fl', 'working in flo', 'working in front loops only')) return 'flo';
    return null;
  }

  base() { // a plain stitch name
    const t = this.peek();
    if (!t || t.k !== 'w') return null;
    let v = t.v;
    if (v === 'single' && this.is('crochet', 1)) { this.i += 2; return 'sc'; }
    if (v === 'half' && this.is('double', 1) && this.is('crochet', 2)) { this.i += 3; return this.terms === 'uk' ? 'hdc' : 'hdc'; }
    if (v === 'double' && this.is('crochet', 1)) { this.i += 2; return this.terms === 'uk' ? 'sc' : 'dc'; }
    if (v === 'treble' && this.is('crochet', 1)) { this.i += 2; return this.terms === 'uk' ? 'dc' : 'tr'; }
    v = v.replace(/s$/, '');
    if (this.terms === 'uk') {
      if (v === 'sc') this.fail('"sc" is a US term, but this pattern says it uses UK terms');
      if (UK[v]) { this.i++; return UK[v]; }
      return null;
    }
    if (v === 'htr' || v === 'dtr') this.fail(`"${v}" is a UK term; add a line "terms: UK" if the pattern is British`);
    if (STITCH[v]) { this.i++; return v; }
    return null;
  }

  stitch() {
    const t = this.peek();
    if (!t || t.k !== 'w') return null;
    const mk = (type, into, out, s = 'sc') => ({ k: 'st', t: type, into, out, h: STITCH[s].h, n: 1 });
    if (this.any('invdec', 'inv dec', 'invisible decrease', 'invisible dec', 'decrease', 'decreases', 'dec', 'decs')) return mk('dec', 2, 1);
    if (this.any('increase', 'increases', 'inc', 'incs')) return mk('inc', 1, 2);
    let m = /^([a-z]+)(\d)tog$/.exec(t.v);
    if (m) {
      const b = this.terms === 'uk' ? UK[m[1]] : STITCH[m[1]] ? m[1] : null;
      if (!b) this.fail(`"${t.v}" is not a stitch I know`);
      if (+m[2] < 2) this.fail(`"${t.v}" joins fewer than two stitches`);
      this.i++; return mk('dec', +m[2], 1, b);
    }
    const b = this.base();
    if (!b) return null;
    if (this.is('next') && this.num(1) !== null && (this.is('together', 3) || this.is('tog', 3))) {
      const k = this.num(1); this.i += 4;
      if (k < 2) this.fail('needs at least two stitches to work together');
      return mk('dec', k, 1, b);
    }
    if (this.num() === 2 && this.any('2 tog', '2 together')) return mk('dec', 2, 1, b);
    if (this.is('inc')) { this.i++; return mk('inc', 1, 2, b); }
    if (this.is('dec')) { this.i++; return mk('dec', 2, 1, b); }
    return mk(b, 1, 1, b);
  }

  place() { // "in next 3 sts", "in each st around", "in magic ring", "in same st"
    const save = this.i;
    if (!this.any('into', 'in', 'on')) return null;
    this.any('a', 'the');
    if (this.any('magic ring', 'magic circle', 'magic loop', 'mr', 'mc', 'ring', 'adjustable ring', 'circle')) return { ring: true };
    if ((this.num() === 2) && (this.is('ch', 1) || this.is('chain', 1))) {
      this.i += 2; this.any('from hook', 'from the hook'); return { ring: true };
    }
    if (this.any('same st', 'same stitch', 'same')) { if (this.i <= 8 && this.toks[0].v === 'ch') return { n: 1, next: true }; this.fail('write stitches worked in one place together, for example "2 sc in next st"', this.peek(-1)); }
    if (this.any('blo', 'flo')) {
      const line = this.toks[this.i - 1].v;
      if (this.is('of')) { this.toks[this.i].v = 'in'; }                              // "in blo of each st"
      return { line };
    }
    if (this.any('rest', 'remaining sts', 'remaining st', 'remaining stitches', 'each remaining st', 'each remaining stitch', 'each remaining sc', 'each of the remaining sts', 'the rest', 'rem sts')) { this.any('around', 'of the round', 'of round'); return { fill: true }; }
    if (this.any('back loops only', 'back loop only')) return { line: 'blo' };
    if (this.any('front loops only', 'front loop only')) return { line: 'flo' };
    if (this.any('each st around', 'each stitch around', 'each sc around', 'every st around', 'every stitch around', 'every st', 'each around',
      'all sts', 'all sts around', 'all stitches', 'each st', 'each stitch', 'each sc')) { this.any('around'); return { fill: true }; }
    const each = this.any('each of the', 'each of', 'each');
    if (this.any('next', 'following', 'first', 'last')) {
      let n = this.num(); if (n !== null) this.i++;
      this.any('sts', 'st', 'stitches', 'stitch', 'sc', 'scs');
      return { n: n ?? 1, next: true, each };
    }
    const n = this.num();
    if (n !== null) { this.i++; this.any('sts', 'st', 'stitches', 'stitch', 'sc'); return { n, next: true }; }
    this.i = save; return null;
  }

  finish(st) {
    for (;;) {
      if (this.is('in') || this.is('into') || this.is('on')) {
        const p = this.place();
        if (!p) this.fail('in what?');
        if (p.line) { st.line = p.line; continue; }
        if (p.ring) { st.ring = true; continue; }
        // "2 sc in next 3 sts" puts 2 in each; "5 sc in next 5 sts" puts one in each
        if (st.t in STITCH && st.counted) {
          if (p.fill || p.n === 1) { if (st.n > 1) { st.out = st.n; st.t = 'inc'; } st.n = p.n ?? 1; }
          else if (st.n !== p.n || p.each) { st.out = st.n; if (st.n > 1) st.t = 'inc'; st.n = p.n; }
        } else if (p.n > 1 || !st.counted) {
          const n = st.t === 'dec' ? p.n / st.into : p.n;
          if (!p.fill && (n !== Math.floor(n))) this.fail(`${p.n} stitches cannot be used up by decreases of ${st.into}`);
          if (!p.fill) st.n = st.t === 'dec' && p.n === 1 ? 1 : n;
        }
        if (p.fill) { st.fill = true; }
        continue;
      }
      if (this.is('next') && this.num(1) !== null) { st.n = this.num(1); this.i += 2; this.any('sts', 'st', 'stitches'); continue; }
      if (this.any('around', 'evenly around', 'all around', 'to end', 'all the way around')) { st.fill = true; continue; }
      if ((this.is('x') || (this.is('*') && !this.star)) && this.num(1) !== null) { st.n *= this.num(1); this.i += 2; this.any('times'); continue; }
      if (this.num() !== null && (this.is('times', 1) || this.is('x', 1))) { st.n *= this.num(); this.i += 2; continue; }
      const nx = this.peek(1);
      if (this.num() !== null && !st.counted && (!nx || (nx.k === 'p' && nx.v !== '('))) { st.n = this.num(); st.counted = true; this.i++; continue; } // "sc 5"
      if (this.any('sts', 'st', 'stitches', 'evenly', 'total')) continue;
      return st;
    }
  }
}

const size = items => {
  let into = 0, out = 0, fills = 0;
  for (const it of items) {
    if (it.k === 'color' || it.k === 'rep') continue;
    if (it.k === 'skip') { into += it.n; continue; }
    const s = it.k === 'grp' ? size(it.items) : { into: it.into, out: it.out, fills: 0 };
    if (s.fills) throw new PatternError('"around" inside a repeat has no clear meaning', it.at);
    if (it.fill) { fills++; continue; }
    into += it.n * s.into; out += it.n * s.out;
  }
  return { into, out, fills };
};

/** Turn a parsed round into ops. `prev` is the count of the round below (null for the first). */
function expand(items, prev, color) {
  const ops = [], need = size(items);
  if (need.fills > 1) throw new PatternError('two parts of this round both say "around"');
  const emit = list => {
    for (const it of list) {
      if (it.k === 'color') { color = it.color; continue; }
      if (it.k === 'rep') throw new PatternError('"repeat" without a "*" to repeat from', it.at);
      if (it.k === 'skip') { for (let i = 0; i < it.n; i++) ops.push({ t: 'skip', into: 1, out: 0, h: 0, color }); continue; }
      let n = it.n;
      if (it.fill) {
        const u = it.k === 'grp' ? size(it.items).into : it.into;
        const left = prev - need.into;
        if (prev === null) throw new PatternError('the first round has nothing to go "around"; say how many stitches', it.at);
        if (left < 0) throw new PatternError(`this round already needs ${need.into} stitches but only ${prev} are there`, it.at);
        if (u === 0 || left % u) throw new PatternError(`"around" does not come out even: ${left} stitches, ${u} per repeat, ${left % u} left over`, it.at);
        n = left / u;
      }
      for (let i = 0; i < n; i++) {
        if (it.k === 'grp') emit(it.items);
        else ops.push({ t: it.t, into: it.into, out: it.out, h: it.h, color, ...(it.line ? { line: it.line } : {}) });
        if (ops.length > MAX_STITCHES) throw new PatternError(`more than ${MAX_STITCHES} stitches in one round`);
      }
    }
  };
  emit(items);
  return { ops, color, ring: hasRing(items) };
}
const hasRing = items => items.some(i => i.ring || (i.k === 'grp' && hasRing(i.items)));

function readBody(body, prev, terms, color) {
  let src = body, stated = null, statedAt = null;
  const m = COUNT_TAIL.exec(src);
  if (m && m.index > 0) {
    stated = +(m[1] ?? m[2] ?? m[3]); src = src.slice(0, m.index); statedAt = m.index;
  }
  const r = expand(new RoundParser(src, terms).parse(), prev, color);
  let into = 0, out = 0;
  for (const o of r.ops) { into += o.into; out += o.out; }
  return { ...r, into, out, stated, statedAt };
}

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : (/ch$/.test(w) ? 'es' : 's')}`;

/** Single-number edits that make a round consistent. */
function suggest(body, prev, terms, color, nextBody) {
  const nums = [...body.matchAll(/\d+/g)].filter(m => !/[a-z]/.test(body[m.index - 1] ?? '') && !/^(st|nd|rd|th|tog)/.test(body.slice(m.index + m[0].length)));
  const found = [];
  const isStated = i => { const c = COUNT_TAIL.exec(body); return c && nums[i].index >= c.index; };
  for (let i = 0; i < nums.length; i++) {
    const m = nums[i], old = +m[0];
    const top = Math.max(60, prev ? prev * 2 + 8 : 60);
    for (let v = 1; v <= top; v++) {
      if (v === old) continue;
      const alt = body.slice(0, m.index) + v + body.slice(m.index + m[0].length);
      try {
        const r = readBody(alt, prev, terms, color);
        if (prev !== null && r.into !== prev) continue;
        if (r.stated !== null && r.stated !== r.out) continue;
        let score = Math.abs(v - old) + (isStated(i) ? 0.5 : 0);
        if (nextBody) {
          try { if (readBody(nextBody, r.out, terms, color).into === r.out) score -= 1000; } catch { /* the next round disagrees */ }
        }
        found.push({ text: alt.trim(), from: old, to: v, score, stated: isStated(i) });
      } catch { /* not a valid edit */ }
    }
  }
  found.sort((a, b) => a.score - b.score);
  const best = found.length && found[0].score < 0 ? found.filter(f => f.score < 0) : found;
  return best.slice(0, 3);
}

// ---------------------------------------------------------------- whole pattern

const ROUND = /^\s*(?:r|rd|rnd|rnds|rds|round|rounds)\.?\s*(\d+)(?:\s*(?:-|to|through|thru)\s*(?:r|rd|rnd|round)?\.?\s*(\d+))?\s*(?:\(\s*\d+\s*(?:rounds?|rnds?)\s*\))?\s*[:.)=-]?\s+(.*)$/;
const ROW = /^\s*rows?\s*\d+/;

const cleanName = s => s.replace(/^[\s=#*_-]+|[\s=#*_:-]+$/g, '');

export function parsePattern(text) {
  if (typeof text !== 'string') throw new TypeError('pattern text must be a string');
  const pat = { title: '', gauge: null, terms: 'us', colors: {}, pieces: [], problems: [], notes: [] };
  const lines = text.split(/\r?\n/);
  let piece = null, color = null, heading = null, headOpts = {}, prev = null, chain = null, broken = false;
  const problem = (line, msg, extra = {}) => pat.problems.push({ line: line + 1, level: 'error', msg, ...extra });
  const warn = (line, msg, extra = {}) => pat.problems.push({ line: line + 1, level: 'warning', msg, ...extra });
  if (/^\s*(?:terms?|terminology)\s*[:=]?\s*(?:uk|british)\b|\buk terms\b|\buk terminology\b/im.test(text)) pat.terms = 'uk';

  const bodies = lines.map(l => { const m = ROUND.exec(normalise(l)); return m ? m[3] : null; });
  const nextBody = i => { for (let j = i + 1; j < lines.length && j < i + 6; j++) if (bodies[j] !== null) return bodies[j]; return null; };

  const newPiece = (ln) => {
    piece = { name: heading || (pat.pieces.length ? `Piece ${pat.pieces.length + 1}` : pat.title || 'Piece'), make: headOpts.make ?? 1, color: headOpts.color ?? null, rounds: [], start: chain ? 'chain' : 'ring', closed: null, line: ln + 1 };
    color = piece.color; prev = chain; chain = null; heading = null; headOpts = {}; broken = false;
    pat.pieces.push(piece);
  };

  for (let ln = 0; ln < lines.length; ln++) {
    const raw = lines[ln], low = normalise(raw);
    if (!raw.trim()) continue;
    let m;
    if ((m = /^\s*gauge\s*[:=]\s*([\d.]+)\s*(?:mm)?\s*x\s*([\d.]+)\s*mm/.exec(low))) {
      const w = +m[1], h = +m[2];
      if (w >= 0.5 && w <= 100 && h >= 0.5 && h <= 100) pat.gauge = { w, h };
      else warn(ln, 'gauge ignored: a stitch should measure between 0.5 and 100 mm');
      continue;
    }
    if ((m = /^\s*colou?r\s+([a-z][a-z0-9]*)\s*[:=]?\s*(#[0-9a-f]{6})\b/.exec(low))) { pat.colors[m[1]] = m[2]; continue; }
    if ((m = ROUND.exec(low))) {
      const a = +m[1], b = m[2] ? +m[2] : a;
      let body = m[3]; const off = low.length - m[3].length;
      if (!piece || (a === 1 && piece.rounds.length)) newPiece(ln);
      if (b < a || b - a > MAX_ROUNDS || piece.rounds.length + b - a + 1 > MAX_ROUNDS) { problem(ln, b < a ? `rounds ${a} to ${b} run backwards` : `too many rounds (limit ${MAX_ROUNDS})`); continue; }
      const expected = (piece.rounds.at(-1)?.n ?? 0) + 1;
      if (a !== expected && !broken) warn(ln, a > expected ? `round ${expected}${a - expected > 1 ? ` to ${a - 1}` : ''} is missing` : `round ${a} appears again`);
      for (let n = a; n <= b; n++) {
        let r;
        try {
          r = readBody(body, prev, pat.terms, color);
        } catch (e) {
          if (!(e instanceof PatternError)) throw e;
          const fixes = prev === null && !piece.rounds.length ? [] : suggest(body, prev, pat.terms, color, nextBody(ln));
          problem(ln, `R${n}: ${e.message}`, { col: e.at === null ? null : off + e.at + 1, round: n, piece: piece.name, fixes });
          // carry on with the stated count, so one bad round is one report
          const c = COUNT_TAIL.exec(body);
          prev = c ? +(c[1] ?? c[2] ?? c[3]) : null; broken = true;
          piece.rounds.push({ n, ops: null, into: null, out: prev, line: ln + 1, text: raw.trim() });
          break;
        }
        const first = !piece.rounds.length;
        if (first && prev === null) r.into = null;
        if (first && prev !== null && r.ring) { problem(ln, `R${n}: a magic ring cannot be worked into a chain`); }
        if (first && piece.start === 'ring' && r.ops.some(o => o.t === 'dec' || o.t === 'skip')) problem(ln, `R${n}: a decrease has nothing to join in the first round`);
        if (!first && r.ring) problem(ln, `R${n}: a magic ring can only be the first round`);
        const where = { round: n, piece: piece.name };
        if (r.out === 0) { problem(ln, `R${n}: makes no stitches`, where); }
        let bad = false;
        if (prev !== null && r.into !== null && r.into !== prev) {
          bad = true;
          const d = r.into - prev;
          problem(ln, `R${n}: uses ${plural(r.into, 'stitch')} but the round below has ${prev} (${plural(Math.abs(d), 'stitch')} ${d > 0 ? 'too many' : 'left over'})`,
            { ...where, fixes: suggest(body, prev, pat.terms, color, nextBody(ln)) });
        } else if (r.stated !== null && r.stated !== r.out) {
          bad = true;
          problem(ln, `R${n}: makes ${plural(r.out, 'stitch')}, not ${r.stated} as written`,
            { ...where, fixes: suggest(body, prev, pat.terms, color, nextBody(ln)) });
        }
        piece.rounds.push({ n, ops: bad ? null : r.ops, into: r.into, out: r.out, line: ln + 1, text: raw.trim() });
        prev = bad && r.stated !== null ? r.stated : r.out;
        color = r.color;
        if (bad) break;
      }
      continue;
    }
    if (ROW.test(low)) { problem(ln, 'flat rows are not supported, only pieces worked in rounds'); continue; }
    if ((m = /^\s*(?:ch|chain)\s+(\d+)\b.*\b(?:join|ring|sl st|ss)\b/.exec(low))) {
      chain = +m[1]; if (piece && !piece.rounds.length) piece = null;
      if (chain < 3 || chain > MAX_STITCHES) { problem(ln, 'a chain ring needs 3 or more chains'); chain = null; }
      continue;
    }
    if ((m = /^\s*(?:change|switch) to ([a-z][a-z0-9]*)\s*\.?\s*$/.exec(low))) { if (piece && piece.rounds.length) color = m[1]; else headOpts.color = m[1]; continue; }
    if (piece && piece.rounds.length) {
      if (/(close|sew|weave|pull)[^.]*\b(hole|closed|shut|tight|opening|remaining|front loops)\b|\bclose(d)? (off|up)\b/.test(low) && !/(leave|do not|don't)[^.]*(open|close)/.test(low)) piece.closed = true;
      if (/leave[^.]*\bopen\b|(do not|don't) close|leave a[^.]*tail[^.]*(sew|attach)/.test(low) && piece.closed === null) piece.closed = false;
    }
    // Anything else is prose; a short line without a full stop may name the next piece.
    const head = /^\s*(={2,}|#{1,})\s*(.+?)\s*=*\s*$/.exec(raw);
    const label = head ? head[2] : raw.trim();
    if (head || (label.length <= 60 && !/[.!?]$/.test(label) && /[a-z]/i.test(label) && !/\d+\s*mm|\bhook\b|\byarn\b|^(fasten|stuff|sew|note|terms|materials|abbreviations|change|join|place|insert|leave|cut)\b/i.test(label))) {
      const opts = {}, mk = /\(?\s*make\s+(\d+|two|both)\s*\)?|\bx\s*(\d+)\b/i.exec(normalise(label));
      if (mk) opts.make = Math.min(50, Math.max(1, +(mk[1] ?? mk[2]) || 2));
      const col = /\bin ([a-z][a-z0-9]*)\s*$/i.exec(label.replace(/[)=\s]+$/, ''));
      if (col) opts.color = col[1].toLowerCase();
      const name = cleanName(label.replace(/[-–—,]?\s*\(?\s*make\s+(\d+|two|both)[^)]*\)?|\s*[×x]\s*\d+\b/i, '').replace(/,?\s*\bin [a-z][a-z0-9]*\s*\)?\s*$/i, '')) || label;
      if (!pat.title && !head && !pat.pieces.length && !heading) pat.title = name;
      else if (head && head[1] === '#' && !pat.title) pat.title = name;
      else { heading = name; headOpts = opts; if (head && piece?.rounds.length) piece = null; }
    } else pat.notes.push({ line: ln + 1, text: raw.trim() });
  }
  if (!pat.pieces.length) pat.problems.push({ line: 1, level: 'error', msg: 'no rounds found; a round looks like "R1: 6 sc in magic ring (6)"' });
  for (const p of pat.pieces) if (p.closed === null) p.closed = (p.rounds.at(-1)?.out ?? 99) <= 8 && p.rounds.length > 2 && (p.rounds.at(-2)?.out ?? 0) > p.rounds.at(-1).out;
  pat.ok = !pat.problems.some(p => p.level === 'error');
  return pat;
}

// ---------------------------------------------------------------- writing

const same = (a, b) => a.t === b.t && a.into === b.into && a.out === b.out && a.color === b.color && a.h === b.h && a.line === b.line;

function word(o, n) {
  const base = Object.keys(STITCH).find(k => STITCH[k].h === o.h) ?? 'sc';
  let s;
  if (o.t === 'skip') return `skip ${n}`;
  if (o.into === 1 && o.out === 1) s = base;
  else if (o.into === 1 && o.out === 2) s = base === 'sc' ? 'inc' : `${base} inc`;
  else if (o.into === 1) return `${o.out} ${base} in next ${n === 1 ? 'st' : ''}`.replace(/in next $/, `in each of next ${n} sts`);
  else if (o.out === 1 && o.into === 2 && base === 'sc') s = 'dec';
  else s = `${base}${o.into}tog`;
  return (n > 1 ? `${n} ${s}` : s) + (o.line ? ` in ${o.line}` : '');
}

/** Shortest readable text for a list of ops, folding repeats. `color` is the yarn already on the hook. */
export function writeRound(ops, color = null) {
  const toks = [];
  for (const o of ops) {
    const l = toks.at(-1);
    if (l && same(l.o, o)) l.n++; else toks.push({ o, n: 1 });
  }
  if (toks.length === 1 && toks[0].o.into === 1 && toks[0].o.out === 1 && !toks[0].o.line) {
    const c = toks[0].o.color;
    return { text: `${c && c !== color ? `change to ${c}, ` : ''}${word(toks[0].o, 1)} around`, color: c ?? color };
  }
  const key = toks.map(t => `${t.o.t}/${t.o.into}/${t.o.out}/${t.o.h}/${t.o.color}/${t.o.line}/${t.n}`);
  const N = toks.length;
  // best[i][j]: cheapest way to write tokens i..j, by number of words
  let tree;
  if (N <= 90) {
    const best = Array.from({ length: N }, () => new Array(N));
    for (let len = 1; len <= N; len++) for (let i = 0; i + len <= N; i++) {
      const j = i + len - 1;
      let b = len === 1 ? { c: 1, leaf: i } : null;
      for (let k = i; k < j; k++) { const c = best[i][k].c + best[k + 1][j].c; if (!b || c < b.c) b = { c, a: best[i][k], b: best[k + 1][j] }; }
      for (let p = 1; p * 2 <= len; p++) {
        if (len % p) continue;
        let ok = true;
        for (let k = i + p; k <= j && ok; k++) ok = key[k] === key[k - p];
        if (ok) { const c = best[i][i + p - 1].c + 0.8; if (c < b.c) b = { c, body: best[i][i + p - 1], times: len / p }; }
      }
      best[i][j] = b;
    }
    tree = best[0][N - 1];
  } else tree = null;
  let cur = color;
  const parts = [];
  const colorsIn = t => t.leaf !== undefined ? new Set([toks[t.leaf].o.color]) : t.body ? colorsIn(t.body) : new Set([...colorsIn(t.a), ...colorsIn(t.b)]);
  const put = (t, out) => {
    if (t.leaf !== undefined) {
      const { o, n } = toks[t.leaf];
      if (o.color && o.color !== cur) { out.push(`change to ${o.color}`); cur = o.color; }
      out.push(word(o, n));
    } else if (t.body) {
      const inner = [], cs = colorsIn(t.body);
      if (cs.size > 1) cur = null;                       // every pass must name its first colour
      else { const c = [...cs][0]; if (c && c !== cur) { out.push(`change to ${c}`); cur = c; } }
      put(t.body, inner);
      out.push(`(${inner.join(', ')}) x ${t.times}`);
    } else { put(t.a, out); put(t.b, out); }
  };
  if (tree) put(tree, parts); else for (let i = 0; i < N; i++) put({ leaf: i }, parts);
  return { text: parts.join(', '), color: cur };
}
