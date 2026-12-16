// Letter-to-sound rules, syllabification and lexical stress.
//
// Rule format (one per line, grouped by the first letter of the match):
//     LEFT[MATCH]RIGHT=PHONEMES
// in the style of Elovitz, Johnson, McHugh & Shore (1976), "Letter-to-sound rules for
// automatic translation of English text to phonetics" (the NRL rules). For every
// position the first rule whose MATCH and contexts fit wins and consumes MATCH.
// Context symbols:
//     ' '  word boundary        '#'  one or more vowels       ':'  zero or more consonants
//     '^'  one consonant        '.'  one voiced consonant     '+'  a front vowel (E, I, Y)
//     '%'  a suffix (ER, E, ES, ED, ING, ELY)                 '&'  a sibilant (S C G Z X J CH SH)
//     '@'  a consonant after which long U loses its glide (T S R D L Z N J TH CH SH)
// Letters in contexts match themselves. Output is ARPAbet without stress; stress and
// vowel reduction are assigned afterwards by assignStress().

import { isVowel } from './phonemes.js';

const RULES_TEXT = `
# ---------------- A ----------------
 [A] =AH
 [ARE] =AA R
 [AR]O=AH R
[AR]#=EH R
 ^[AS]#=EY S
[A]WA=AH
[AW]=AO
 :[ANY]=EH N IY
[A]^+#=EY
#:[ALLY]=AH L IY
 [AL]#=AH L
[AGAIN]=AH G EH N
#:[AG]E=IH JH
[A]^+:#=AE
 :[A]^+ =EY
[A]^%=EY
 [ARR]=AH R
[ARR]=AE R
 :[AR] =AA R
[AR] =ER
[AR]=AA R
[AIR]=EH R
[AI]=EY
[AY]=EY
[AU]=AO
#:[AL] =AH L
#:[ALS] =AH L Z
[ALK]=AO K
[AL]^=AO L
 :[ABLE]=EY B AH L
[ABLE]=AH B AH L
[ANG]+=EY N JH
[ATION]=EY SH AH N
[A]=AE
# ---------------- B ----------------
 [BE]TW=B IH
 [BE]^#=B IH
[BEING]=B IY IH NG
 [BOTH] =B OW TH
 [BUS]#=B IH Z
[BUIL]=B IH L
[BB]=B
[B]=B
# ---------------- C ----------------
 [CH]^=K
^E[CH]=K
[CH]=CH
 S[CI]#=S AY
[CI]A=SH
[CI]O=SH
[CI]EN=SH
[CC]+=K S
[C]+=S
[CK]=K
[COM]%=K AH M
[CC]=K
[C]=K
# ---------------- D ----------------
#:[DED] =D IH D
.E[D] =D
#:^E[D] =T
 [DE]^#=D IH
 [DO] =D UW
 [DOES]=D AH Z
 [DOING]=D UW IH NG
 [DOW]=D AW
[DU]A=JH UW
#:[DDED] =D IH D
[DD]=D
[DG]E=JH
[D]=D
# ---------------- E ----------------
 [EX]#=IH G Z
 [ERR]=EH R
#:[E] =
'^:[E] =
 :[E] =IY
#[ED] =D
#:[E]D =
[EV]ER=EH V
[E]^%=IY
[ERI]#=IY R IY
[ERI]=EH R IH
#:[ER]#=ER
[ER]#=EH R
[ER]=ER
 [EVEN]=IY V EH N
#:[E]W=
@[EW]=UW
[EW]=Y UW
[E]O=IY
#:&[ES] =IH Z
#:[E]S =
#:[ELY] =L IY
#:[EMENT]=M EH N T
[EFUL]=F UH L
[EE]=IY
[EARN]=ER N
[EAR]^=ER
[EAD]=EH D
#:[EA] =IY AH
[EA]SU=EH
[EA]=IY
[EIGH]=EY
[EI]=IY
 [EYE]=AY
[EY]=IY
[EU]=Y UW
[E]=EH
# ---------------- F ----------------
[FUL]=F UH L
[FF]=F
[F]=F
# ---------------- G ----------------
[GIV]=G IH V
 [G]I^=G
[GE]T=G EH
SU[GGES]=G JH EH S
[GG]=G
 B#[G]=G
[G]+=JH
[GREAT]=G R EY T
#[GH]=
 [GH]=G
[GN] =N
[G]=G
# ---------------- H ----------------
 [HAV]=HH AE V
 [HERE]=HH IY R
 [HOUR]=AW ER
[HOW]=HH AW
[H]#=HH
[H]=
# ---------------- I ----------------
 [IN]=IH N
 [I] =AY
[IN]D=AY N
[IER]=IY ER
#:R[IED]=IY D
[IED] =AY D
[IEN]=IY EH N
[IE]T=AY EH
 :[I]%=AY
[I]X=IH
T[I]VE =IH
S[I]VE =IH
[I]^%=AY
[I]%=IY
[IE]=IY
[I]^+:#=IH
[IR]#=AY R
[IZ]%=AY Z
[IS]%=AY Z
[I]D%=AY
+^[I]^+=IH
[I]T%=AY
#:^[I]^+=IH
[IR]=ER
[IGH]=AY
[ILD]=AY L D
[IGN] =AY N
[IGN]^=AY N
[IGN]%=AY N
[IQUE]=IY K
L[ION]=Y AH N
N[ION]=Y AH N
[I]A=IY
[I]O=IY
[I]U=IY
[I]=IH
# ---------------- J ----------------
[J]=JH
# ---------------- K ----------------
 [K]N=
[KK]=K
[K]=K
# ---------------- L ----------------
[LO]C#=L OW
L[L]=
#:^[L]%=AH L
[LEAD]=L IY D
[L]=L
# ---------------- M ----------------
[MOV]=M UW V
[MM]=M
[M]=M
# ---------------- N ----------------
E[NG]+=N JH
[NG]R=NG G
[NG]#=NG G
[NGL]%=NG G AH L
[N]CT=NG
[NG]=NG
[NK]=NG K
 [NOW] =N AW
[NN]=N
[N]=N
# ---------------- O ----------------
[OF] =AH V
[OROUGH]=ER OW
#:[OR] =ER
#:[ORS] =ER Z
[OR]=AO R
 [ONE]=W AH N
BR[OW]N=AW
CR[OW]N=AW
DR[OW]N=AW
FR[OW]N=AW
CL[OW]N=AW
 D[OW]N=AW
 T[OW]N=AW
 G[OW]N=AW
[OW]ER=AW
[OW]D=AW
[OW]L =AW L
 C[OW]=AW
[OW]=OW
 [OVER]=OW V ER
[OV]=AH V
[O]^%=OW
[O]^EN=OW
[O]^I#=OW
[OL]D=OW L
[OUGHT]=AO T
[OUGH]=AH F
 [OU]=AW
H[OU]S#=AW
[OUS]=AH S
[OUR]=AO R
[OULD]=UH D
^[OU]^L=AH
[OUP]=UW P
[OU]=AW
[OY]=OY
[OING]=OW IH NG
[OI]=OY
[OOR]=AO R
[OOK]=UH K
[OOD]=UH D
[OO]=UW
[O]E=OW
[O] =OW
[OA]=OW
 [ONLY]=OW N L IY
 [ONCE]=W AH N S
[ON'T]=OW N T
C[O]N=AA
[O]NG=AO
 :^[O]N=AH
I[ON]=AH N
#:[ON] =AH N
#^[ON]=AH N
[O]ST =OW
[OF]^=AO F
[OTHER]=AH DH ER
[OSS] =AO S
#:^[OM]=AH M
[O]=AA
# ---------------- P ----------------
[PH]=F
[PEOP]=P IY P
[POW]=P AW
[PUT] =P UH T
[PP]=P
[P]=P
# ---------------- Q ----------------
[QUAR]=K W AO R
[QUE] =K
[QU]=K W
[Q]=K
# ---------------- R ----------------
 [RE]^#=R IY
[RH]=R
[RR]=R
[R]=R
# ---------------- S ----------------
[SH]=SH
#[SION]=ZH AH N
[SOME]=S AH M
#[SUR]#=ZH ER
[SUR]#=SH ER
#[SU]#=ZH UW
#[SSU]#=SH UW
#[SED] =Z D
#[S]#=Z
[SAID]=S EH D
^[SION]=SH AH N
[S]S=
.[S] =Z
#:.E[S] =Z
#:^##[S] =Z
#:^#[S] =S
U[S] =S
 :#[S] =Z
 [SCH]=S K
[S]C+=
#[SM]=Z M
#[SN]'=Z AH N
[S]=S
# ---------------- T ----------------
 [THE] =DH AH
[TO] =T UW
[THAT] =DH AE T
 [THIS] =DH IH S
 [THEY]=DH EY
 [THERE]=DH EH R
 [THERM]=TH ER M
 [THERA]=TH EH R AH
[THER]=DH ER
[THEIR]=DH EH R
 [THAN] =DH AE N
 [THEM] =DH EH M
[THESE] =DH IY Z
 [THEN]=DH EH N
[THROUGH]=TH R UW
[THOSE]=DH OW Z
[THOUGH] =DH OW
 [THUS]=DH AH S
[TH]=TH
#:[TED] =T IH D
S[TI]#N=CH
[TI]O=SH
[TI]A=SH
[TIEN]=SH AH N
[TUR]#=CH ER
[TU]A=CH UW
 [TWO]=T UW
[TCH]=CH
#:[TTED] =T IH D
[TT]=T
[T]=T
# ---------------- U ----------------
 [UN]I=Y UW N
 [UN]=AH N
 [UPON]=AH P AO N
@[UR]#=UH R
[UR]#=Y UH R
[UR]=ER
[U]^ =AH
[U]^^=AH
[UY]=AY
 G[U]#=
G[U]%=
G[U]#=W
#N[U]=Y UW
@[U]=UW
[U]=Y UW
# ---------------- V ----------------
[VIEW]=V Y UW
[V]=V
# ---------------- W ----------------
 [WERE]=W ER
[WA]S=W AA
[WA]T=W AA
[WHERE]=W EH R
[WHAT]=W AA T
[WHOL]=HH OW L
[WHO]=HH UW
[WH]=W
[WARE]=W EH R
[WAR]=W AO R
[WOR]^=W ER
[WR]=R
[W]=W
# ---------------- X ----------------
 [X]=Z
[X]=K S
# ---------------- Y ----------------
[YOUNG]=Y AH NG
 [YOU]=Y UW
 [YES]=Y EH S
 [Y]=Y
#:^[Y] =IY
#:^[Y]I=IY
 :[Y] =AY
 :[Y]#=AY
 :[Y]^+:#=IH
 :[Y]^#=AY
[Y]#=Y
[Y]=IH
# ---------------- Z ----------------
[ZZ]=Z
[Z]=Z
# ---------------- apostrophe ----------------
['S] =Z
[']=
`;

