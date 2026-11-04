import { authorArchitectureParameters } from '../src/shared/muscle-architecture';
/**
 * SINGLE SOURCE OF TRUTH for every physical number in the simulation.
 * SI units (m, kg, s, N, rad) unless the `unit` field says otherwise.
 * The MuJoCo models are generated from this file by tools/build-model.ts.
 *
 * World frame: z up, x along the keyboard (bass → treble), +y from the player toward the
 * fallboard, front edge of the white keys at y = 0, floor at z = 0.
 */
import { q } from './quantity';

const STEINWAY_REG = 'Typical grand regulating spec (Steinway factory values as widely quoted in piano-technician literature, e.g. PTG guides; not checked against a primary Steinway document)';
const STANWOOD = 'D. Stanwood, touchweight metrology articles, Piano Technicians Journal, 1990s (definitions: DW, UW, balance weight BW=(DW+UW)/2, friction F=(DW-UW)/2)';
const DELEVA = 'P. de Leva, "Adjustments to Zatsiorsky–Seluyanov’s segment inertia parameters", J. Biomech. 29(9), 1996, Table 4 (male)';
const ASKENFELT = 'A. Askenfelt & E. Jansson, "From touch to string vibrations I–III", J. Acoust. Soc. Am. 88(1), 1990 & 90(5), 1991';

