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
  // Exposed in Stage C: the restored FDP3 via point (vendor path defect) removed the FDP3 bowstring
  // whose extra passive PIP flexion had masked how strongly the simplified hood transmission extends
  // the PIP when EDC alone extends the MCP
  'EDC3 alone (no intrinsics): MCP extends, PIP does not — the "EDC claw"': { owner: 'open (extensor-hood transmission estimates, docs/STAGE_B.md)', reason: 'with EDC3 at 40 % the PIP extends 3.0° (allowance 2°) and the DIP 8°; not a controller effect (pre-Stage C hold settings: 3.4°); the hood coefficients are estimates (cp = 0.6 at extended MCP) and were not re-tuned to this qualitative check' },
  // Stage C gate, still open: after a 5 N, 50 ms push on the hand the arm recovers within 0.25–0.5 s
  // but the lightly held fingers ring for ≈ 1.3 s (tips 3–8 mm off), so E2/E3 (and the T2 key dip
  // after vertical pushes) are not yet met 0.5 s after the push
  'T1, E7: criteria still met 0.5 s after a 5 N, 50 ms push on the hand (±x ±y ±z)': { owner: 'Stage C (open: finger push recovery)', reason: 'finger recovery takes ≈ 1.3 s; doubling the finger feedback stiffness helps but does not meet E2/E3, tripling it breaks the unperturbed hold; needs a different stabilisation (e.g. co-contraction / intrinsic stiffness) rather than gain tuning' },
  'T2, E7: criteria still met 0.5 s after a 5 N, 50 ms push on the hand (±x ±y ±z)': { owner: 'Stage C (open: finger push recovery)', reason: 'as T1; in addition, vertical pushes make a key dip 1.7–3.9 mm during the evaluation window' },
  // Stage B finding: tendon slack lengths derived from this model's geometry put several fibres
  // below 0.4 L0 at combined joint extremes
  'elastic-tendon muscles: fibres stay within 0.4–1.7 L0 over the sampled joint ranges (rigid-tendon estimate)': { owner: 'open (Stage B finding: tendon slack lengths vs path excursions)', reason: 'at the extreme combined wrist+finger postures of the sampled range, 11 muscles reach 0.16–0.39 L0 (rigid-tendon estimate), below the ≈ 0.4–0.5 L0 sarcomere limit; forces at such combined extremes are unreliable; the piano postures are mid-range' },
  // Stage B: the restored MoBL pronator-teres path has the right sign and shape everywhere, but its
  // lever is larger than the cadaver data; it is deliberately NOT fitted to these validation data
  'pronator-teres pronation moment arm at 50–90° pronation vs Haugstvedt 2001 (restored MoBL path; nothing fitted)': { owner: 'open (pronator-teres geometry beyond MoBL; needs an independent source)', reason: 'the restored MoBL path overestimates the lever by 2.3–3.4 mm at 50–70° pronation (3.4 mm at 60°, allowance 3 mm); pronation moments of PT in the playing range are therefore too large by up to ≈ 2×, and claims resting on PT strength there are limited accordingly' },
};
