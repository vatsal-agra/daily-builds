// Cuts a solid into a chain of locks. Piece 1, the key, can leave in one direction only.
// Piece 2 is held by piece 1, piece 3 by piece 2, and so on: until the key is found,
// nothing else moves, alone or in a group.
//
// Built one piece at a time from what remains, after the idea of recursive interlocking
// (Song, Fu and Cohen-Or, 2012):
//   - to leave along d, a piece must own everything beyond its cells along d;
//   - to be held, some cell of it must sit right behind the previous piece, along d;
//   - to move no other way, something must stand against it on the five other sides.
// The finished puzzle is then tested by the ordinary take-apart search.
import { DIRS, connected, components, random } from './cells.js';
import { Contacts, eachMove, takeApart, FAR } from './apart.js';

function cut(rest, prev, want, d, rnd) {
  const has = (k) => rest.has(k), piece = new Set(), opposite = -d;
  const chain = (k, taken) => { const out = []; for (let c = k; has(c) && !taken.has(c); c += d) out.push(c); return out; };
  let seeds;
  if (prev) { seeds = []; for (const k of prev) if (has(k + opposite)) seeds.push(k + opposite); } else {
    // the key starts at the surface
    seeds = [...rest].filter((k) => !has(k + d));
  }
  if (!seeds.length) return null;
  // Beyond the seed there may be more wood behind the previous piece; it must come too.
  for (const k of chain(rnd.pick(seeds), piece)) piece.add(k);
  const locks = () => DIRS.filter((e) => e !== d && ![...piece].some((k) => has(k + e) && !piece.has(k + e)));
  for (let tries = 0; tries < 30 + 3 * want; tries++) {
    const open = locks();
    if (!open.length && piece.size >= want * 0.85) break;
    const edge = new Map();
    for (const k of piece) for (const e of DIRS) { const c = k + e; if (has(c) && !piece.has(c)) edge.set(c, (edge.get(c) || 0) + 1); }
    let best = null, bestCost = Infinity;
    const list = [...edge.keys()];
    for (let i = 0; i < Math.min(12, list.length); i++) {
      const c = list.splice(rnd.int(list.length), 1)[0], add = chain(c, piece);
      let cost = Math.abs(piece.size + add.length - want) / want + rnd() * 0.8;
      // favour lumps over lace: stronger pieces, fewer crumbs left behind
      cost -= 0.12 * edge.get(c);
      if (piece.size + add.length > want * 1.6) cost += 5;
      // a new column that has wood on a side still open to movement helps lock the piece
      for (const e of open) if (add.some((k) => has(k + e) && !piece.has(k + e) && !add.includes(k + e))) cost -= 0.6;
      if (cost < bestCost) { bestCost = cost; best = add; }
    }
    if (!best || bestCost > 4) break;
    for (const k of best) piece.add(k);
  }
  // crumbs cut off from the main body come along
  for (let again = true; again;) {
    again = false; const parts = components([...rest].filter((k) => !piece.has(k))).sort((a, b) => b.length - a.length);
    for (const p of parts.slice(1)) { again = true; for (const k of p) for (const c of chain(k, piece)) piece.add(c); }
  }
  if (locks().length || piece.size < Math.max(3, want * 0.4) || piece.size > want * 2) return null;
  const left = [...rest].filter((k) => !piece.has(k));
  if (left.length < 3 || !connected(left)) return null;
  return { piece: [...piece], left };
}

// Which groups can move at all, from the assembled state?
export function freeMoves(pieces) {
  const who = pieces.map((_, i) => i), out = new Map();
  eachMove(new Contacts(pieces), who, new Array(3 * who.length).fill(0), (set, axis, sign, low, slack) => {
    // moving one part or moving all the others the opposite way is the same thing
    const full = 2 ** who.length - 1, count = (v) => { let n = 0; for (; v; v &= v - 1) n++; return n; }, twice = 2 * count(set), flip = twice > who.length || (twice === who.length && !(set & 1)), s = flip ? full & ~set : set;
    const id = `${s},${axis},${flip ? -sign : sign}`; if (!out.has(id)) out.set(id, { pieces: who.filter((i) => s >> i & 1), axis, sign: flip ? -sign : sign, out: slack === FAR }); return false;
  });
  return [...out.values()];
}
// '' if each piece in turn is the only thing that can move, and it moves one way only.
export function chainFault(pieces) {
  for (let i = 0; i < pieces.length - 1; i++) {
    const m = freeMoves(pieces.slice(i));
    if (m.length !== 1 || m[0].pieces.length !== 1 || m[0].pieces[0] !== 0 || !m[0].out) return `with ${pieces.length - i} pieces left, ${m.length} things can move`;
  }
  return '';
}

export function carve(cells, count = 5, { seed = 1, seconds = 15 } = {}) {
  if (!Number.isInteger(count) || count < 3 || count > 16) throw new Error('cut into 3 to 16 pieces');
  if (!connected(cells)) throw new Error('the shape is in more than one part');
  if (cells.length < 8 * count) throw new Error(`the shape has ${cells.length} cells, too few for ${count} pieces; make it bigger or ask for at most ${Math.max(3, Math.floor(cells.length / 8))}`);
  const rnd = random(seed), stop = Date.now() + 1000 * seconds; let deepest = 0;
  for (let t = 1; Date.now() < stop; t++) {
    const pieces = []; let rest = cells, prev = null, last = 0, ok = true;
    for (let i = 0; i < count - 1 && ok; i++) {
      const want = rest.length / (count - i), set = new Set(rest); let got = null;
      for (let a = 0; a < 40 && !got && Date.now() < stop; a++) {
        const d = rnd.pick(DIRS); if (d === last) continue;
        const c = cut(set, prev, want, d, rnd);
        if (c && !chainFault([...pieces, c.piece, c.left])) { got = c; last = d; }
      }
      if (!got) { ok = false; break; }
      pieces.push(got.piece); prev = got.piece; rest = got.left; deepest = Math.max(deepest, i + 1);
    }
    if (!ok) continue;
    pieces.push(rest);
    const list = pieces.map((p) => p.slice().sort((a, b) => a - b));
    if (chainFault(list)) continue;
    const answer = takeApart(list, { maxStates: 20000 });
    if (answer.status === 'apart') return { pieces: list, answer, tries: t };
  }
  throw new Error(`no way found to lock ${count} pieces together in this shape within ${seconds} seconds (got as far as ${deepest + 1}); try fewer pieces, another size or another seed`);
}
