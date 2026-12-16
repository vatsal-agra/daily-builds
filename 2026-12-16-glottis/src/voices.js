// Voice presets. A voice changes the vocal-tract length (formant scale), the glottal
// source (F0, open quotient, spectral tilt, breathiness) and the pitch range.

export const VOICES = {
  male: { description: 'adult male, the reference voice', f0: 110, range: 1, formantScale: 1, f1Scale: 1, bwScale: 1, oq: 0.5, tl: 2, breath: 46, jitter: 0.01 },
  female: { description: 'adult female: shorter tract, higher pitch, breathier source', f0: 200, range: 1.05, formantScale: 1.15, f1Scale: 1.12, bwScale: 1.15, oq: 0.62, tl: 10, breath: 38, jitter: 0.008 },
  child: { description: 'child: much shorter tract, high pitch', f0: 270, range: 1.15, formantScale: 1.3, f1Scale: 1.25, bwScale: 1.3, oq: 0.6, tl: 10, breath: 36, jitter: 0.008 },
  giant: { description: 'very long tract, very low pitch', f0: 62, range: 0.8, formantScale: 0.82, f1Scale: 0.85, bwScale: 0.9, oq: 0.45, tl: 4, breath: 0, jitter: 0.015 },
  whisper: { description: 'no voicing: aspiration noise through the same vocal tract', f0: 110, range: 1, formantScale: 1.02, f1Scale: 1.05, bwScale: 1.1, oq: 0.5, tl: 6, breath: 0, whisper: true, jitter: 0 },
  robot: { description: 'monotone impulse-train source, no jitter', f0: 95, range: 0, formantScale: 1, f1Scale: 1, bwScale: 0.8, oq: 0.5, tl: 0, breath: 0, monotone: true, source: 'impulse', jitter: 0, shimmer: 0 },
};

export function getVoice(name = 'male') {
  const v = VOICES[String(name).toLowerCase()];
  if (!v) throw new Error(`unknown voice "${name}" (choose: ${Object.keys(VOICES).join(', ')})`);
  return v;
}