export const SIM = {
  physics: {
    timestep: q(0.001, 's', 'ESTIMATE: 1 ms resolves hammer–string contact (2–4 ms, Askenfelt & Jansson 1991) with ≥2 steps; MyoSuite uses 2 ms for the arm'),
    integrator: q('implicitfast', '-', 'MuJoCo docs: implicitfast recommended for models with stiff damping/actuators'),
    gravity: q(9.81, 'm/s^2', 'standard gravity'),
    sleepTolerance: q(1e-4, 'm/s', 'ESTIMATE: idle piano keys (key + hammer islands slower than this) are put to sleep (MuJoCo island sleeping) — frozen exactly at rest, woken by any contact; saves the work of ~40 resting actions per step'),
  },

  piano: {
    // ---------------- keyboard geometry ----------------
    whiteKeyPitch: q(0.0235, 'm', 'User brief; 7 × 23.5 = 164.5 mm per octave, within the 164–165 mm standard octave span (e.g. Steinway, Yamaha grand specs)'),
    keyGap: q(0.0010, 'm', 'ESTIMATE: typical ~1 mm gap between adjacent key tops (measured on grand keyboards)'),
    whiteVisibleLength: q(0.150, 'm', 'User brief; typical grand white key visible length 145–152 mm'),
    whiteHeadFrontHeight: q(0.0125, 'm', 'ESTIMATE: visible height of the white key front face (keytop + stick front), typical 12–14 mm'),
    blackBaseWidth: q(0.0137, 'm', 'ESTIMATE: typical black key width at its base ≈ 13–14 mm'),
    blackTopWidth: q(0.0100, 'm', 'ESTIMATE: typical black key top width ≈ 9.5–10.5 mm (tapered sides)'),
    blackVisibleLength: q(0.095, 'm', 'ESTIMATE: typical black key length ≈ 95 mm'),
    blackHeightAboveWhite: q(0.0125, 'm', 'ESTIMATE: black key top ≈ 12–13 mm above the white key surface'),
    blackFrontBevel: q(0.008, 'm', 'ESTIMATE: length of the sloped front of a black key'),
    keyTopHeightAboveFloor: q(0.725, 'm', 'ESTIMATE: grand piano white-key surface height ≈ 72–74 cm (manufacturer specs vary)'),
    keyStickHeight: q(0.023, 'm', 'ESTIMATE: grand key stick height ≈ 22–25 mm'),
    keyTopThickness: q(0.0030, 'm', 'ESTIMATE: keytop (ivory/acrylic) thickness ≈ 2–3 mm'),
    lowestMidi: q(21, 'MIDI note', 'Standard 88-key piano: A0 = MIDI 21'),
    highestMidi: q(108, 'MIDI note', 'Standard 88-key piano: C8 = MIDI 108'),

    // ---------------- key lever ----------------
    keyFrontToBalanceRail: q(0.245, 'm', 'ESTIMATE: grand key front-to-balance-rail ≈ 230–260 mm'),
    blackBalanceRailOffset: q(0.012, 'm', 'ESTIMATE: black-key balance pins sit ≈ 10–15 mm behind the white-key pins'),
    balanceRailToCapstan: q(0.115, 'm', 'ESTIMATE: grand key ratio ≈ 2.1 : 1 (front lever : capstan lever)'),
    balanceRailToKeyEnd: q(0.225, 'm', 'ESTIMATE: grand keys ≈ 450–500 mm long overall'),
    woodDensity: q(415, 'kg/m^3', 'USDA Forest Products Laboratory, Wood Handbook (FPL-GTR-282, 2021), Table 5-3a: basswood specific gravity 0.37 at 12 % MC → ≈ 415 kg/m³'),
    leadPositionFromFront: q(0.060, 'm', 'ESTIMATE: key leads sit in the front half of the key, typically 40–100 mm from the front'),
    wippenEquivalentMass: q(0.012, 'kg', 'ESTIMATE: share of wippen weight borne by the capstan (wippen ≈ 25 g pivoted at its flange)'),
    keyDip: q(0.0100, 'm', `${STEINWAY_REG}: key dip ≈ 0.39–0.40 in (≈ 10 mm); user brief`),
    downWeight: q(0.050, 'kg', `${STANWOOD}; user brief "about 50 g"`),
    upWeight: q(0.024, 'kg', `${STANWOOD}: typical regulated grand UW 20–27 g`),
    playingPointFromFront: q(0.010, 'm', `${STANWOOD}: touchweight measured near the front edge of the key (≈ 10–13 mm back)`),
    frictionAllowance: q(0.0018, 'kg at the playing point', 'CALIBRATED: the touchweight test measures (DW−UW)/2 ≈ 1.8 g above the bushing Coulomb friction (flange/repetition damping, finite test time); the bushing friction is reduced by this amount so the MEASURED friction matches the 13 g target'),
    balanceAllowance: q(0.0012, 'kg at the playing point', 'CALIBRATED: measured balance weight is ≈ 1.2 g below the static design value (repetition-spring and hammer-angle effects); leads are sized for BW + this allowance'),
    bushingFrictionStiffness: q([0.002, 1.0] as [number, number], '[timeconst s, dampratio]', 'ESTIMATE: regularisation of the key-bushing Coulomb friction; MuJoCo default (20 ms) lets a key creep several mm/s below its friction limit, 2 ms keeps creep < 0.1 mm/s (closer to real stiction)'),
    keyJointDamping: q(0.0005, 'N·m·s/rad', 'ESTIMATE: small viscous loss in the balance-rail and front-rail bushings'),
    frontRailFelt: q([0.002, 1.0] as [number, number], '[timeconst s, dampratio]', 'ESTIMATE: front-rail punching felt — firm, critically damped; tuned so a 30 N press compresses it < 0.5 mm and the key does not bounce'),
    backRailFelt: q([0.006, 1.0] as [number, number], '[timeconst s, dampratio]', 'ESTIMATE: back-rail cloth — softer than the punching'),

    // ---------------- hammer & action ----------------
    blowDistance: q(0.045, 'm', `${STEINWAY_REG}: hammer blow distance ≈ 1¾ in (44.5 mm); user brief "about 45 mm"`),
    letOffDistance: q(0.0020, 'm', `${STEINWAY_REG}: let-off ≈ 1/16–1/8 in (1.6–3 mm) from the string`),
    aftertouch: q(0.0010, 'm', 'ESTIMATE: key travel remaining after let-off ≈ 0.5–1.5 mm (user brief "about 1 mm")'),
    checkingDistance: q(0.016, 'm', `${STEINWAY_REG}: hammer checks ≈ 5/8 in (16 mm) from the string`),
    hammerStrikeRadius: q(0.130, 'm', 'ESTIMATE: grand hammer flange centre to striking point ≈ 125–135 mm'),
    hammerFlangeHeight: q(0.080, 'm', 'ESTIMATE: hammer flange centre above the white key surface (action stack height)'),
    hammerHeadMassBass: q(0.0115, 'kg', 'ESTIMATE: grand hammer head mass ≈ 11–12 g at A0 (typical strike-weight curves, Stanwood)'),
    hammerHeadMassTreble: q(0.0060, 'kg', 'ESTIMATE: grand hammer head mass ≈ 6 g at C8'),
    hammerShankMass: q(0.0035, 'kg', 'ESTIMATE: hornbeam/maple shank + flange-side parts ≈ 3–4 g'),
    hammerHeadHeight: q(0.032, 'm', 'ESTIMATE: hammer head (moulding + felt) height ≈ 30–35 mm'),
    knuckleDrop: q(0.007, 'm', 'ESTIMATE: knuckle centre below the shank centre line'),
    knuckleRadius: q(0.0055, 'm', 'ESTIMATE: grand knuckle radius ≈ 5–6 mm'),
    hammerRestRailGap: q(0.0005, 'm', 'ESTIMATE: shank clears the hammer rest rail by ≈ 0.5 mm when resting on the jack'),
    jackContact: q([0.002, 1.0] as [number, number], '[timeconst s, dampratio]', 'ESTIMATE: buckskin knuckle on jack — firm and well damped (2 ms is the stiffest the 1 ms step allows); softer values let the jack "catapult" the hammer in hard blows'),
    stringContact: q([0.002, 0.35] as [number, number], '[timeconst s, dampratio]', 'ESTIMATE: soft limit used only as a backstop several mm beyond the string (the hammer–string impact itself is the felt law below)'),
    feltExponentBass: q(2.3, '-', 'A. Chaigne & A. Askenfelt, J. Acoust. Soc. Am. 95(2), 1994; A. Stulov 1995: hammer felt F = K·δ^p with p ≈ 2.2–2.5 in the bass'),
    feltExponentTreble: q(3.0, '-', 'Chaigne & Askenfelt 1994 / Stulov 1995: p rises to ≈ 3 (harder felt) in the treble'),
    feltHysteresis: q(0.45, 's/m', 'ESTIMATE: Hunt–Crossley damping α in F = K·δ^p·(1+α·δ̇) giving velocity-dependent rebound (felt hysteresis, Stulov 1995)'),
    contactTimeBass: q(0.004, 's', `${ASKENFELT}: hammer–string contact ≈ 4 ms in the bass at mf`),
    contactTimeTreble: q(0.0008, 's', `${ASKENFELT}: contact < 1 ms in the high treble`),
    letoffBumpWeight: q(0.010, 'kg at the playing point', 'ESTIMATE: the jack tender meeting the let-off button adds a "notch" of resistance (≈ 8–15 g) just before let-off'),
    letoffBumpTravel: q(0.0006, 'm at the key front', 'ESTIMATE: key travel over which the let-off notch is felt'),
    backcheckContact: q([0.002, 3.0] as [number, number], '[timeconst s, dampratio]', 'ESTIMATE: leather/felt backcheck — overdamped so it absorbs the rebound instead of returning it (real backchecks hold the hammer tail by friction)'),
    repetitionSpringStiffness: q(4.0, 'N·m/rad (about the hammer flange)', 'ESTIMATE: initial stiffness of the preloaded repetition spring — holds the hammer within ≈ 0.5 mm of its drop height'),
    repetitionSpringMaxFactor: q(1.3, '× hammer weight torque', 'ESTIMATE: preloaded repetition spring saturates at ≈ 1.3× the hammer weight, so a checked hammer rises slowly when the key is partly released (regulating practice)'),
    repetitionSpringDamping: q(0.03, 'N·m·s/rad', 'ESTIMATE: repetition lever felt + spring damping, ≈ 0.6 of critical for a hammer on the 4 N·m/rad spring, so the hammer does not bounce on the lever'),
    repetitionLeverHeight: q(0.0008, 'm (at the hammer crown)', 'ESTIMATE: repetition lever regulated slightly above the jack top so the jack can slip back under the knuckle; expressed as hammer-crown height'),
    repetitionDrop: q(0.0010, 'm', 'ESTIMATE: hammer drop after let-off before the repetition lever supports it ≈ 1–2 mm (regulating spec "drop")'),
    backcheckFriction: q(0.03, 'N·m (about the hammer flange)', 'ESTIMATE: friction of the hammer tail wedged in the backcheck leather; ≈ 2× the hammer weight torque so the checked hammer is held'),
    hammerFlangeDamping: q(0.00002, 'N·m·s/rad', 'ESTIMATE: small flange-centre friction modelled as viscous loss'),

    // ---------------- dampers ----------------
    damperLiftFraction: q(0.45, 'fraction of dip', `${STEINWAY_REG}: dampers begin lifting near half of the key stroke`),
    damperEquivalentMass: q(0.008, 'kg at key front', 'ESTIMATE: damper weight felt at the key front from pickup on (≈ 8 g); the underlever spring below adds a ramp'),
    damperSpringRate: q(11, 'N/m (at the damper)', 'ESTIMATE: damper underlever spring — adds ≈ 5 g at the key front by the bottom of the stroke, so the pickup ramps rather than steps'),
    highestDampedMidi: q(89, 'MIDI note', 'ESTIMATE: grands have dampers up to about F6 (MIDI 89); keys above ring freely'),
    damperTravelLimit: q(0.012, 'm', 'ESTIMATE: damper lift travel limit (damper stop rail)'),

    // ---------------- strings ----------------
    hammerVelocitySoft: q(0.5, 'm/s', `${ASKENFELT}: hammer velocity ≈ 0.5–1 m/s at pp`),
    hammerVelocityLoud: q(6.0, 'm/s', `${ASKENFELT}: hammer velocity ≈ 4–6+ m/s at ff`),

    // ---------------- virtual test finger (debug press tool, Phase 1 tests) ----------------
    testFingerDamping: q(10, 'N·s/m', 'ESTIMATE: effective viscous damping of a fingertip pad + finger pressing a key (finger impedance studies report ~1–20 N·s/m depending on co-contraction); a pure force source cannot absorb the backcheck kick'),

    // ---------------- which keys are physical in the arm model ----------------
    armSimulatedLowMidi: q(53, 'MIDI note', 'ESTIMATE: F3 — lowest key a fixed-torso right arm reaches comfortably; keys below are simulated in the piano-only model'),
    armSimulatedHighMidi: q(96, 'MIDI note', 'ESTIMATE: C7 — highest key the right arm reaches'),

    // ---------------- case (visual + collision) ----------------
    caseLength: q(2.11, 'm', 'Steinway Model B (211 cm) — a common 7-ft grand'),
    caseWidth: q(1.48, 'm', 'Steinway Model B width ≈ 148 cm'),
    cheekBlockWidth: q(0.115, 'm', 'ESTIMATE: (case width − 52 white keys × 23.5 mm)/2 ≈ 13 cm minus rim thickness'),
    fallboardFrontY: q(0.152, 'm', 'ESTIMATE: fallboard face ≈ 2 mm behind the end of the visible white key'),
    keySlipHeight: q(0.045, 'm', 'ESTIMATE: key slip (front rail cover) height'),
    lidPropAngle: q(0.52, 'rad', 'ESTIMATE: lid on the long prop stick ≈ 30°'),
  },

  // ======================================================================= PHASE 3: MUSCLES
  muscles: {
    // ---- compliant-tendon Hill model (Millard et al. 2013-style damped equilibrium) for the
    //      long-tendon extrinsic muscles of the wrist and fingers; others keep MuJoCo's rigid-tendon muscle
    activationTime: q(0.010, 's', 'Thelen 2003 / Millard et al. 2013: activation time constant ≈ 10 ms'),
    deactivationTime: q(0.040, 's', 'Thelen 2003 / Millard et al. 2013: deactivation time constant ≈ 40 ms'),
    maxShorteningVelocity: q(10, 'L0/s', 'Zajac 1989: v_max ≈ 10 optimal fibre lengths per second'),
    tendonStrainAtFmax: q(0.04, '-', 'Zajac 1989 (3.3 %), Millard et al. 2013 (4.9 %): tendon strain at F0 ≈ 3–5 %'),
    fiberDamping: q(0.1, 'F0 per (L0·vmax/s)', 'Millard et al. 2013: fibre damping β = 0.1 in the damped equilibrium model'),
    activeFLWidth: q(0.45, '-', 'Thelen 2003: Gaussian active force–length width γ = 0.45'),
    passiveFiberStrainAtF0: q(0.6, '-', 'Thelen 2003: passive fibre strain at F0 = 0.6 (young adults)'),
    /** optimal fibre length (m) and pennation (rad) of the compliant muscles. Max isometric force comes from MyoArm (Holzbaur 2005). */
    compliant: q({
      ...authorArchitectureParameters(),
    } as Record<string, [number, number]>, '[L0 m, pennation rad]', 'All 25 elastic-tendon muscles from traceable measurements (src/shared/muscle-architecture.ts): 19 from Lieber’s author compilation (Table 1.3; final 1992 journal table not inspected), the 5 wrist muscles (FCR, FCU, ECRL, ECRB, ECU) from the original Lieber, Fazeli & Botte 1990 Table I (read directly), and the pronator teres from Holzbaur et al. 2005 Table 1 (Murray et al. 2000 data, already at 2.7 µm; PT is elastic-tendon so that its restored MoBL path length can drive it, see pathRestoration). Lieber’s fibre lengths are normalised to 2.2 µm sarcomere length; Hill L0 = measured × 2.7/2.2 (optimal sarcomere length 2.7 µm, Holzbaur et al. 2005 convention), which reproduces Holzbaur’s Table 1. Tendon slack length is derived from the model geometry (fibres at optimal length at a set fraction of the MTU excursion)'),
    /** MoBL-ARMS path points that the MuJoCo port (MyoArm) froze, restored in src/physics/mobl-path.ts */
    pathRestoration: q({
      PT: {
        joint: 'pro_sup_r', before: 'PT-P2_r', moving: 'PT-P3_r', conditional: 'PT-P4_r', after: 'PT-P5_r',
        movingQ: [-1.5708, 1.5708], movingX: [0.01884, 0.00554], movingY: [-0.06086, -0.06946], movingZ: [0.00506, -0.00944],
        conditionalRange: [-1.5708, 0.509636], blendHalfWidth: 0.0436,
      },
    } as Record<string, { joint: string; before: string; moving: string; conditional: string; after: string; movingQ: [number, number]; movingX: [number, number]; movingY: [number, number]; movingZ: [number, number]; conditionalRange: [number, number]; blendHalfWidth: number }>,
    '{site/joint names; movingQ rad; movingX/Y/Z m in the parent (ulna) frame; conditionalRange rad; blendHalfWidth rad}',
    'MOBL_ARMS_41.osim (Holzbaur, Murray & Delp 2005 MoBL-ARMS, OpenSim 4.1 distribution): PT-P3 is a MovingPathPoint on the ulna, linear in pro_sup between the two tabulated ends; PT-P4 is a ConditionalPathPoint on the radius, active for pro_sup in conditionalRange. MyoArm froze P3 at its pro_sup = 0 value and kept P4 always active, which reverses the PT pronation moment arm beyond ≈64° pronation. The conditional switch is placed where the P4 detour is shortest (found at load, ≈19°; MoBL switches at 29.2° where the detour is 0.065 mm) and blended C¹ over ±blendHalfWidth so the length stays continuous and forces conservative (blend width: ESTIMATE). Length deviates from MoBL by ≤ 0.07 mm.'),
    /** peak isometric force F0 (N) of every muscle; see the source note for the method */
    muscleForce: q({
      DELT1: 1142.6, DELT2: 1142.6, DELT3: 259.9, SUPSP: 487.8, INFSP: 1210.8, SUBSC: 1377.8, TMIN: 354.3, TMAJ: 425.4,
      PECM1: 364.4, PECM2: 515.4, PECM3: 390.5, LAT1: 389.1, LAT2: 389.1, LAT3: 281.7, CORB: 242.5, TRIlong: 798.5,
      TRIlat: 624.3, TRImed: 624.3, ANC: 350.0, SUP: 476.0, BIClong: 624.3, BICshort: 435.6, BRA: 987.3, BRD: 261.3,
      ECRL: 304.9, ECRB: 100.5, ECU: 93.2, FCR: 74.0, FCU: 128.9, PL: 26.7, PT: 566.2, PQ: 75.5,
      FDS5: 16.5, FDS4: 57.9, FDS3: 91.0, FDS2: 61.2, FDP5: 79.7, FDP4: 64.1, FDP3: 81.7, FDP2: 68.3,
      EDC5: 13.1, EDC4: 34.0, EDC3: 35.3, EDC2: 18.3, EDM: 25.3, EIP: 21.7, EPL: 39.5, EPB: 14.2,
      FPL: 77.2, APL: 59.5, RI2: 29.5, LU_RB2: 29.5, RI3: 19.9, LU_RB3: 32.1, RI4: 14.9, LU_RB4: 11.8,
      RI5: 13.7, LU_RB5: 10.9, UI_UB2: 27.5, UI_UB3: 34.8, UI_UB4: 33.4, UI_UB5: 32.6, OP: 37.4,
    } as Record<string, number>, 'N', 'Shoulder, elbow, forearm, wrist and extrinsic finger/thumb muscles: Holzbaur, Murray & Delp 2005, Table 1 (PCSA × specific tension, 45 N/cm² for forearm and hand, 140 N/cm² for elbow and shoulder; the model reproduced measured peak wrist flexion/extension moments, 10.7/7.3 vs 11/6.5 N·m). Hand intrinsics: Jacobson et al. 1992, Table I PCSA, renormalised to 2.7 µm sarcomere length (× 2.2/2.7) × 45 N/cm² (Holzbaur’s method). MyoHand lumps muscles by insertion: RI = radial interosseous (proximal phalanx), LU_RB = lumbrical + radial lateral-band fibres, UI_UB = ulnar interosseous (ADM for the little finger). The radial-side total (radial interosseous + lumbrical; index DI1+L1, middle DI2+L2, ring PI3+L3, little PI4+L4) is split between RI and LU_RB in MyoArm’s original proportion (ASSUMPTION). OP: opponens pollicis. Replaces MyoArm’s forces (forearm 2–10×, lumbrical bands up to 6.5× larger; model wrist strength was 2.5–3.6× the measured), Stage B, 27 Oct 2026'),
    /** 'MoBL' = muscleForce above; 'MyoArm' = the vendored MyoArm forces (kept for comparison) */
    muscleForceSource: q('MoBL' as 'MoBL' | 'MyoArm', '-', 'Stage B: MyoArm forces kept only to reproduce earlier results'),
    /** wrapping cylinder around the radius for the biceps (Stage B) */
    radiusWraps: q({
      BIC: { pos: [0.0016, -0.0299, 0.0022], axis: [-0.017161, 0.992666, -0.119668], radius: 0.0072, halfLength: 0.012 },
      /** side of the neck the tendons wind around: unit direction ⟂ the axis (radius frame), anteromedial = toward the ulna */
      bicSide: [0.707, -0.073, -0.703],
      bicVia: { BIClong: [0.01400, -0.04140, 0.02220], BICshort: [0.01400, -0.04140, 0.02220] },
    } as { BIC: { pos: number[]; axis: number[]; radius: number; halfLength: number }; bicSide: number[]; bicVia: Record<string, number[]> }, 'm (radius-body frame; via points in the ulna frame)', 'DERIVED FROM BONE GEOMETRY (the cylinder itself is not tuned to moment-arm data; the wrap SIDE was chosen against Haugstvedt 2001, see below): MyoArm lets the biceps tendons pass straight to the radius (MoBL modelled the insertion region with a moving path point, which the port froze), so at ≥ 70° pronation the biceps loses (and reverses) its supination moment arm, unlike cadaver measurements (Haugstvedt et al. 2001). The biceps tendons now wrap around the radius: a cylinder on the radius bone (meshes/radius.stl) with the cross-section centroid and mean radius at the insertion level (radial neck, 30 mm below the radial head, coaxial with the pronation axis within 1.7 mm). The biceps tendons enter via a point fixed to the ulna in the cubital fossa, 12 mm anterior to the radial-neck centre (bone radius 7.2 mm + ≈ half the tendon thickness; anatomical choice, not tuned), so the wrap engages as the radius rotates under them (a via point on the original path, 15 mm medial to the neck, made the tendon pass through the bone in strong supination and the path length jump by 52 mm at −48°). The wrap side (bicSide, anteromedial: toward the ulna, where the bicipitoradial bursa lies) is the one discrete choice; it agrees with anatomy and was CONFIRMED against Haugstvedt 2001 by scanning 8 sides (side 45° best, rms 2.4 mm), so Haugstvedt is partly calibration for this choice. Pronator teres: no wrap; its reversal was a conversion artefact, removed by restoring its MoBL path (pathRestoration).'),
    // ---- finger coupling structures
    optimalAtExcursion: q(0.6, 'fraction of MTU excursion', 'Tendon slack lengths of the elastic-tendon muscles: fibres are at optimal length at this fraction of the muscle–tendon length range sampled on the model (shortest → longest). Calibrated with the relaxed-hand cascade (see tests/phase3)'),
    extensorHood: q({ pip0: 0.6, pip1: 0.3, dip0: 0.25, dip1: 0.35, pipRef: 0.6, dipRef: 0.3, lateralBandShare: 0.5 } as Record<string, number>, '{pip0,pip1,dip0,dip1,lateralBandShare: dimensionless; pipRef,dipRef: rad}', 'SIMPLIFIED, ESTIMATED transmission inspired by Garcia-Elias et al. 1991 and Valero-Cuevas et al. 1998: cp and cd scale long-extensor IP excursion about reference angles; forces derive from L_native(T(q)), including MCP cross terms. Intrinsics use a native spatial-tendon terminal branch that reuses the corrected EDC DIP path, weighted by lateralBandShare via a pulley divisor. Rebuild the model after changing that share. Coefficients and branching topology are assumptions, not independently validated anatomy. The former constant terminalMomentArm torque addition has been removed.') ,
    juncturaeStiffness: q(3000, 'N/m', 'ESTIMATE: independent passive springs between finger-only EDC3/EDC4 and EDC5/EDC4 effective excursions, relative to the relaxed reference. E = 0.5*k*max(abs(delta)-slack,0)^2; forces are its negative joint-angle gradient without clipping to active muscle force. Inspired by juncturae anatomy (von Schroeder & Botte); stiffness/topology require measurement and sensitivity checks.') ,
    juncturaeSlack: q(0.003, 'm', 'ESTIMATE: the bands are slack in the relaxed hand and for small differences in finger flexion around it'),
    holdForceGain: q(4, '1/(F0)', 'ESTIMATE: hold tool force feedback for elastic-tendon muscles: excitation += k·(F_target − F)/F0, compensating the activation and tendon-stretch lag'),
    fdpCommonBelly: q(0.4, 'excitation fraction', 'ESTIMATE: FDP slips to fingers 3–5 share a muscle belly (Leijnse 1997): exciting one slip also excites the neighbouring slips by this fraction'),
    holdStiffness: q({ shoulder: 30, elbow: 15, wrist: 2, finger: 0.08, thumb: 0.1 } as Record<string, number>, 'N·m/rad', 'Posture-holding (feedback) joint impedance of the hold tool. Shoulder/elbow/wrist of the order of measured voluntary joint stiffness (wrist ≈ 1–5, elbow ≈ 10–20, shoulder ≈ 20–40 N·m/rad). Fingers lower than the measured 0.2–0.6 N·m/rad (Hajian & Howe 1997) because a feedback loop through 10–40 ms muscle activation on a finger joint (damping ≈ 0.004 N·m·s/rad) is only stable below ≈ 0.2 N·m/rad; real fingers get the rest of their stiffness from co-contraction, which the muscle model provides by itself'),
    holdIntegralRate: q(3, '1/s', 'ENGINEERING CHOICE (Stage C): integral rate of the hold tool (removes steady-state posture error within ≈ 0.3–0.5 s). Was 2/s; chosen in Stage C against the engineering criteria E2/E3 (docs/VALIDATION.md §3) on the T1 hover hold: 2/s leaves a slow start-up transient (middle fingertip drift 1.7 mm/s), 3–4/s meets E1–E6, 5/s and above oscillate. A controller parameter, not evidence of human agreement'),
    restForceRate: q(3, '1/s', 'ENGINEERING CHOICE (Stage C): integral rate of the fingertip resting-force regulator (src/physics/rest-force.ts): commanded force += rate·dt·(target − sensed)'),
    holdAnchorLambdaScale: q(0.01, '×', 'ENGINEERING CHOICE (Stage C): for a fixed hold target the static solution is computed with the effort penalty × this factor (nearly exact torque balance) and the effort penalty is then measured from that solution (HoldPosture.prime(…, anchored))'),
    holdActivationLag: q(0.010, 's', 'ENGINEERING CHOICE (Stage C): activation-lag compensation of the hold tool for MuJoCo-native muscles: every step the excitation inverts the first-order activation dynamics (Thelen 2003 time constants above) so the activation approaches the solved value with this time constant, as in computed muscle control (Thelen & Anderson 2006). Elastic-tendon muscles already track force through holdForceGain. 0 = off (pre-Stage C behaviour)'),
    holdControlPeriod: q(0.005, 's', 'Hold tool update period (100 Hz; muscle activation itself takes 10–40 ms)'),
    holdDampingRatio: q(1.0, '-', 'ENGINEERING CHOICE (Stage C): damping of the posture-holding impedance relative to critical. Was 0.7 (ESTIMATE); with the anchored static solution the index PIP/DIP showed a sustained ≈ 2–3 Hz oscillation (fingertip drift 1.3 mm/s, E3); critical damping removes it (T1 E2 ≤ 2.7 mm, E3 ≤ 0.6 mm/s). A controller parameter, not evidence of human agreement'),
    passiveForceScale: q(0.15, '× MyoArm fpmax', 'CALIBRATED: MyoArm\'s passive force–length curves hold a relaxed arm ≈ 20° forward with the elbow 42° flexed. Scaled so a fully relaxed seated arm hangs with ≈ 15° elbow flexion and < 5° shoulder elevation, as observed in relaxed subjects; relative passive properties between muscles are kept. RE-CALIBRATED in Stage B (27 Oct 2026) after the peak forces changed to Holzbaur/Jacobson: 0.3 → 0.15 (limp arm 15.1° → 5.5° elevation, elbow 14°; 0.2 gave 9.0°). Calibration, not validation'),
  },

  // ======================================================================= PHASE 2: PIANIST
  pianist: {
    sex: q('male', '-', 'Matches the MoBL/Holzbaur upper-limb geometry used by MyoArm (50th-percentile adult male)'),
    height: q(1.75, 'm', 'ESTIMATE: 50th-percentile adult male stature (ANSUR II, Gordon et al. 2014: ≈ 1.76 m)'),
    bodyMass: q(75, 'kg', 'ESTIMATE: 50th-percentile adult male body mass (≈ 75–80 kg in NHANES/ANSUR)'),
    // segment mass fractions (of body mass)
    upperArmMassFraction: q(0.0271, '-', DELEVA),
    forearmMassFraction: q(0.0162, '-', DELEVA),
    handMassFraction: q(0.0061, '-', DELEVA),
    // segment lengths of the MoBL/MyoArm skeleton (joint centre to joint centre)
    upperArmLength: q(0.2907, 'm', 'Holzbaur, Murray & Delp 2005 (MoBL model, 50th-percentile male): shoulder (glenohumeral) to elbow centre; vendored MyoArm geometry'),
    forearmLength: q(0.258, 'm', 'Holzbaur et al. 2005 (MoBL) geometry as vendored in MyoArm: elbow (humeroulnar) centre to the wrist (radiocarpal) centre, measured on the model'),
    handLength: q(0.19, 'm', 'ESTIMATE: wrist crease to middle fingertip for a 50th-percentile male ≈ 19 cm (ANSUR II hand length 19.4 cm)'),
    // seating
    benchHeight: q(0.50, 'm', 'ESTIMATE: concert bench seat height, adjustable ≈ 0.47–0.55 m; 0.50 m puts the forearm roughly level with the keys for this body'),
    shoulderX: q(0.17, 'm', 'ESTIMATE: right glenohumeral centre ≈ 17 cm right of the trunk midline (biacromial breadth ≈ 40 cm); trunk centred at the middle of the keyboard (E4/F4)'),
    shoulderBehindKeys: q(0.36, 'm', 'ESTIMATE: shoulder ≈ 35–40 cm behind the key fronts so the elbows sit slightly in front of the trunk (piano pedagogy seating guidance)'),
    shoulderHeight: q(1.085, 'm', 'ESTIMATE: bench 0.50 m + seated acromion height ≈ 0.59 m (ANSUR II acromial height, sitting, 50th-percentile male)'),
    trunkLean: q(0.2, 'rad', 'ESTIMATE: pianists sit with the trunk inclined ≈ 10–15° forward (piano pedagogy; anatomist review)'),
    // joint range overrides (MyoArm's ranges are narrower than normal ROM at some joints)
    wristFlexionRange: q([-1.22, 1.13] as [number, number], 'rad [ext, flex]', 'AAOS normal ROM (Greene & Heckman 1994): wrist extension 70°, flexion 65–80°'),
    wristDeviationRange: q([-0.61, 0.44] as [number, number], 'rad [ulnar, radial] (MyoArm axis: + = radial)', 'AAOS normal ROM: ulnar deviation 30–35°, radial deviation 20–25°'),
    mcpExtension: q(-0.35, 'rad', 'AAOS normal ROM: MCP hyperextension ≈ 20–45° in adults (passive); 20° used'),
    mcpAbductionRange: q([-0.42, 0.42] as [number, number], 'rad', 'Normal finger MCP abduction ≈ 20–30° (index/little > middle/ring) in adult ROM tables (e.g. Hume et al. 1990; AAOS); MyoArm limits it to ±15°, too narrow for a five-finger position'),
    pipFlexionMax: q(1.92, 'rad', 'AAOS normal ROM: PIP flexion ≈ 100–110°'),
    dipFlexionMax: q(1.40, 'rad', 'AAOS normal ROM: DIP flexion ≈ 80–90°'),
    // passive joint properties (overrides MyoSuite's numerically motivated values)
    fingerArmature: q(4e-6, 'kg·m²', 'ESTIMATE/simplification: reflected inertia added to finger joints for numerical stability; ≈ the inertia of the distal finger chain itself (MyoSuite used 1e-4, which would make fingers ~20× too heavy)'),
    wristArmature: q(2e-5, 'kg·m²', 'ESTIMATE/simplification: small armature for stability at the wrist'),
    fingerDamping: q(0.012, 'N·m·s/rad', 'ESTIMATE: finger/thumb joint damping. Passive relaxed-finger values are ≈ 10⁻³–10⁻² N·m·s/rad; with muscle activity measured finger joint damping rises to several 10⁻² (Hajian & Howe 1997). 0.012 represents tissue plus the velocity-dependent muscle damping that the elastic-tendon muscles do not transmit at high frequency; below ≈ 0.01 the explicitly applied tendon forces drive light distal segments into 100–700 rad/s flicks under random activation'),
    wristDamping: q(0.03, 'N·m·s/rad', 'ESTIMATE: passive wrist viscosity ≈ 0.01–0.05 N·m·s/rad (wrist perturbation studies)'),
    elbowDamping: q(0.25, 'N·m·s/rad', 'ESTIMATE: passive elbow damping ≈ 0.1–0.3 N·m·s/rad (pendulum tests in relaxed subjects)'),
    shoulderDamping: q(0.5, 'N·m·s/rad', 'ESTIMATE: passive shoulder damping (MyoSuite uses 1.05; reduced so a relaxed arm can swing)'),
    // hand segment inertia (MyoArm uses a 1e-4 kg·m² numerical floor with the centre of mass at the joint)
    fingerSegmentRadius: q([0.0075, 0.0065, 0.0058] as [number, number, number], 'm [proximal, middle, distal]', 'ESTIMATE: finger segments modelled as uniform cylinders of these radii (finger breadth ≈ 15–20 mm) for inertia; centre of mass at 45 % of segment length (Chao et al., biomechanics of the hand)'),
    metacarpalRadius: q(0.008, 'm', 'ESTIMATE: metacarpal shaft + soft tissue modelled as a cylinder for inertia'),
    // hand arch: 4th/5th carpometacarpal flexion (MyoArm keeps the metacarpals rigid)
    cmc4Range: q([0, 0.26] as [number, number], 'rad', 'Normal 4th CMC flexion ≈ 10–15° (El-Shennawy et al. 2001; anatomist review)'),
    cmc5Range: q([0, 0.44] as [number, number], 'rad', 'Normal 5th CMC flexion ≈ 20–30° (El-Shennawy et al. 2001)'),
    extensorDipRoutingScale: q({ 2: 1, 3: 1, 4: 0.7, 5: 1 } as Record<number, number>, '× offset from bone axis', 'CALIBRATED: brings the terminal-tendon (EDC/EDM/EIP) DIP extension moment arm of the MyoHand routing to An et al. 1983 (≈ 2 mm index, scaled by digit size); MyoHand had 2.3–4.3 mm'),
    omittedViaPoints: q([
      { tendon: 'FDP3_tendon', site: 'FDP3-P7_r', after: 'FDP3-P6_r' },
      { tendon: 'FDP4_tendon', site: 'FDP4-P7_r', after: 'FDP4-P6_r' },
    ] as { tendon: string; site: string; after: string }[], 'site names', 'VENDOR DEFECT (found in Stage C): vendor/myoarm/myoarm_r.xml defines FDP3-P7 and FDP4-P7 on the proximal phalanx, 8–11 mm from the PIP like FDP2/FDP5-P7, but omits them from their own tendon paths, so FDP3/4 bowstring across the PIP (FDP3 PIP moment arm 9.9 mm mid-range and 11.4 mm at 67° flexion, above An et al. 1983). Restored in path order; no coordinates changed. NOT restored: FDS3-P5, also unused, sits ≈ 10 mm more distal and palmar than the corresponding point of the other digits; including it reverses FDS3 to an MCP extensor beyond 60° flexion, so its omission looks deliberate (FDS3 MCP moment arm stays 16.5 mm mid-range, above An’s ≤ 15.6 mm)'),
    fingerRoutingCorrections: q([
      { muscle: 'FDP', joint: 'pip', radius: 0.016, factors: { 2: 0.75, 3: 0.68, 4: 0.95, 5: 0.84 } },
      { muscle: 'LU_RB', joint: 'mcp', radius: 0.016, factors: { 2: 2.5, 3: 1.85, 4: 2.9, 5: 1 } },
    ] as { muscle: string; joint: 'pip' | 'mcp'; radius: number; factors: Record<number, number> }[], '× offset from bone axis', 'CALIBRATED toward An et al. 1983 (index finger, scaled by digit size): FDP PIP flexion ≈ 7.5 mm (MyoHand 7.6–12.7; digits 3 and 4 RE-DERIVED in Stage C by the same rule after restoring their omitted P7 via points, which the earlier factors 0.35/0.55 had compensated: mid-range 7.88/7.12 mm) and lumbrical MCP flexion ≈ 9 mm (MyoHand 2.9–5.1); via-points within `radius` of the joint are moved relative to the bone axis'),
    fingerEndRange: q({ k: 0.03, theta: 0.06, margin: 0.09 } as Record<string, number>, '{N·m, rad, rad}', 'End-range passive moment of finger/thumb joints, k·(exp(d/θ) − 1) for d = penetration beyond (limit − margin): the steep exponential rise of passive joint moment near the end of range (Esteki & Mansour 1996; Kamper et al. 2002). ESTIMATE: 0.03 N·m at ≈ 5° beyond the margin start, ≈ 0.6 N·m at the nominal limit + 6°'),
    fingerJointStiffness: q({ mcp: 0.06, pip: 0.045, dip: 0.02 } as Record<string, number>, 'N·m/rad', 'ESTIMATE: mid-range passive stiffness of the finger joint capsules and ligaments — the non-muscular part (≈ half) of the total passive joint stiffness, ≈ 0.1 N·m/rad at the MCP in mid-range (Esteki & Mansour 1996; Kamper et al. 2002); PIP and DIP scaled down with joint size. Calibrated with the relaxed-hand cascade test (forearm neutral)'),
    fingerJointRest: q({ mcp: 0.45, pip: 0.55, dip: 0.15, thumbMp: -0.25, thumbIp: -0.2 } as Record<string, number>, 'rad', 'Relaxed-hand cascade (MCP ≈ 30°, PIP ≈ 35°, DIP ≈ 15°, thumb MP ≈ 15°, IP ≈ 10° flexion with the wrist neutral; resting hand posture, e.g. Kapandji). spring reference of the passive joint elasticity. NB MyoHand thumb MP/IP joints are positive in EXTENSION'),
    cmcStiffness: q(2.0, 'N·m/rad', 'ESTIMATE: ligamentous stiffness of the 4th/5th CMC joints (≈ 10–15° of motion under muscle loads of a few N·m⁻¹; the joints are held by their ligaments, not by muscle control)'),
    thumbCmcAxisOffset: q(0.006, 'm', 'Hollister et al. 1992: the thumb CMC flexion–extension and abduction–adduction axes are non-intersecting, ≈ 5–10 mm apart (F–E axis in the trapezium, proximal to the AB–AD axis)'),
    jointLimitSoftness: q({ timeconst: 0.004, dampratio: 1, d0: 0.95, dmax: 0.99, width: 0.002 } as Record<string, number>, '{s, -, -, -, rad}', 'Joint end stops (MuJoCo solreflimit/solimplimit) for every arm joint: 4 ms time constant (≥ 2 time steps; MuJoCo default 20 ms is ≈ 25× softer), impedance 0.95–0.99 within 2 mrad — bony/ligamentous end stops are far stiffer than the soft-tissue passive moment that precedes them'),
    fingertipPad: q({ stiffness: 14000, damping: 35, d0: 0.5, dmax: 0.97, width: 0.003, friction: 0.9 } as Record<string, number>, '{N/m (nominal), N·s/m, -, -, m, -}', 'CALIBRATED fingertip pulp on the key (contacts of the distal-phalanx capsule and fingertip ellipsoid): measured compression ≈ 1.8 mm at ≈ 2.5 N, 2.5 mm at 5 N, 2.9 mm at 10 N (tests/phase4) — pulp compresses ≈ 1–2 mm at 1 N and stiffens to ≈ 2.5–3 mm at 5–10 N (Serina, Mote & Rempel 1997; Pawluk & Howe 1999). MuJoCo direct-mode stiffness is scaled by the impedance ramp d0→dmax over `width`, so the nominal value is larger than the effective one. Friction of skin on key tops ≈ 0.5–1 (moist skin higher). Damping ESTIMATE ≈ 0.5–0.7 of critical for the forearm mass on the pulp: a landing hand does not bounce (with 6 N·s/m it rang at 10 Hz and re-struck the key)'),
    presetServoStiffening: q(3, '×', 'ESTIMATE: during the technique presets the joint servos standing in for postural tone are 3× stiffer than in pose mode (a pianist sets the arm before a stroke); keeps the gravity sag of the fingertips to a few mm'),
    trunkArmContact: q([0.02, 1.5] as [number, number], '[timeconst s, dampratio]', 'ESTIMATE: arm resting against the trunk is soft tissue on soft tissue — a soft, over-damped contact (MuJoCo default chatters)'),
    thumbMetacarpalScale: q(1.3, '×', 'Buchholz et al. 1992: thumb metacarpal ≈ 0.251 × hand length; MyoArm\'s is ≈ 0.19 × hand length, so it is lengthened (mesh, muscle attachments and distal joint scaled along the bone)'),
    thumbProximalScale: q(1.17, '×', 'Buchholz et al. 1992: thumb proximal phalanx ≈ 0.196 × hand length (MyoArm ≈ 0.167)'),
    fingerPhalanxScale: q(1.07, '×', 'Buchholz et al. 1992: MyoArm proximal/middle phalanges of fingers 2–5 run 6–10 % short of the published ratios'),
    thumbOppositionRotation: q(0.3, 'rad per rad of CMC flexion', 'Hollister et al. 1992 / Cooney et al. 1981: the thumb metacarpal pronates (axially rotates) as it flexes in opposition, ≈ 0.2–0.4 rad/rad; modelled as a coupled rotation about the bone axis'),
    dipPipCoupling: q(0.67, 'DIP/PIP', 'Leijnse et al. 2010; Hahn et al.: DIP ≈ 2/3 PIP in natural finger flexion (oblique retinacular ligament); modelled as a SOFT coupling so the DIP can still be held straight or collapsed'),
    dipPipCouplingSoftness: q([0.05, 1.0] as [number, number], '[timeconst s, dampratio]', 'ESTIMATE: soft enough that finger muscles can override it'),
    // pose-mode servos (only active in pose mode, Phase 2 sliders)
    servoStiffnessShoulder: q(300, 'N·m/rad', 'tool parameter: pose-mode joint servo stiffness (not physiological)'),
    servoStiffnessElbow: q(150, 'N·m/rad', 'tool parameter: pose-mode joint servo stiffness'),
    servoStiffnessWrist: q(25, 'N·m/rad', 'tool parameter: pose-mode joint servo stiffness'),
    servoStiffnessFinger: q(1.5, 'N·m/rad', 'tool parameter: pose-mode joint servo stiffness'),
    servoStiffnessThumb: q(3.5, 'N·m/rad', 'tool parameter: pose-mode joint servo stiffness (thumb works against larger passive loads)'),
  },

};

export type SimConfig = typeof SIM;