const VOWELS = new Set('AEIOUY');
const isV = (c) => VOWELS.has(c);
const isC = (c) => c >= 'A' && c <= 'Z' && !VOWELS.has(c);
const VOICED = new Set('BDGJLMNRVWZ');
const FRONT = new Set('EIY');
const SUFFIXES = ['ER', 'ES', 'ED', 'ING', 'ELY', 'E'];

/** Parse rules into {letter: [rule...]} */
function parseRules(text) {
  const out = {};
  for (const raw of text.split('\n')) {
    if (!raw.trim() || raw.trim().startsWith('#') && !raw.includes('[')) continue;
    const m = /^(.*)\[(.+)\](.*)=(.*)$/.exec(raw);
    if (!m) continue;
    const [, left, match, right, phones] = m;
    const key = match[0];
    (out[key] ||= []).push({ left, match, right, phones: phones.trim() ? phones.trim().split(/\s+/) : [] });
  }
  return out;
}
export const RULES = parseRules(RULES_TEXT);
export const RULE_COUNT = Object.values(RULES).reduce((a, r) => a + r.length, 0);

// Match a right context starting at word[pos]; returns true/false.
function matchRight(ctx, word, pos) {
  let p = pos;
  for (let i = 0; i < ctx.length; i++) {
    const c = ctx[i];
    const w = word[p];
    switch (c) {
      case ' ': if (w !== ' ') return false; p++; break;
      case '#': if (!isV(w)) return false; while (isV(word[p])) p++; break;
      case ':': while (isC(word[p])) p++; break;
      case '^': if (!isC(w)) return false; p++; break;
      case '.': if (!VOICED.has(w)) return false; p++; break;
      case '+': if (!FRONT.has(w)) return false; p++; break;
      case '&': if (word.startsWith('CH', p) || word.startsWith('SH', p)) { p += 2; break; } if (!'SCGZXJ'.includes(w) || w === undefined) return false; p++; break;
      case '@': if (word.startsWith('TH', p) || word.startsWith('CH', p) || word.startsWith('SH', p)) { p += 2; break; } if (!'TSRDLZNJ'.includes(w) || w === undefined) return false; p++; break;
      case '%': {
        let ok = false;
        for (const s of SUFFIXES) {
          if (word.startsWith(s, p) && word[p + s.length] === ' ') { p += s.length; ok = true; break; }
        }
        if (!ok) return false;
        break;
      }
      default: if (w !== c) return false; p++;
    }
  }
  return true;
}

