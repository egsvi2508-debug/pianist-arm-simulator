# STATUS

| Phase | State | Critic scores per round (≥ 8 = pass) |
|---|---|---|
| 0 Spikes | done | n/a |
| 1 Piano | done (mechanics pass; visuals carried into Phase 5) | Piano technician — mechanics: 7 → 7 → 7.5 → **8.0**; visual: 6.5 → 6 → 5.5 → 6.5. Art director — 4.5 → 5.5 → 5.5 → **6.0** |
| 2 Skeleton | done | Anatomist/biomechanist: 7 → 7.5 → **8.0** |
| 3 Muscles | in progress (49/56 checks pass; see Phase 3 notes) | |
| 4 Playing | not started | |
| 5 Visuals | not started | |
| 6 Polish | not started | |

## Phase 0
Official MuJoCo WASM (`@mujoco/mujoco` 3.17.0) works in browser and Node; headless Chrome renders WebGL on the laptop's own Intel UHD 620 (`--use-angle=gl`), so screenshots and frame-rate numbers are real-hardware numbers. MyoArm vendored (Apache-2.0). Asset licenses checked (PLAN.md §1).

## Phase 1 — Piano
**Works (each item is an automated check in `npm test`, see `shots/phase1/test-output.txt`):**
- 88 keys, octave 164.5 mm, white heads 22.5 mm, visible length 150 mm, black keys 13.7 mm wide / 12.5 mm high in the real equal-tails layout, key surface 725 mm.
- Touchweight (static, dampers off): DW 49.8–50.0 g and UW 22.7–24.1 g at A0, C#4, C4, C8; balance weight 36.6 g, friction 13.3 g.
- Dip 10.0 mm; let-off 2.0 mm from the string at 9.0 mm dip (≈ 1.0 mm aftertouch) — geometric: 1.8–2.2 mm for presses from 1.5 N to 40 N; blow 44.7 mm.
- Touch curve at 2 mm/s (`docs/touch-curve-C4.csv`): ≈ 49 g moving, +7 g damper pickup (ramped), ≈ 10 g let-off notch, ≈ 9 g drop after let-off, ≈ 27 g on the way up.
- Hammer velocity rises monotonically with force (0.14 m/s at 1.1 N … 6.7 m/s at 40 N); hammer–felt impact law (Hunt–Crossley, p 2.3→3.0) with restitution 0.89 (pp) → 0.31 (ff), C4 felt compression 1.2 mm and 46 N peak at mf.
- Very slow press (10 mm/s) makes no sound; one strike per press; no double strike on a fast release; backcheck holds the hammer 15.7 mm from the string; double escapement re-strike from half key rise; one strike per cycle up to 12 Hz with short strokes.
- Effective mass at the key front 302 g (C4) = Stanwood's key-front mass + SW·R² estimate (R = 5.0).
- Dampers up to F6; note-off when the damper falls back; samples (Salamander, 5 velocity layers) start at the simulated hammer–string contact.
- 10 s random-press stress test: no NaN; deterministic event logs.

**Approximated (and what it changes for a pianist):**
- Wippen folded into an equivalent jack ratio; the jack, backcheck, rest rail and damper pickup are unilateral constraints in joint space (forces are equivalent by virtual work). The "feel" through the stroke is reproduced; the capstan's sliding contact on the wippen heel is not.
- Repetition lever = preloaded saturating spring with a drop-screw stop; resets the jack from about a third of the key rise.
- Rigid shank, rigid string (felt law only, no string/bridge impedance); tone comes from recorded samples chosen by hammer velocity.
- Coulomb bushing friction is MuJoCo's regularised friction: a moving key sees ≈ 2–3 g less friction than a static one. A documented 1.8 g / 1.2 g calibration makes the *measured* DW/UW hit the regulation targets.
- Let-off is detected at 1 ms resolution (reported state is interpolated to the crossing instant).
- The pianissimo threshold is sharp (speed at the string ∝ √(v² − 2gh)); the repetition limit is a cliff under a square-wave drive.
- Key-bottom felt is firm (0.07 mm extra compression at 40 N).

**Not yet good enough (carried to Phase 5):** interior materials (plate, soundboard, strings) and the action study view read as CG; softbox reflections can look blocky; floor tiling still visible from above. Art director 6.0/10 after 4 rounds.

**Performance (this laptop, UHD 620, 1600×900):** low ≈ 55 fps (render scale 0.5), medium ≈ 32–40 fps — optimisation scheduled for Phase 6. Physics (88 keys) 0.55–0.7 ms/step.

