# PLAN — Pianist's right arm on a grand piano (physics + visuals)

Living document. Decisions and assumptions are recorded here so the user never has to be asked.
Status of each phase lives in `STATUS.md`.

## 1. Phase 0 spike results (2026-10-24, this laptop: 8-thread Intel CPU, Intel UHD 620 iGPU, 16 GB)

| Question | Result | Decision |
|---|---|---|
| Official MuJoCo WASM? | `@mujoco/mujoco@3.17.0` on npm (google-deepmind/mujoco `wasm/`, Apache-2.0). Loads MJCF with a spatial tendon, a wrapping cylinder and a muscle actuator; steps in Node **and** in headless Chrome; `ten_length`, `ten_velocity`, `actuator_force` readable as live typed-array views. | **Use it.** Rapier was not needed (it has no tendons, no muscle actuators). |
| Vite + WASM | Vite pre-bundling breaks the relative `.wasm` URL. Fixed with `optimizeDeps.exclude` + `?url` import + `locateFile`. | Keep that setup. |
| Headless screenshots | Playwright + system Chrome with `--use-angle=swiftshader --enable-unsafe-swiftshader` gives WebGL 2. | `npm run shots` uses that. |
| Starting musculoskeletal model | MyoHub/myo_sim **MyoArm** (Apache-2.0; derived from MoBL-ARMS / Holzbaur 2005 + MyoHand): clavicle, scapula (scapulohumeral rhythm via equality constraints), humerus, ulna, radius, 8 carpals, 5 metacarpals, 14 phalanges, 38 DOF, 63 Hill-type muscles, 67 spatial tendons with wrapping, bone meshes. Composed with its passive torso scaffold (`myoarm_r`). | **Adapt it.** Vendored as a flattened MJCF in `vendor/myoarm/` (regenerate with `tools/vendor_myoarm.py`). |
| Cost of the arm in WASM | 0.45 ms per `mj_step` (dt = 1 ms, implicitfast) in Node after warm-up → ~2.2× real time. `mj_fwdPosition` (tendon wrapping + transmission) dominates. | Physics runs in a **Web Worker**, the main thread only renders. Piano keys outside the arm's reach are not in the arm model (see §4.1). |
| Hand/arm skin mesh | MakeHuman base mesh `base.obj` + default rig weights `default_weights.mhw` are **CC0** (MakeHuman license.txt §C). | Phase 5: extract arm/hand/shoulder region, fit to the MyoArm skeleton, subdivide, add nails, custom skin shader. Blender is not installed; not needed. |
| Piano samples | Salamander Grand Piano V3 (Alexander Holm, **CC-BY 3.0**), 16 velocity layers, every minor third, 48 kHz FLAC, downloadable from github.com/sfzinstruments/SalamanderGrandPiano. System `ffmpeg` present. | Download a subset (5 velocity layers × 30 notes), transcode to Ogg Opus (~10 MB), lazy-load. |

## 2. Subject, units and coordinates

* **Subject:** 50th-percentile adult male, height 1.75 m, body mass 75 kg. This matches the MoBL/Holzbaur geometry MyoArm is built on (humerus 0.29 m, forearm 0.24 m). Segment masses are set from de Leva (1996).
* **Units:** SI everywhere (m, kg, s, N, rad internally; the UI shows degrees, mm and grams where that's what a pianist thinks in).
* **World frame (MuJoCo):** z up, x along the keyboard from bass to treble, +y from the player toward the fallboard; the front edge of the white keys is at y = 0, the floor at z = 0. Three.js renders this through a root group rotated −90° about x (Three.js is y-up).

## 3. Architecture

```
config/sim.config.ts      single source of truth: every number + unit + source
vendor/myoarm/            flattened MyoArm MJCF + bone meshes (Apache-2.0)
tools/build-model.ts      config + vendor → public/model/{arm_scene.xml, piano_only.xml}
src/physics/
  sim-core.ts             SimCore: loads MuJoCo, steps at fixed dt, runs the piano-action
                          logic (escapement, strike detection), muscles, presets. Pure TS,
                          runs in Node (tests) and in the Web Worker (app).
  piano-action.ts         per-key escapement/backcheck state machine + strike detection
  muscles.ts              Hill-type muscles (rigid & compliant tendon, Millard 2013)
  hold-posture.ts         static optimization: activations that hold a pose against gravity
  presets.ts              hand-authored activation timelines
  worker.ts               worker wrapper: real-time pacing, speed, pause, snapshots → main
src/render/               Three.js scene, piano meshes, bones, muscles, skin, post-processing
src/audio/                Web Audio sampler, velocity layers, damper release
src/ui/                   panels (pose sliders, muscle sliders, presets, charts, readouts)
src/test-api.ts           window.sim + URL parameters to put the app into any exact state
tests/                    Node tests (physics acceptance numbers), `npm test`
scripts/shots.ts          Playwright screenshots, `npm run shots`
```

* **Fixed timestep** dt = 1 ms (config). The worker advances simulated time by `speed × wall-clock` using whole steps; speed (1, 0.25, 0.1) and pause never change dt. Rendering interpolates between the two latest snapshots. Quality settings touch rendering only.
* **Determinism:** same model, same initial state, same control timeline → bit-identical results (MuJoCo is deterministic; presets are functions of simulated time only; no `Math.random` in physics).
* **Two MuJoCo models, same generator:** `arm_scene.xml` = torso + arm + the keys in the arm's reach (config `piano.simulatedRange`, default F3–C7); `piano_only.xml` = all 88 keys, no arm (Phase 1 tests, and debug presses of keys outside the arm's reach). Both get their keys from the same `buildKeyAction()` function and parameters, so a key behaves identically in both.