// Match a left context ending just before word[pos] (scan right-to-left).
function matchLeft(ctx, word, pos) {
  let p = pos - 1;
  for (let i = ctx.length - 1; i >= 0; i--) {
    const c = ctx[i];
    const w = word[p];
    switch (c) {
      case ' ': if (w !== ' ') return false; p--; break;
      case '#': if (!isV(w)) return false; while (isV(word[p])) p--; break;
      case ':': while (isC(word[p])) p--; break;
      case '^': if (!isC(w)) return false; p--; break;
      case '.': if (!VOICED.has(w)) return false; p--; break;
      case '+': if (!FRONT.has(w)) return false; p--; break;
      case '&': if (word.substring(p - 1, p + 1) === 'CH' || word.substring(p - 1, p + 1) === 'SH') { p -= 2; break; } if (w === undefined || !'SCGZXJ'.includes(w)) return false; p--; break;
      case '@': if (['TH', 'CH', 'SH'].includes(word.substring(p - 1, p + 1))) { p -= 2; break; } if (w === undefined || !'TSRDLZNJ'.includes(w)) return false; p--; break;
      case '\'': if (w !== '\'') return false; p--; break;
      default: if (w !== c) return false; p--;
    }
  }
  return true;
}

/**
 * Apply the letter-to-sound rules to one word (letters and apostrophes only).
 * Returns {phones: [...ARPAbet without stress], trace: [{rule, at}]}.
 */