## Phase 2 — Skeleton
**Works (`npm test`, `shots/phase2/test-output.txt`, 28/28):**
- Seated 50th-percentile male (1.75 m, 75 kg) on a 0.50 m bench, pelvis on the front half, trunk 11° forward; right shoulder 17 cm right of the midline, 36 cm behind the key fronts, 1.085 m high.
- MyoArm skeleton (MoBL-ARMS/Holzbaur 2005 + MyoHand, Apache-2.0): clavicle + scapula coupled to humeral elevation (scapulohumeral rhythm), humerus, ulna, radius (radius rotates about the ulna; the hand rides on the radius), carpus, 5 metacarpals, 14 phalanges.
- Segment lengths: upper arm 290.7 mm, forearm 258.1 mm, hand 191 mm; finger and thumb segments within 3–6 % of Buchholz et al. 1992 ratios (proximal/middle phalanges ×1.07, thumb metacarpal ×1.3, thumb proximal phalanx ×1.17 from MyoArm).
- Masses exactly de Leva 1996 (2.033 / 1.215 / 0.458 kg) via a two-pass build (MuJoCo-compiled inertias, several from bone-mesh volumes); hand segments get realistic cylinder inertias (MyoArm used a 1e-4 kg·m² floor with the CoM at the joint — ~100–500× too large).
- Joints: shoulder 3 DOF + shrug/protraction offsets of the girdle, elbow, forearm rotation (172° hand roll; the distal radius swings 29 mm around the ulna), wrist flexion/extension and radial/ulnar deviation (normal ROM), MCP flexion (−20°…90°) and spread (±24°), PIP, DIP (soft DIP ≈ ⅔ PIP coupling), thumb CMC saddle with non-intersecting axes (6 mm offset) plus opposition axial rotation, thumb MCP & IP, 4th/5th CMC flexion (hand arch).
- Pose mode: 29 sliders driving joint servos; every slider stops at its limit without overshoot (> 2°) or jitter; distal joints reach within 8° (passive tension of stretched extrinsic muscles, e.g. tenodesis at the wrist); shoulder sliders are held short of the nominal range by passive tissue and the thorax.
- Relaxed (limp) arm settles beside the body at ≈ 7° elevation, ≈ 22° elbow flexion (MyoArm passive muscle forces calibrated ×0.3).
- "C–G" posture computed by IK on the model: fingertips within ≈ 3 mm of the key centres, ≈ 72° pronation, elbow ≈ 10 cm above the keys; the thumb can oppose the little fingertip.

**Approximated:** single carpal block (no midcarpal joint / dart-thrower axis); linear scapulohumeral rhythm without scapulothoracic contact (the scapula can leave the rib cage); no MCP flexion–abduction coupling; no pelvis or thighs in the skeleton (the trunk is a fixed scaffold); global passive-force calibration (forearm muscles get literature passive curves in Phase 3); bone meshes keep MyoArm's joint spaces (no cartilage).

**Known issues:** a disc artifact baked into the vendored rib-cage mesh is visible in front views.

## Phase 3 — Muscles (in progress)
**Done:** 63 muscles (24 Hill models with elastic tendons, 39 native MuJoCo); extensor hood (force-distribution model); juncturae springs; shared FDP belly; hold-posture optimiser (rms 4.8°, proximal joints < 2.5°, worst finger 17°); relaxed-hand cascade and tenodesis; moment-arm report `npm run moment-arms` → docs/moment-arms.svg/.csv (43 of 58 within An 1983 / Murray 1995); muscle panel (sliders, readouts, presets, hold release); spindle-shaped muscle rendering with an activation glow; tests/phase3-muscles.test.ts (49/56 pass).

**Open (resume here):**
1. Hand-excited extensor tests fail (EDC3 → finger flexes instead of lifting; claw test). The hood forces go through `qfrc_applied` in MuscleSystem.apply. The piano only writes key dofs, so check that the hood force survives, that the excitation reaches the hill model (holdGain feedback with u), and the sign of `momentRow`.
2. 60 s stress test: limits violated by up to 147° and 419 rad/s. Find the joint (print the worst one) and check the stability of the hood qfrc and juncturae under random activation.
3. Brachialis test: release only the elbow (forearm rotation swings freely under gravity when released).
4. Then: anatomist review rounds, commit, Phases 4–6, README, clean reinstall.
