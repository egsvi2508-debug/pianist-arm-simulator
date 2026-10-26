/**
 * Expected failures (docs/VISION.md: keep failures visible). Each entry names one check EXACTLY, why
 * it fails, and which stage owns the fix. A listed check that fails prints XFAIL and does not fail
 * the suite; a listed check that PASSES prints XPASS and fails the suite (remove it from this list).
 * The requirement itself stays: the owner stage must make the check pass.
 */
export interface KnownFailure { owner: string; reason: string }

const STRENGTH = 'Stage B replaced MyoArm muscle forces with the documented MoBL/Jacobson forces (forearm and hand muscles 2–10× weaker); this was tuned on the old, over-strong muscles';

export const KNOWN_FAILURES: Record<string, KnownFailure> = {
  // Stage B finding: tendon slack lengths derived from this model's geometry (3–5 cm longer than
  // Holzbaur's for the extensors and thumb muscles) put several fibres below 0.4 L0 at combined joint extremes
  'elastic-tendon muscles: fibres stay within 0.4–1.7 L0 over the sampled joint ranges (rigid-tendon estimate)': { owner: 'open (Stage B finding: tendon slack lengths vs path excursions)', reason: 'at the extreme combined wrist+finger postures of the sampled range, 11 muscles reach 0.16–0.39 L0 (rigid-tendon estimate), below the ≈ 0.4–0.5 L0 sarcomere limit; forces at such combined extremes are unreliable; the piano postures are mid-range' },
  // Stage B energy audit: lateral-band DIP extension is applied from the intrinsic muscles' tension,
  // but MuJoCo's native intrinsic muscles cannot include that DIP excursion in their own length
  'lateral bands: DIP excursion omitted from the intrinsic muscle length (documented approximation; with constant force the band torque does no net work)': { owner: 'open (route the lateral-band tendons over the DIP in the model geometry)', reason: 'the omitted DIP excursion (lever × full DIP range) reaches 12 % of an intrinsic muscle’s length envelope (allowance 10 %, set before measuring): the intrinsic force–length/velocity response ignores DIP motion' },
  // Stage B documented discrepancy: MyoArm's pronator-teres path reverses beyond ≈ 65° pronation; a
  // bone-derived wrap on the radius shaft did not reproduce the data on any side (insertion on the bone surface)
  'pronator teres still pronates at 70° pronation (Haugstvedt: −2.2 mm)': { owner: 'open (needs a better pronator-teres path model)', reason: 'model +1.5 mm (supinating) vs measured −2.2 mm; claims about pronation at ≥ 65° must rely on pronator quadratus (−4.4 mm, close to the data) and are limited accordingly' },
  // scripted technique presets (Phase 4) — to be re-derived on the corrected mechanics (after Stage C/D)
  'arm-weight drop: E4 sounds (only E4)': { owner: 'presets (after Stage C)', reason: STRENGTH },
  'forearm rotation: two pronation strokes sound C4 twice (thumb), nothing else': { owner: 'presets (after Stage C)', reason: `${STRENGTH} (the strokes relied on pronator quadratus at 285 N; documented 76 N)` },
  'forearm rotation: the stronger pronator burst gives the louder note': { owner: 'presets (after Stage C)', reason: STRENGTH },
  'five fingers: C D E F G each sound once, in order': { owner: 'presets (after Stage C)', reason: STRENGTH },
  'five fingers: strikes ≈ 1.3 s apart (the timeline’s pace)': { owner: 'presets (after Stage C)', reason: STRENGTH },
};
