// Phoneme inventory for Glottis (ARPAbet, CMUdict-compatible).
//
// Every phoneme carries:
//   cls       articulatory class (vowel, diph, glide, liquid, nasal, fric, stop, affric, aspir, flap)
//   voiced    vocal folds vibrate
//   f, b      formant targets F1..F3 (Hz) and bandwidths B1..B3 (Hz), adult male reference
//   f2        (diphthongs) end-point formant targets
//   inh, min  inherent and minimum durations in ms (Klatt 1979, "Synthesis by rule of
//             segmental durations in English sentences")
//   av        voicing amplitude (dB), ah aspiration (dB), af frication (dB)
//   par       parallel-branch amplitudes {a2..a6, ab} in dB used for frication/bursts
//   rank      coarticulation dominance (Holmes, Mattingly & Shearme 1964 style):
//             the higher-ranked neighbour sets the boundary value of a transition
//   locus     formant loci (Hz) for consonants: the boundary value is
//             locus + k * (vowelTarget - locus)
//   place     labial | dental | alveolar | postalveolar | velar | glottal
//
// Formant targets follow Klatt (1980) "Software for a cascade/parallel formant synthesizer"
// and Peterson & Barney (1952) averages; durations follow Klatt (1979).

const V = (f, b, inh, min, extra = {}) => ({ cls: 'vowel', voiced: true, f, b, inh, min, av: 60, ah: 0, af: 0, rank: 2, ...extra });
const D = (f, f2, b, inh, min) => ({ cls: 'diph', voiced: true, f, f2, b, inh, min, av: 60, ah: 0, af: 0, rank: 2 });

