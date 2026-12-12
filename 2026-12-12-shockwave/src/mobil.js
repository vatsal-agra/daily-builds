// MOBIL lane-change model ("Minimizing Overall Braking Induced by Lane changes",
// Kesting, Treiber & Helbing, Transp. Res. Rec. 1999, 2007).
//
// A change from the current lane to a target lane happens iff
//   safety:    ã_n >= -b_safe                    (new follower is not forced to brake hard)
//   incentive: ã_c - a_c + p[(ã_n - a_n) + (ã_o - a_o)] > Δa_th + bias
// where c = changing vehicle, n = new follower, o = old follower, a = current
// acceleration, ã = acceleration after the hypothetical change, p = politeness.

export const MOBIL_DEFAULTS = {
  politeness: 0.2,    // p
  threshold: 0.1,     // Δa_th (m/s²)
  biasRight: 0.2,     // keep-right rule: changes to the right are easier by this much (m/s²)
  mandatoryBias: 6,   // added to the incentive when the current lane ends ahead
  minGap: 0.5,        // physical gap needed on both sides (m)
  cooldown: 5,        // seconds between lane changes for one vehicle (3 s gave twitchy pass-and-return)
};

/**
 * Pure MOBIL decision. All accelerations are supplied by the caller (the simulator
 * computes them with the IDM on hypothetical configurations), so the rule itself is
 * independently testable.
 *   d = { ac, acNew, an, anNew, ao, aoNew, bsafeN, toRight, mandatory, hasN, hasO }
 * Returns { change, incentive, safe }.
 */
export function mobilDecision(d, opts = MOBIL_DEFAULTS) {
  const o = { ...MOBIL_DEFAULTS, ...opts };
  const safe = !d.hasN || d.anNew >= -d.bsafeN;
  const p = d.mandatory ? 0 : o.politeness;
  const followerTerms = (d.hasN ? d.anNew - d.an : 0) + (d.hasO ? d.aoNew - d.ao : 0);
  let incentive = d.acNew - d.ac + p * followerTerms;
  let bias = d.toRight ? -o.biasRight : o.biasRight;
  if (d.mandatory) bias -= o.mandatoryBias;
  return { change: safe && incentive > o.threshold + bias, incentive, safe };
}