## 4. Physics design

### 4.1 Keyboard and grand action (Phase 1)
Every key is two MuJoCo bodies:
1. **Key lever** — hinge at the balance rail. Inertia from key geometry (basswood) plus lead weights; front-rail and back-rail felt modelled as soft joint limits (`solreflimit` tuned to felt stiffness/damping); bushing friction as joint `frictionloss`.
2. **Hammer** — hinge at the hammer flange, realistic mass and moment of inertia about the flange.

**Key → hammer drive:** a frictionless (`condim=1`) contact between a "jack" capsule on the key and a "knuckle" cylinder on the hammer shank. The lever arms are chosen so that the overall action ratio (hammer-head travel / key-front travel) is ~5.5, the value of a regulated grand (the wippen's extra leverage is folded into the jack position — documented simplification). The hammer's weight rests on the jack, so it loads the key exactly like a real action (it's part of the touch weight).

**Escapement (let-off):** when the key reaches the let-off depth (hammer ≈ 2 mm from the string), the jack contact is switched off (the jack trips). The hammer flies freely, strikes a fixed string geom, rebounds, and is caught by the **backcheck** (a contact switched on only while the key is down and after let-off). The jack resets when the key returns to near rest (single escapement; the repetition lever is not modelled → fast repetition from a half-raised key is not possible; documented).

**Damper:** lifts when the key passes ~45 % of the dip; its weight is part of the key balance (simplification: in a real grand the damper load begins at mid-stroke). When the key returns past that point, the damper falls and the note is damped.

**Strike detection:** the first step with hammer–string contact; hammer-head velocity is the velocity at the step before contact. A key press too slow to throw the hammer past the let-off point produces no sound, as on a real piano.

**Touch weight:** with key + hammer + leads, static balance weight at the key front ≈ 37 g, friction ≈ 13 g → down-weight ≈ 50 g, up-weight ≈ 24 g (Steinway-style regulation targets).

### 4.2 Skeleton (Phase 2)
MyoArm kinematics: shoulder girdle with coupled clavicle/scapula (scapulohumeral rhythm), glenohumeral 3 DOF (plane of elevation, elevation, axial rotation), elbow flexion with carrying angle, pronation–supination about the anatomical radius–ulna axis (hand attached to the radius), wrist flexion and deviation, MCP flexion + abduction, PIP, DIP for fingers 2–5, thumb CMC (2 non-orthogonal axes), MCP, IP. Joint ranges are overridden from published normal ROM where MyoArm's are narrower (wrist, MCP extension). Masses scaled to de Leva. Torso fixed to the bench.

### 4.3 Muscles (Phase 3)
MyoArm's 63 muscles (MuJoCo Hill-type, rigid tendon). Extended with: compliant-tendon Millard (2013) damped-equilibrium model in TS for the long-tendon extrinsic finger and wrist muscles (forces applied through the same spatial tendon via a force actuator); the missing thenar/hypothenar muscles (APB, FPB, AdP, ADM) added from Jacobson (1992)/Holzbaur parameters; juncturae tendinum (elastic couplings between EDC 3–5 tendons); shared FDP belly for fingers 3–5 (coupled activation). Activation dynamics: MuJoCo `muscle` dynamics (τ_act 10 ms, τ_deact 40 ms).

**Postural tone / hold posture:** static optimization each control tick: required joint torques (inverse dynamics, gravity + PD toward target pose) → muscle activations a ∈ [0,1] minimizing Σa² via projected-gradient bounded least squares on the moment-arm matrix. It's a tool for presets and pose holding — not autonomous playing.

### 4.4 Contact (Phase 4)
Fingertip pads as soft ellipsoids with MuJoCo `solref`/`solimp` tuned to fingertip-pulp compliance (Serina et al. 1997: ~1–3 mm at 1–5 N, stiffening); nails as harder geoms; friction μ ≈ 0.6–0.8 (skin on lacquered/plastic key). Collision filtering by contype/conaffinity bits: fingers ↔ keys/keyslip/fallboard only; no key–key collisions.

## 5. Rendering (Phase 5–6)
Three.js WebGL2, PBR (`MeshPhysicalMaterial`), HDRI from Poly Haven (CC0), PCF soft shadows, N8AO/SSAO-style ambient occlusion via post-processing (`postprocessing`-style passes from three/examples), SMAA, AgX tone mapping, sRGB output. Skin: custom shader extension (wrap diffuse + thickness-based transmission + detail normals + nails). Piano: clearcoat lacquer, ivory-like keys with subtle subsurface tint, felt, wood, brass. Optional planar reflection on the fallboard (high quality only).

## 6. Simplifications (and what a pianist would notice)

| Simplification | Effect on what you observe |
|---|---|
| Wippen + jack + repetition lever reduced to a direct jack contact with equivalent leverage; single escapement | Correct dip, let-off, aftertouch, touch weight and hammer speeds; no fast repetition from half-key rise. |
| Hammer shank is rigid (no shank flex) | Slightly higher peak hammer velocity at ff than a real flexing shank. |
| Strings are a rigid felt-contact target, no string dynamics; sound from samples | Tone depends only on hammer velocity (as on a real piano) but not on subtle shank/string interactions. |
| Damper weight lumped into key balance | Touch weight is constant over the dip instead of rising at mid-stroke. |
| Keys outside the arm's reach are not in the arm model (but are simulated identically in the piano-only model) | No visible effect; those keys are unreachable by a fixed-torso right arm. |
| Torso fixed to bench (no trunk lean); left arm absent | You can't study trunk involvement. |
| Rigid-tendon muscles for short-tendon muscles; small joint armature (1e-4 kg·m²) and damping on finger joints for numerical stability | Very slightly sluggish fingers at the 1–2 ms scale. |
| Carpal bones move as one unit for wrist motion (MyoArm couples them) | Wrist kinematics are a 2-DOF approximation of the real carpal chain. |
| Extensor hood approximated by MyoArm's radial/ulnar band tendons (LU_RB, UI_UB, RI) | Intrinsic-plus / claw behaviour present but not tissue-exact. |

## 7. Verification
* `npm test` — Node acceptance tests, prints all measured numbers.
* `npm run shots` — Playwright screenshots into `shots/phaseN/`.
* After every phase: own review + independent reviewer subagents (anatomist/biomechanist, piano technician, AAA art director) that see only screenshots, test output, spec and reference photos. Pass = every relevant score ≥ 8, max 4 rounds. Scores in STATUS.md.
* Git commit after every phase and at smaller milestones.

## 8. Phase acceptance (summary; details in the original brief, reproduced in tests)
1. Piano geometry ±0.2 mm; DW 48–52 g, UW 20–27 g; dip 9.5–10.5 mm; let-off ~2 mm, aftertouch ~1 mm; blow ~45 mm; hammer velocity monotonic in press force, 0.5–6 m/s; slow press silent; clean return; stress test.
2. Masses/lengths ±3 %; sliders stop at limits ±2°; passive fall stable; pose screenshots.
3. Functional anatomy tests (biceps supinates, FDS spares DIP, EDC claw, lumbricals intrinsic-plus, finger 4 coupling), moment-arm plots vs Murray 1995 / An 1983, 60 s random-activation stress test.
4. Presets deterministic; one note per strike; loud > soft; arm-weight drop forces in literature range; no penetration.
5. Skin view/anatomy view, no collapse, art-director ≥ 8.
6. Cameras, playback speeds, quality levels, performance numbers.

## 9. Risks
* **Performance** (arm 0.45 ms/step): worker + reduced key set; if still short, dt → 2 ms (MyoSuite's native dt) for real-time with a documented note.
* **Stability of light finger bodies under tendon forces:** implicitfast integrator, armature, joint damping, soft contacts.
* **Skin fitting** of the MakeHuman hand to the MyoArm skeleton: per-bone affine rest-pose fitting + twist bones; fall back to procedural implicit-surface mesh if needed.
* **Headless rendering speed** (SwiftShader) for screenshots: fine for stills; performance measured separately.