export const PHONEMES = {
  // ---- monophthong vowels -------------------------------------------------
  IY: V([310, 2020, 2960], [45, 200, 400], 155, 55),
  IH: V([400, 1800, 2570], [50, 100, 140], 135, 40),
  EH: V([530, 1680, 2500], [60, 90, 200], 150, 70),
  AE: V([620, 1660, 2430], [70, 150, 320], 230, 80),
  AA: V([700, 1220, 2600], [130, 70, 160], 240, 100),
  AO: V([600, 990, 2570], [90, 100, 80], 240, 100),
  UH: V([450, 1100, 2350], [80, 100, 80], 160, 60),
  UW: V([350, 1250, 2200], [65, 110, 140], 210, 70),
  AH: V([620, 1220, 2550], [80, 50, 140], 140, 60),
  ER: V([470, 1270, 1540], [100, 60, 110], 180, 80),
  AX: V([500, 1400, 2300], [100, 60, 110], 120, 60), // schwa (AH0 maps here)
  IX: V([420, 1680, 2500], [80, 80, 150], 110, 50), // reduced IH
  AXR: V([450, 1300, 1600], [100, 60, 110], 150, 70), // unstressed ER
  // ---- diphthongs -----------------------------------------------------------
  EY: D([480, 1720, 2520], [330, 2200, 2600], [70, 100, 200], 190, 100),
  AY: D([660, 1200, 2550], [400, 1880, 2500], [100, 70, 200], 250, 150),
  AW: D([640, 1230, 2550], [420, 940, 2350], [80, 70, 140], 260, 100),
  OY: D([550, 960, 2400], [360, 1820, 2450], [80, 50, 130], 280, 150),
  OW: D([540, 1100, 2300], [450, 900, 2300], [80, 70, 70], 220, 80),
  // ---- glides & liquids -----------------------------------------------------
  W: { cls: 'glide', voiced: true, f: [290, 610, 2150], b: [50, 80, 60], inh: 80, min: 60, av: 57, ah: 0, af: 0, rank: 10, place: 'labial' },
  Y: { cls: 'glide', voiced: true, f: [260, 2070, 3020], b: [40, 250, 500], inh: 80, min: 40, av: 57, ah: 0, af: 0, rank: 10, place: 'palatal' },
  R: { cls: 'liquid', voiced: true, f: [310, 1060, 1380], b: [70, 100, 120], inh: 80, min: 30, av: 57, ah: 0, af: 0, rank: 10, place: 'alveolar' },
  L: { cls: 'liquid', voiced: true, f: [310, 1050, 2880], b: [50, 100, 280], inh: 80, min: 40, av: 57, ah: 0, af: 0, rank: 10, place: 'alveolar' },
  // ---- nasals ---------------------------------------------------------------
  M: { cls: 'nasal', voiced: true, f: [480, 1270, 2130], b: [40, 200, 200], fnz: 450, inh: 70, min: 60, av: 48, ah: 0, af: 0, rank: 12, place: 'labial', locus: [null, 900, 2100], k: 0.4 },
  N: { cls: 'nasal', voiced: true, f: [480, 1340, 2470], b: [40, 300, 300], fnz: 450, inh: 60, min: 50, av: 48, ah: 0, af: 0, rank: 12, place: 'alveolar', locus: [null, 1700, 2600], k: 0.35 },
  NG: { cls: 'nasal', voiced: true, f: [480, 2000, 2900], b: [40, 200, 300], fnz: 450, inh: 95, min: 60, av: 48, ah: 0, af: 0, rank: 12, place: 'velar', locus: [null, 1900, 2500], k: 0.6 },
  // ---- fricatives -----------------------------------------------------------
  F: { cls: 'fric', voiced: false, f: [340, 1100, 2080], b: [200, 120, 150], inh: 100, min: 80, av: 0, ah: 0, af: 60, par: { a2: 0, a3: 0, a4: 0, a5: 0, a6: 0, ab: 41 }, rank: 18, place: 'labial', locus: [300, 900, 2100], k: 0.4 },
  V: { cls: 'fric', voiced: true, f: [220, 1100, 2080], b: [60, 90, 120], inh: 60, min: 40, av: 50, ah: 0, af: 54, par: { a2: 0, a3: 0, a4: 0, a5: 0, a6: 0, ab: 41 }, rank: 18, place: 'labial', locus: [300, 900, 2100], k: 0.4 },
  TH: { cls: 'fric', voiced: false, f: [320, 1290, 2540], b: [200, 90, 200], inh: 90, min: 60, av: 0, ah: 0, af: 60, par: { a2: 0, a3: 0, a4: 0, a5: 20, a6: 31, ab: 39 }, rank: 18, place: 'dental', locus: [300, 1400, 2700], k: 0.45 },
  DH: { cls: 'fric', voiced: true, f: [270, 1290, 2540], b: [60, 80, 170], inh: 50, min: 30, av: 50, ah: 0, af: 54, par: { a2: 0, a3: 0, a4: 0, a5: 20, a6: 31, ab: 38 }, rank: 18, place: 'dental', locus: [300, 1400, 2700], k: 0.45 },
  S: { cls: 'fric', voiced: false, f: [320, 1390, 2530], b: [200, 80, 200], inh: 105, min: 60, av: 0, ah: 0, af: 60, par: { a2: 0, a3: 0, a4: 0, a5: 48, a6: 60, ab: 0 }, rank: 18, place: 'alveolar', locus: [300, 1700, 2700], k: 0.4 },
  Z: { cls: 'fric', voiced: true, f: [240, 1390, 2530], b: [70, 60, 180], inh: 75, min: 40, av: 50, ah: 0, af: 56, par: { a2: 0, a3: 0, a4: 0, a5: 48, a6: 58, ab: 0 }, rank: 18, place: 'alveolar', locus: [300, 1700, 2700], k: 0.4 },
  SH: { cls: 'fric', voiced: false, f: [300, 1840, 2750], b: [200, 100, 300], inh: 105, min: 80, av: 0, ah: 0, af: 60, par: { a2: 0, a3: 67, a4: 60, a5: 56, a6: 50, ab: 0 }, rank: 18, place: 'postalveolar', locus: [300, 1800, 2400], k: 0.3 },
  ZH: { cls: 'fric', voiced: true, f: [300, 1840, 2750], b: [70, 100, 250], inh: 70, min: 40, av: 50, ah: 0, af: 56, par: { a2: 0, a3: 65, a4: 58, a5: 54, a6: 48, ab: 0 }, rank: 18, place: 'postalveolar', locus: [300, 1800, 2400], k: 0.3 },
  HH: { cls: 'aspir', voiced: false, f: [450, 1450, 2450], b: [300, 160, 300], inh: 80, min: 20, av: 0, ah: 60, af: 0, rank: 0, place: 'glottal', transparent: true },
  // ---- stops (closure + burst; aspiration is applied to the following segment) ----
  P: { cls: 'stop', voiced: false, f: [400, 1100, 2150], b: [300, 150, 220], inh: 85, min: 50, av: 0, ah: 0, af: 0, burst: { ms: 8, af: 58, par: { a2: 0, a3: 0, a4: 0, a5: 0, a6: 0, ab: 60 } }, rank: 25, place: 'labial', locus: [250, 800, 2100], k: 0.35 },
  B: { cls: 'stop', voiced: true, f: [200, 1100, 2150], b: [60, 110, 130], inh: 85, min: 60, av: 0, ah: 0, af: 0, burst: { ms: 6, af: 52, par: { a2: 0, a3: 0, a4: 0, a5: 0, a6: 0, ab: 56 } }, rank: 25, place: 'labial', locus: [250, 800, 2100], k: 0.35 },
  T: { cls: 'stop', voiced: false, f: [400, 1600, 2600], b: [300, 120, 250], inh: 75, min: 50, av: 0, ah: 0, af: 0, burst: { ms: 12, af: 60, par: { a2: 0, a3: 0, a4: 38, a5: 50, a6: 56, ab: 0 } }, rank: 25, place: 'alveolar', locus: [250, 1800, 2700], k: 0.4 },
  D: { cls: 'stop', voiced: true, f: [200, 1600, 2600], b: [60, 100, 170], inh: 75, min: 50, av: 0, ah: 0, af: 0, burst: { ms: 8, af: 54, par: { a2: 0, a3: 0, a4: 36, a5: 47, a6: 52, ab: 0 } }, rank: 25, place: 'alveolar', locus: [250, 1800, 2700], k: 0.4 },
  K: { cls: 'stop', voiced: false, f: [350, 1800, 2400], b: [280, 160, 330], inh: 80, min: 60, av: 0, ah: 0, af: 0, burst: { ms: 16, af: 60, par: { a2: 30, a3: 56, a4: 50, a5: 36, a6: 0, ab: 0 } }, rank: 25, place: 'velar', locus: [250, 1900, 2400], k: 0.55 },
  G: { cls: 'stop', voiced: true, f: [200, 1800, 2400], b: [60, 150, 280], inh: 80, min: 60, av: 0, ah: 0, af: 0, burst: { ms: 10, af: 54, par: { a2: 30, a3: 54, a4: 48, a5: 34, a6: 0, ab: 0 } }, rank: 25, place: 'velar', locus: [250, 1900, 2400], k: 0.55 },
  // ---- affricates (closure + burst + postalveolar frication) ----------------
  CH: { cls: 'affric', voiced: false, f: [350, 1800, 2820], b: [200, 90, 300], inh: 70, min: 50, av: 0, ah: 0, af: 60, par: { a2: 0, a3: 67, a4: 60, a5: 56, a6: 50, ab: 0 }, burst: { ms: 8, af: 60, par: { a2: 0, a3: 50, a4: 50, a5: 48, a6: 46, ab: 0 } }, rank: 25, place: 'postalveolar', locus: [300, 1800, 2400], k: 0.3, fricFrac: 0.6 },
  JH: { cls: 'affric', voiced: true, f: [260, 1800, 2820], b: [60, 80, 270], inh: 50, min: 50, av: 0, ah: 0, af: 56, par: { a2: 0, a3: 65, a4: 58, a5: 54, a6: 48, ab: 0 }, burst: { ms: 6, af: 54, par: { a2: 0, a3: 48, a4: 48, a5: 46, a6: 44, ab: 0 } }, rank: 25, place: 'postalveolar', locus: [300, 1800, 2400], k: 0.3, fricFrac: 0.6 },
  // ---- flap -----------------------------------------------------------------
  DX: { cls: 'flap', voiced: true, f: [320, 1650, 2600], b: [100, 120, 250], inh: 20, min: 20, av: 50, ah: 0, af: 0, rank: 8, place: 'alveolar', locus: [300, 1700, 2600], k: 0.5 },
};