export function applyRules(word) {
  const w = ' ' + word.toUpperCase().replace(/[^A-Z']/g, '') + ' ';
  const phones = [];
  const trace = [];
  let pos = 1;
  while (pos < w.length - 1) {
    const ch = w[pos];
    const list = RULES[ch];
    let hit = null;
    if (list) {
      for (const r of list) {
        if (!w.startsWith(r.match, pos)) continue;
        if (!matchLeft(r.left, w, pos)) continue;
        if (!matchRight(r.right, w, pos + r.match.length)) continue;
        hit = r;
        break;
      }
    }
    if (!hit) { pos++; continue; }
    phones.push(...hit.phones);
    trace.push({ rule: `${hit.left}[${hit.match}]${hit.right}=${hit.phones.join(' ')}`, at: pos - 1 });
    pos += hit.match.length;
  }
  return { phones: cleanup(phones), trace };
}

function cleanup(ph) {
  // collapse doubled identical consonants produced across rule boundaries ("K K" in "backache" stays one)
  const out = [];
  for (const p of ph) {
    if (out.length && out[out.length - 1] === p && !isVowel(p)) continue;
    out.push(p);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Stress assignment
// ---------------------------------------------------------------------------

// suffix → which syllable (counted from the end, 1 = last) gets primary stress
const STRESS_SUFFIXES = [
  // stress on the syllable before the suffix
  ['ATION', 2], ['ITION', 2], ['UTION', 2], ['TION', 2], ['SION', 2], ['CIAN', 2], ['TIAN', 2],
  ['IOUS', 2], ['EOUS', 2], ['CIOUS', 2], ['TIOUS', 2], ['CIAL', 2], ['TIAL', 2],
  ['ICALLY', 4], ['ICAL', 3], ['ICS', 2], ['IC', 2], ['ITY', 3], ['ETY', 3], ['IAL', 3], ['IAN', 3], ['UAL', 3],
  ['OLOGY', 3], ['OGRAPHY', 3], ['OMETER', 3], ['ITIVE', 3],
  // self-stressed suffixes
  ['EER', 1], ['EE', 1], ['ESE', 1], ['ETTE', 1], ['OON', 1], ['IQUE', 1], ['ESQUE', 1], ['AIRE', 1],
];
// suffixes that never take stress and are ignored when placing it
const NEUTRAL_SUFFIXES = ['NESS', 'LESS', 'FUL', 'LY', 'MENT', 'ING', 'ED', 'ER', 'EST', 'S', 'ISM', 'IST', 'ABLE', 'IBLE', 'SHIP', 'HOOD', 'WARD', 'WARDS'];
const STRESS_PREFIXES_2SYL = ['BE', 'DE', 'RE', 'PRE', 'A', 'AB', 'AD', 'CON', 'COM', 'DIS', 'EX', 'IM', 'IN', 'MIS', 'OB', 'PER', 'PRO', 'SUB', 'SUR', 'TRANS', 'UN', 'E'];

const LONG = new Set(['IY', 'EY', 'AY', 'OW', 'UW', 'AW', 'OY']);

function vowelIdx(phones) {
  const v = [];
  phones.forEach((p, i) => { if (isVowel(p)) v.push(i); });
  return v;
}

/**
 * Assign stress to an unstressed phone string for a given spelling.
 * Returns [{ph, stress}] with reduced unstressed vowels.
 */
export function assignStress(word, phones) {
  const W = word.toUpperCase();
  const vi = vowelIdx(phones);
  const n = vi.length;
  const out = phones.map((ph) => ({ ph, stress: isVowel(ph) ? 0 : -1 }));
  if (n === 0) return out;
  if (n === 1) { out[vi[0]].stress = 1; return out; }

  // strip neutral suffixes (by spelling) and count the vowels they contributed
  let stem = W, neutralVowels = 0;
  for (let guard = 0; guard < 3; guard++) {
    let stripped = false;
    for (const s of NEUTRAL_SUFFIXES) {
      if (stem.length > s.length + 2 && stem.endsWith(s)) {
        // a neutral suffix contributes a vowel if it spells one (S/ED often don't)
        if (s === 'ED') { if (/[TD]ED$/.test(stem)) neutralVowels++; }
        else if (s === 'S') { if (/(S|Z|X|CH|SH|G|C)ES$/.test(stem)) neutralVowels++; }
        else if (s === 'LY' && /[^AEIOU]LY$/.test(stem) && /[BDGKPT]LY$/.test(stem)) neutralVowels++;
        else if (/[AEIOUY]/.test(s)) neutralVowels += s.match(/[AEIOUY]+/g).length;
        stem = stem.slice(0, -s.length);
        stripped = true;
        break;
      }
    }
    if (!stripped) break;
  }
  neutralVowels = Math.min(neutralVowels, n - 1);
  const m = n - neutralVowels; // vowels belonging to the stem
  let target = -1; // index into vi
  for (const [suf, fromEnd] of STRESS_SUFFIXES) {
    if (stem.endsWith(suf) && m >= fromEnd) { target = m - fromEnd; break; }
  }
  if (target < 0) {
    if (m === 1) target = 0;
    else if (m === 2) {
      const pre = STRESS_PREFIXES_2SYL.find((p) => stem.startsWith(p) && stem.length > p.length + 2 && isC(stem[p.length]));
      // verbs-with-prefix pattern: be-GIN, re-PORT, a-BOUT (only when the 2nd syllable is heavy)
      const v2 = phones[vi[1]];
      const heavy2 = LONG.has(v2) || (vi[1] + 1 < phones.length && v2 !== 'AH'); // long vowel or closed final syllable (not syllabic -le/-en)
      target = pre && heavy2 && /^(BE|DE|RE|PRE|A|E|EX|CON|COM|TRANS|DIS|MIS|OB|AB|AD|PER)$/.test(pre) ? 1 : 0;
    } else {
      // Latin stress rule: penult if heavy, else antepenult
      const pen = m - 2;
      const pv = phones[vi[pen]];
      const nextV = vi[pen + 1];
      let cons = 0;
      for (let k = vi[pen] + 1; k < nextV; k++) cons++;
      const heavy = LONG.has(pv) || cons >= 2;
      target = heavy ? pen : Math.max(0, pen - 1);
    }
  }
  out[vi[target]].stress = 1;
  // secondary stress two syllables before the primary
  if (target >= 2) out[vi[target - 2]].stress = 2;
  // vowel reduction
  for (let k = 0; k < n; k++) {
    const o = out[vi[k]];
    if (o.stress !== 0) continue;
    const isFinal = k === n - 1;
    if (['AE', 'AA', 'AO', 'AH', 'UH'].includes(o.ph)) o.ph = 'AX';
    else if (o.ph === 'EH') o.ph = k > 0 && ['N', 'L', 'M'].includes(phones[vi[k] + 1]) ? 'AX' : 'EH';
    else if (o.ph === 'IH') o.ph = 'IX';
    else if (o.ph === 'ER') o.ph = 'AXR';
    else if (o.ph === 'OW' && !isFinal && k > 0) o.ph = 'AX';
    else if (o.ph === 'EY' && !isFinal && k > 0 && !/AT(E|ION|OR)/.test(W)) o.ph = 'IX';
  }
  // reduced vowel + R → syllabic R (AX R → AXR): "memory", "standard", "forward"
  const merged = [];
  for (let i = 0; i < out.length; i++) {
    const o = out[i];
    if ((o.ph === 'AX' || o.ph === 'IX') && o.stress === 0 && out[i + 1] && out[i + 1].ph === 'R') {
      merged.push({ ph: 'AXR', stress: 0 });
      i++;
      continue;
    }
    merged.push(o);
  }
  return merged;
}

/** Full letter-to-sound conversion: spelling → [{ph, stress}] */
export function letterToSound(word) {
  const { phones } = applyRules(word);
  return assignStress(word, phones);
}
