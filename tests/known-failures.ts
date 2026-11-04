/**
 * Expected failures (docs/VISION.md: keep failures visible). Each entry names one check EXACTLY, why
 * it fails, and which stage owns the fix. A listed check that fails prints XFAIL and does not fail
 * the suite; a listed check that PASSES prints XPASS and fails the suite (remove it from this list).
 * The requirement itself stays: the owner stage must make the check pass.
 */
export interface KnownFailure { owner: string; reason: string }

const PRESETS = 'scripted excitation bursts tuned on the old mechanics (MyoArm forces 2–10× too strong in the forearm and hand; PT supinating at the playing posture); Stage B corrected both, so the bursts no longer produce the scripted notes';

export const KNOWN_FAILURES: Record<string, KnownFailure> = {
  // scripted technique presets (Phase 4) — to be re-derived on the corrected mechanics (after Stage C)
  'arm-weight drop: E4 sounds (only E4)': { owner: 'presets (after Stage C)', reason: `${PRESETS}; the drop now also catches D#4` },
  'forearm rotation: two pronation strokes sound C4 twice (thumb), nothing else': { owner: 'presets (after Stage C)', reason: `${PRESETS}; with PT now pronating (566 N) the strokes overshoot onto D4 (C4 D4 C4 D4 D4)` },
  'forearm rotation: the stronger pronator burst gives the louder note': { owner: 'presets (after Stage C)', reason: PRESETS },
  // Stage B finding: tendon slack lengths derived from this model's geometry put several fibres
  // below 0.4 L0 at combined joint extremes
  'elastic-tendon muscles: fibres stay within 0.4–1.7 L0 over the sampled joint ranges (rigid-tendon estimate)': { owner: 'open (Stage B finding: tendon slack lengths vs path excursions)', reason: 'at the extreme combined wrist+finger postures of the sampled range, 11 muscles reach 0.16–0.39 L0 (rigid-tendon estimate), below the ≈ 0.4–0.5 L0 sarcomere limit; forces at such combined extremes are unreliable; the piano postures are mid-range' },
  // Stage B: the restored MoBL pronator-teres path has the right sign and shape everywhere, but its
  // lever is larger than the cadaver data; it is deliberately NOT fitted to these validation data
  'pronator-teres pronation moment arm at 50–90° pronation vs Haugstvedt 2001 (restored MoBL path; nothing fitted)': { owner: 'open (pronator-teres geometry beyond MoBL; needs an independent source)', reason: 'the restored MoBL path overestimates the lever by 2.3–3.4 mm at 50–70° pronation (3.4 mm at 60°, allowance 3 mm); pronation moments of PT in the playing range are therefore too large by up to ≈ 2×, and claims resting on PT strength there are limited accordingly' },
};