// silence pseudo-phoneme used for pauses
export const PAUSE = '_';
PHONEMES[PAUSE] = { cls: 'pause', voiced: false, f: [500, 1500, 2500], b: [100, 100, 100], inh: 200, min: 200, av: 0, ah: 0, af: 0, rank: 0, transparent: true };

export const VOWEL_CLASSES = new Set(['vowel', 'diph']);
export const isVowel = (p) => VOWEL_CLASSES.has(PHONEMES[p]?.cls);
export const isSonorant = (p) => ['vowel', 'diph', 'glide', 'liquid', 'nasal', 'flap'].includes(PHONEMES[p]?.cls);
export const isObstruent = (p) => ['fric', 'stop', 'affric', 'aspir'].includes(PHONEMES[p]?.cls);
export const isConsonant = (p) => p !== PAUSE && PHONEMES[p] && !isVowel(p);

// ARPAbet symbols accepted from CMUdict / users; AH0 → AX, ER0 → AXR, IH0 → IX (reduced)
export const ARPABET = Object.keys(PHONEMES).filter((p) => p !== PAUSE);

/**
 * Parse an ARPAbet token like "AH0", "ER1", "T" into {ph, stress}.
 * stress: 0 unstressed, 1 primary, 2 secondary, -1 not a vowel.
 * Returns null for unknown symbols.
 */
export function parseArpabet(tok) {
  const m = /^([A-Z]+)([012])?$/.exec(String(tok).toUpperCase());
  if (!m) return null;
  let [, ph, s] = m;
  if (!PHONEMES[ph] || ph === PAUSE) return null;
  let stress = s === undefined ? -1 : Number(s);
  if (isVowel(ph)) {
    if (stress === -1) stress = 1; // vowel without digit: assume stressed
    if (stress === 0) {
      if (ph === 'AH') ph = 'AX';
      else if (ph === 'ER') ph = 'AXR';
    }
  } else stress = -1;
  return { ph, stress };
}

/** Render a phoneme list back to ARPAbet text with stress digits. */
export function toArpabet(list) {
  return list
    .map(({ ph, stress }) => {
      if (!isVowel(ph)) return ph;
      let base = ph;
      if (ph === 'AX') base = 'AH';
      if (ph === 'AXR') base = 'ER';
      if (ph === 'IX') base = 'IH';
      return base + (stress < 0 ? 1 : stress);
    })
    .join(' ');
}
