# STATUS

| Phase | State | Critic scores per round (≥ 8 = pass) |
|---|---|---|
| 0 Spikes | done | n/a |
| 1 Piano | done (mechanics pass; visuals carried into Phase 5) | Piano technician — mechanics: 7 → 7 → 7.5 → **8.0**; visual: 6.5 → 6 → 5.5 → 6.5. Art director — 4.5 → 5.5 → 5.5 → **6.0** |
| 2 Skeleton | done | Anatomist/biomechanist: 7 → 7.5 → **8.0** |
| 3 Muscles | review round 2 | Anatomist: 6.5 → … |
| 4 Playing | done, review pending | |
| 5 Visuals | **deferred** (at the user's request: purely visual; skipped to go straight to Phase 6) | |
| 6 Polish | done (performance, README, clean reinstall; review not run) | |
| **Execution plan** | docs/VISION.md (agreed by Claude and ChatGPT, PR #1). Stage A done (PR #2, accepted by ChatGPT); Stage B in review | |

## Phase 5 — Visuals: DEFERRED
Skipped at the user's request (purely visual), to go straight to Phase 6 after Phase 4. Not done: skinned arm/hand mesh with skin and nails, shirt torso, skin/anatomy toggle, the piano interior materials and the other Phase 1 visual carry-overs. Unfinished groundwork for a procedural skin (signed-distance surface from the simulated skeleton, marching cubes, linear-blend skinning) is kept in `deferred/phase5-skin.ts`; it is not built or type-checked.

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

## Phase 3 — Muscles
**Works (`npm test`, `shots/phase3/test-output.txt`):**
- 63 muscle–tendon units on the MyoArm (MoBL-ARMS + MyoHand) paths, with MuJoCo wrapping surfaces.
  - **24 Hill models with an elastic tendon** (src/physics/hill.ts — Thelen 2003 curves, Millard 2013 damped equilibrium, fibre length integrated implicitly): ECRL ECRB ECU FCR FCU PL, FDS2–5, FDP2–5, EDC2–5, EDM, EIP, EPL, EPB, FPL, APL. Their force is applied along the same wrapped MuJoCo tendon path.
  - **39 MuJoCo Hill muscles with a RIGID tendon** (MyoArm parameters): shoulder (deltoid ×3, rotator cuff, pectoralis ×3, latissimus ×3, teres major, coracobrachialis), elbow and forearm (biceps ×2, brachialis, brachioradialis, triceps ×3, anconeus, supinator, pronator teres and quadratus), hand intrinsics (lumbricals, radial/ulnar interossei ×4, opponens pollicis). Plainly: the brief asked for elastic tendons, and these 39 do not have them; their tendons are short relative to the fibres, except the biceps.
  - **Missing (simplified away)**: scapular stabilisers (trapezius, serratus anterior, rhomboids, levator scapulae — the girdle follows the humerus kinematically, so a raised shoulder is held by the posture tool, not by muscle); thenar APB, FPB, adductor pollicis; hypothenar ADM, FDM, ODM; palmar interossei as separate units (MyoHand's radial/ulnar interossei combine dorsal and palmar actions); EDC to the little finger is EDC5 plus EDM.
- **Extensor hood (SIMPLIFIED)**: the long extensors act on the MCP and wrist through their full path. Only a fraction of their tension reaches the PIP (central slip) and the DIP (lateral bands → terminal tendon), and that fraction grows with MCP flexion. Lumbrical and interosseous tension also reaches the DIP through the lateral bands (half of it, over the 2.2 mm terminal-tendon lever, An 1983). The coefficients are estimates (config `extensorHood`). There is no separate Winslow-rhombus network, and the lumbrical origin is on bone, not on the FDP tendon.
- **Juncturae tendinum** are springs between the finger-joint excursions of EDC3–EDC4 and EDC5–EDC4, slack in the relaxed hand. Lifting finger 4 alone drags fingers 3 and 5 (test).
- **Shared FDP belly** (fingers 3–5): voluntary excitation of one slip excites the others at 40 %.
- **Hold-posture tool** (src/physics/posture.ts), a static optimiser at 200 Hz:
  - inverse dynamics plus joint impedance with slow integral action;
  - a bounded least-squares problem over all muscle excitations, solved by projected Gauss–Seidel;
  - manually excited muscles are compensated feed-forward;
  - joints moved by a manually excited muscle are released, and the tool adds no net torque there.
  - It tracks the target angles it is given and never plays.
- **Moment arms vs literature** (`npm run moment-arms` → docs/moment-arms.png/.csv):
  - Wrist: 12/12 within an independent dataset (PMC5793998, tendon excursion and MRI, mean ± 2 SD).
  - Elbow: 5/6 within Murray 1995 (brachioradialis peak 91 mm vs 50–85 mm).
  - Fingers: 38/52 within An 1983 ± 35 %. Not independent: FDP at the PIP, lumbricals at the MCP and EDC at the DIP were calibrated toward An 1983.
- **Relaxed hand**, forearm and wrist neutral, muscles off: MCP 44° / PIP 50° / DIP 28°. **Tenodesis**: wrist extension curls the fingers, wrist flexion opens them.
- **Functional tests**:
  - Static actions of every key muscle, from the simulated paths.
  - Dynamic: biceps flexes the elbow and supinates; brachialis flexes without rotating; EDC alone produces the "EDC claw"; EDC + light FDP gives the claw; lumbrical + interosseous give intrinsic plus; juncturae enslaving; shared FDP belly.
- **Stability**:
  - 60 s of random physiological activation (0–20 %): no NaN, joint limits held, bounded speeds (see test output).
  - A 0–60 % robustness run checks for blow-up only.
  - Determinism: identical runs are bit-identical.

**Known deviations / approximations:**
- **Forearm rotation (MoBL):** the biceps' supination moment arm is largest near neutral (−17 mm) and falls to zero by about 70° of pronation, reversing beyond. Haugstvedt et al. 2001 found it largest at about 20° of pronation. Pronator teres also fades beyond about 65° of pronation. The pianist sits at about 72° of pronation, where these muscles are weak in the model.
- **Interossei and lumbricals:** MCP flexion moment arms 1–3 mm too small for the ulnar interossei (UI_UB); the little-finger lumbrical's routing could not be corrected.
- **Hold accuracy:** finger joints reach within about 10–20° of target, while proximal joints are within 2°. The finger feedback stiffness (0.08 N·m/rad) is below the measured 0.2–0.6 because the loop through 10–40 ms muscle activation is unstable above about 0.2 N·m/rad. The optimiser's cost is effort (Σa²) with no explicit co-contraction term.
- **Joint end ranges:** finger end-range moments and stiff end stops are explicit forces, and the finger/thumb armature is 4 µkg·m².
- **Energy consistency:** the extensor hood's state-dependent moment-arm scaling is not energy-conserving (not checked).

**Performance:** measured on this laptop (Intel UHD 620, 4 cores) while other heavy processes were running.
- **Physics (Node):** about 1.3–1.4 ms per simulated ms, including all 63 muscles and the 200 Hz optimiser.
- **Physics (Chrome, rendering at the same time):** 3–5 ms per simulated ms, because CPU and GPU share one power budget. On this machine the simulation runs in slow motion (about 20–30 % of real time). It stays smooth: frames are time-budgeted, and the muscles are shaped on the GPU.
- **To reach real time:** see Phase 6 (a 2 ms timestep was tested and rejected).

## Phase 4 — Playing
**Works (`tests/phase4-playing.test.ts`, `shots/phase4/test-output.txt`, 18/18):**
- **Soft fingertip pads**: the distal-phalanx capsule and fingertip ellipsoid have calibrated pulp contact. Compression is 1.8 mm at about 2.5 N, 2.5 mm at 5 N and 2.9 mm at 10 N, stiffening with load (Serina et al. 1997). Damping is near-critical (a landing hand doesn't bounce) and skin-on-key friction is 0.9.
- **Arm weight into the key**: in the arm-weight drop the elbow flexors let go and the forearm and hand fall through a firm finger 3. E4 sounds at 4.76 m/s hammer speed (fortissimo). The transient key-bed peak is about 93 N; afterwards about 12.6 N rests on the key (35 % of the whole arm's weight).
- **Four presets**, each a fixed excitation timeline (never autonomous playing). Each sounds exactly its intended keys, by physics alone:
  - finger-only strike: E4;
  - arm-weight drop: E4;
  - forearm rotation: C4 twice, soft then louder (1.47 → 2.06 m/s);
  - five fingers C–D–E–F–G: each note once, about 1.3 s apart.
- **Keystrokes** are muscle bursts at the knuckle (thumb: at the CMC, by FPL + EPB), from a preparatory shape found by a kinematic planner (`Technique.planStroke`).
  - The planner uses the measured gravity sag of the hand and the real black-key outlines, and keeps the fingertip pad centred down to the key bed.
  - The finger is then held on the bottomed key with light tone and returned slowly.
- **Live chart** (fingertip force per finger and key dip) and **CSV export** of the full 2 ms recording: 56 columns covering key dips and speeds, contact forces per finger, joint angles, fingertip positions relative to their keys, and muscle activations.
- **Technique readouts**: notes and hammer speeds with dynamic markings, peak fingertip force and its share of arm weight, wrist movement, and muscle effort.

**Simplifications (stated plainly):**
- **Servos hold the rest of the arm**: during the presets the joints not involved in the demonstrated movement are held by joint servos, standing in for postural tone and 3× stiffer than in pose mode. The muscular hold tool (Phase 3) keeps fingertips only to within about 1–2 cm. The demonstrated movement itself is muscle- or gravity-driven.
- **Hand placements are tuned by simulation**: each finger's placement in the five-finger exercise, plus a lateral landing correction for the index, were chosen by simulating the preset. The model's knuckle strokes sweep sideways about 0.4 mm per degree, because at 70–75° of pronation the knuckle axes are tilted to the keyboard.
- **No rotation onto the little finger**: forearm rotation can't strike with the little finger. The rotation axis runs near the little-finger side, and that needs the arm as well, which isn't shown.
- **Played slowly**: the five-finger exercise is staccato, one note per 1.3 s, each from a settled hand.

## Phase 6 — Performance and polish
Done in the order the user asked: real-time performance first, then README, the clean-reinstall check and the start commands. All suites pass: 163/163 (57 + 28 + 60 + 18; `shots/phase*/test-output.txt`).

**Start:**
1. `npm install`
2. `npm run build:model` (optional: the generated models are committed)
3. `npm run dev`, then open http://127.0.0.1:5173/

**Performance work (each change keeps the physics either exact or bit-identical):**
- **Idle piano keys sleep** (MuJoCo island sleeping).
  - A key + hammer that has been at rest for 50 steps hands its static spring torques to joint springs that give exactly the same torque at the frozen pose. MuJoCo can then freeze it; any applied force would keep it awake.
  - Contact with a finger wakes it, and its forces are computed as usual again the moment it moves.
  - The arm itself is marked `sleep="never"`.
  - At rest, 17 of the 126 trees stay awake, and `mj_step` is about 10–20 % cheaper.
- **Hill fibre velocity**: the implicit equation is solved by a warm-started, bracketed Illinois regula falsi, about 5 evaluations instead of 30 bisections. It matches the old solver to 3e-13 in relative fibre length.
- **Posture optimiser**: the Gauss–Seidel matrix is a flat CSR (same arithmetic order, bit-identical), about 15 % cheaper per solve.
- **Rendering**:
  - Frames are drawn on demand: on a new physics state, camera motion or UI input.
  - With "fps auto" (the default), rendering drops to 30 fps while the physics is behind real time, unless the user is interacting. In Chrome the worker loses about 40 % of its speed while the page renders at full rate, because CPU and GPU share one power budget.
  - "60 fps" (button, or `?fps=60`) turns the cap off.
- **Layout**: the left and right panel columns stack instead of overlapping on short screens.

**Result, on this laptop (i5-8250U, UHD 620), heavily loaded by other programs during every measurement:**
- **Cost per simulated millisecond:** Node about 1.35 → 1.08 ms of CPU; Chrome about 2.0–2.7 ms. The physics keeps up with 35–50 % of real time (70 % seen when the machine was quieter).
- **Smooth slow motion:** 0.25× is always smooth and exact.
- **Real time is not reached** on this machine.

**Rejected:** a 2 ms timestep, which would be about 2× faster. With it, 7 piano checks fail: the touch curve's let-off notch reads 72 g instead of 5–15 g, damper pickup and up-weight are off, the key stops 1.7 mm past the front rail, and the softest note is lost. 4 of the 18 playing checks also fail (re-strikes in the five-finger exercise, too stiff an arm-drop impact). Physical truth was kept over speed.

**Not measured:** Firefox (no Playwright Firefox here). Chrome was measured headless on the real GPU.

**Clean reinstall check** (fresh `git clone` of the commit):
- `npm install` succeeds;
- `npm run build:model` regenerates byte-identical model files;
- `npm run typecheck` is clean and `vite build` succeeds;
- the dev server serves the app: ready in 9 s, no console errors, and a 12 N press on C4 gives let-off, a strike at 3.15 m/s and damping.

**Phase 6 items already in place from earlier phases:**
- 12 camera presets;
- playback at 1× / 0.25× / 0.1×, pause and single-step;
- quality low / medium / high with dynamic resolution and automatic downgrade.

**Reviews:** the Phase 3 round-2 anatomist review, the Phase 4 piano-technician and anatomist reviews, and a Phase 6 review have not been run.

## Stage A — Support accounting and validation protocol (docs/VISION.md §4)
**Support accounting** (`src/physics/support.ts`): after a step, each arm joint's equation of motion is split into the torques acting on it:
- muscles (native, elastic-tendon, extensor hood, lateral bands);
- motors (joint servos: torque, on/off state, mechanical power and work);
- MuJoCo joint springs and damping;
- custom tissue (end range, juncturae, DIP–PIP link);
- end stops, shoulder-girdle coupling reactions, thumb-opposition coupling reactions, key contact, other contact, friction, external loads;
- gravity, velocity effects, inertia, and the residual.

The categories reproduce MuJoCo's force arrays exactly (≤ 1e-15 N·m). The residual equals the constraint solver's stationarity gradient: ~1e-12 N·m normally, up to ~1e-3 N·m at contact onsets (1–2 solver iterations there). It is reported, not hidden. Every equality constraint is classified explicitly. Each sample carries the time its forces were evaluated (the start of the completed step) and the motor flags of that step. The live snapshot is withheld after a reset or teleport until the next step.

Where it shows up:
- **Preset recorder:** a support record (12 featured joints × 14 quantities, every 2 ms) and a per-joint summary for all 29 pose joints. There is a separate support CSV export.
- **Technique panel:** a live "what holds each joint" display.
- **Readout rename:** the old "muscle effort" readout is now "integrated model activation (not energy, fatigue or injury)".

Tests: `tests/stageA-support.test.ts`, 18/18. They cover:
- bookkeeping closure;
- the gravity term against independent inverse dynamics;
- a known 10 N load at the hand, taken up by the elbow motor with the opposite sign (2.933 vs −2.933 N·m);
- observation-only recording (trajectories and strikes bit-identical);
- an auditable record for every preset;
- the arm-drop elbow motor recorded as off during its release;
- named-constraint attribution (girdle, thumb, DIP–PIP);
- dense vs sparse Jacobians;
- snapshot provenance after a teleport;
- live snapshots every step leaving full state and strikes bit-identical;
- motor flags kept for the step that produced the forces, even when servo gains change before the snapshot.

All of this was revised after ChatGPT's Stage A review (via the Codex CLI).

**What it shows about the current presets (the audit the plan asked for):**
- Motors assist 27–29 of the 29 pose joints in every preset.
- At the elbow, motor torque is 2.5–3.2 N·m RMS against 0.34–0.62 N·m from muscles, while gravity is about 2.5 N·m.
- So the presets' arm support is mostly artificial, as STATUS already stated qualitatively. This is now measured. Stage C addresses it.

**Validation protocol:** `docs/VALIDATION.md`, declared before any tuning. It contains:
- rules (calibration kept apart from validation; conditions matched or the mismatch stated; data-derived tolerances; unvalidated items labelled);
- the first-milestone tasks;
- engineering criteria E1–E7 (Stage C gate);
- human-agreement criteria V1–V5 for Stage D: passive finger coupling (Lang & Schieber 2004, primary), active individuation (Häger-Ross & Schieber 2000), range of motion (Hume 1990), key force profile (Kinoshita 2007, upright piano: indicative), grand-action timing (Goebl 2005);
- later-stage criteria;
- the list of calibration data;
- gaps and measurement routes.

## Stage B — Mechanics that could invalidate the first task (docs/VISION.md §4)
Decision on how to handle what this stage broke: ChatGPT, "modified A". The documented parameters are the default; MyoArm's forces remain only as a labelled legacy option (`muscleForceSource`). Checks invalidated by the corrections stay visible as expected failures, each with its reason and owner (`tests/known-failures.ts`). An expected failure that starts passing fails the suite, so the list cannot go stale.

**Muscle parameters, now from documented sources (`config muscleForce`, `compliant`):**
- Peak forces of all 50 muscles in Holzbaur et al. 2005 Table 1 come from that table. The 13 hand intrinsics come from Jacobson et al. 1992 PCSA by Holzbaur's method (× 2.2/2.7 × 45 N/cm²).
- MyoArm's forces had been used until now:
  - forearm and hand muscles were 2–10× stronger (FCR 408 vs 74 N, EDC5 139 vs 13 N, PQ 285 vs 76 N);
  - shoulder and elbow muscles differed by about ±50 %;
  - MyoHand's lumped lumbrical/radial-band muscles were 2–6.5× too strong.
- Fibre lengths and pennation of the 24 elastic-tendon muscles also come from Holzbaur's table now (recalled values were up to 55 % off; APL 4.6 vs 7.1 cm).
- **Corroboration:** peak isometric wrist strength was 40/16 N·m (flexion/extension) and is now 13.5/7.5 N·m, against the 11/6.5 N·m measured (Delp et al. 1996). Holzbaur's forces were scaled to reproduce these values, so this is calibration consistency, not independent validation.

**Forearm rotation (biceps):** MyoArm had no wrapping surface around the radius.
- **Problem:** at the pianist's ≈ 70° pronation the biceps lost its supination moment arm (+0.5 mm) and reversed beyond it, while Haugstvedt et al. 2001 measured about +10 mm.
- **Fix:** a cylinder on the radial neck, taken from the bone mesh (centroid and radius at the insertion level, not tuned). The tendon enters it via a point in the cubital fossa, 12 mm in front of the neck.
- **Result:** +7.5 to +8.4 mm at 50–90° pronation (data 9.2–10.5). Full-range rms error halved, from 8.5 to 4.6 mm.
- **The path is smooth:** no length jumps over −90…90° at three elbow angles, and dL/dq equals the moment arm to within 0.003 mm.
- **Wrap side:** the side (anteromedial, toward the ulna) was confirmed by scanning 8 sides against Haugstvedt, so those data are partly calibration now.
- **Both biceps heads** are smooth and length-consistent, and supinate throughout 0–90° pronation at elbow 30/90/120°.
- **Elbow flexion moment arm** is 43.9 mm at 90° (within Murray 1995's range; corroboration only) and 28.7–43.9 mm over elbow 30–120° × rotation −60/0/60°.
- **This fix restored the posture hold:** the Phase 3 hold checks pass again with the documented forces.

**Energy consistency of the custom forces:**
- **Extensor hood:** the applied force disagreed with the effective-length change by 17.6 % on average. It is now 0.007 %: constant reference IP moment arms, plus the derivative of the MCP-dependent hood factors.
- **Juncturae:** 59 % (median) disagreement → exact. Each band is now a spring between the two tendons, with constant reference moment arms at the finger joints only. The applied torque equals −∇(½k·s²) to 0 N·m, tested for both stretch signs with relaxed tendons.
  - The former cap ("relief never exceeds the relieved tendon's tension") broke the equal-and-opposite pair, so it is removed.
  - APPROXIMATION: with relaxed tendons the relief does exceed the tendon's tension (1.2–8.4 N in the test cases, recorded each step in `juncturaeExcessRelief`).
  - This choice moves V1 passive coupling by about 0.025: 0.930 uncapped, 0.905 capped.
- **Lateral bands:** still approximate (expected failure). The intrinsic muscles' own length omits the DIP excursion, up to 12 % of their length envelope. Fix: route those tendons over the DIP.

**Sensitivity, passive finger coupling (V1 protocol; report only, nothing tuned to it):**
- Final model: passive index individuation **0.930** (large arc; Lang & Schieber: 0.87, pre-declared bound 0.80–0.95).
- Juncturae stiffness ×0.5 → 0.894, ×2 → 0.907. Non-monotonic: a stiffer band also pulls the instructed tendon's neighbours back.
- All muscle forces ±20 % → 0.928–0.931.
- Relief cap on (previous formulation) → 0.905.
- The radial-intrinsic split has no passive effect (0.930).
- So the juncturae (stiffness and slack-tendon behaviour, both ESTIMATES) are the uncertainties that matter most for V1.

**Active split sensitivity, UNRESOLVED:** maximal isometric moments of the index intrinsics (RI2, LU_RB2, UI_UB2) at full activation in the playing posture:

| Split | MCP flexion | PIP extension |
|---|---|---|
| Documented split | 258 N·mm | −142 N·mm |
| All radial force in RI2 | 280 N·mm | −51 N·mm |
| All radial force in LU_RB2 | 236 N·mm | −233 N·mm |

The split changes intrinsic PIP extension 4.6×. Until the mapping is resolved (anatomical fibre-split data), **no Stage C/D claim may rest on intrinsic PIP-extension magnitudes** ("intrinsic plus" strength). MCP flexion varies ±8 %.

**Hand-intrinsic mapping (auditable):** forces are Jacobson et al. 1992 Table I PCSA × 2.2/2.7 × 45 N/cm².

| Digit | Radial side | Radial total | RI : LU_RB (MyoArm proportion) | Ulnar side (UI_UB) |
|---|---|---|---|---|
| Index | DI1 1.50 cm² + Lum1 0.11 cm² | 59.0 N | 29.5 : 29.5 N (61:61) | PI2 0.75 cm² → 27.5 N |
| Middle | DI2 1.34 + Lum2 0.08 | 52.0 N | 19.9 : 32.1 N (61:98) | DI3 0.95 → 34.8 N |
| Ring | PI3 0.65 + Lum3 0.08 | 26.7 N | 14.9 : 11.8 N (97:77) | DI4 0.91 → 33.4 N |
| Little | PI4 0.61 + Lum4 0.06 | 24.6 N | 13.7 : 10.9 N (60:48) | AbDM 0.89 → 32.6 N |

OP (opponens pollicis): OpP 1.02 cm² → 37.4 N.

**Remaining discrepancies, which limit claims:**
- **Pronator teres reverses beyond ≈ 65° pronation.** The model gives +1.5 mm at 70°, the data −2.2 mm. A bone-derived wrap reproduced the data on no side. Claims about pronation at high pronation must rely on pronator quadratus, which matches the data (−4.4 mm).
- **Supinator moment arm is 2–3× the data.**
- **Biceps supination moment arm, outside the playing range:** about 23 % low at neutral rotation (8.9 vs 11.5 mm) and too large in full supination (10–13 vs 0.7–4 mm). MyoArm's tuberosity orientation seems about 50° off; at 50–90° pronation the error is ≤ 2.3 mm.
- **Fibre operating range:** tendon slack lengths are derived from this model's geometry (3–5 cm longer than Holzbaur's for the extensors and thumb muscles). As a result, 11 muscles reach 0.16–0.39 L0 at combined wrist+finger extremes (rigid-tendon estimate), below the sarcomere limit. Forces in such combined extreme postures are unreliable; the piano postures are mid-range.
- **Scripted presets:** the arm-drop and forearm-rotation presets no longer sound the intended notes (Phase 4, 3 expected failures). Their excitation bursts were tuned on the over-strong muscles; the rotation strokes relied on pronator quadratus at 285 N instead of 76 N. They will be re-derived after Stage C. The finger strike and the five-finger exercise still work.

**Re-calibration forced by the corrected forces:** the passive-force scale of MuJoCo's native muscles was calibrated to MyoArm's forces so that a limp arm hangs naturally. It is re-calibrated from 0.3 to 0.15, which gives 5.5° shoulder elevation and 14° elbow flexion (target < 5° and ≈ 15°). Labelled as calibration in the config.

Tests: `tests/stageB-mechanics.test.ts`.

