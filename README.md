# Pianist Arm Simulator

A browser simulation of a seated pianist's right arm at a grand piano.
- **Physics:** MuJoCo (WebAssembly) runs a musculoskeletal arm, from clavicle and scapula to the fingertips, with 63 muscles (25 of them Hill models with elastic tendons). It also runs a mechanically modelled grand-piano action: keys, jacks, repetition levers, hammers, backchecks and dampers.
- **Rendering and sound:** Three.js draws the scene, and recorded samples sound at the moment the simulated hammer reaches the string.

There is no autonomous playing. The arm moves only when you pose it, excite muscles, press keys, or start one of the four fixed technique presets. What then happens at the keys is the physics' answer.

Project state, review scores and known deviations are in [STATUS.md](STATUS.md); the design is in [PLAN.md](PLAN.md); the agreed goal and execution plan are in [docs/VISION.md](docs/VISION.md), and the validation protocol in [docs/VALIDATION.md](docs/VALIDATION.md).

## Start

Requirements: Node.js ≥ 20 and npm. A desktop browser with WebGL2: Chrome/Chromium is what the numbers below were measured in; Firefox works.

```bash
npm install
```

```bash
npm run build:model
```

```bash
npm run dev
```

Then open **http://127.0.0.1:5173/**.

`build:model` generates the MuJoCo models in `public/model/` from `config/sim.config.ts` and the vendored MyoArm model. The generated files are committed, so it is only needed after changing the config or the model tools. Running it is harmless.

## What you can do

- **Simulation panel (left):**
  - playback at 1×, 0.25× or 0.1×, pause, single step and reset;
  - 12 camera presets (pianist, side, hand, under, top, overview, front, interior, action, arm-front, arm-side, arm-top);
  - quality low/medium/high and the frame-rate mode (see Performance);
  - sound on/off.
- **Posture targets:** joint sliders and posture presets (C–G hand position, full pronation, fist, spread hand, …). The muscles hold the posture you set.
- **Muscles panel (right):** excite any muscle by hand and watch what it does; modes: muscles + hold posture, pose servos, limp.
- **Technique panel (bottom):** four presets:
  - finger-only strike (E4);
  - arm-weight drop (E4, caught by the finger);
  - forearm rotation (two thumb strokes on C4, the stronger one louder);
  - five fingers C–D–E–F–G.

  Alongside them: a live chart of fingertip force per finger and key dip, technique readouts, and CSV export of the full 2 ms recording. A **support display** shows, live, what holds each joint (muscles, motors, passive tissue, key contact, gravity …); yellow = joint motors, i.e. artificial assistance. The support record is exported as a separate CSV.
- **Mouse:** click a key to press it with a virtual finger; drag to orbit, scroll to zoom.

URL parameters (for testing):
- `?scene=piano` loads the piano alone;
- `?view=<camera preset>`, `?quality=low|medium|high`, `?paused=1`;
- `?ui=0` hides the panels;
- `?fps=60` turns the 30 fps physics-priority cap off;
- `?render=0` runs the physics only.

## Tests, screenshots, tools

```bash
npm test
```

Runs the acceptance suites, each in its own process:
- Phase 1 piano (57 checks);
- Phase 2 skeleton (28);
- Phase 3 muscles (60);
- Phase 4 playing (18);
- Stage A support accounting (18);
- Stage B audit mathematics (45) and mechanics on the built model (16);
- Stage C muscle-only posture holds, motors off (18; `docs/STAGE_C.md`).

Checks listed in `tests/known-failures.ts` are known, documented failures: they print XFAIL with their reason and owner and do not fail the run; one that starts passing prints XPASS and fails the run. It takes 30–45 minutes, mostly long stress runs. Saved outputs are in `shots/phase*/test-output.txt` and `shots/stageB/test-output.txt`.

| Command | What it does |
|---|---|
| `npm run shots` | Renders the screenshot sets in `shots/` with headless Chrome. |
| `npm run perf` | Measures frame rate and physics speed per quality level in headless Chrome on this machine's GPU. |
| `npm run moment-arms` | Compares model moment arms with published data (writes `docs/moment-arms.*`). |
| `npm run audit:mechanics` / `audit:sensitivity` / `audit:readiness` | Stage B evidence: transmission consistency, the 34-case sensitivity experiments (≈ 45 min), and the readiness gate (`docs/STAGE_B.md`). |
| `node --import tsx tools/stage-c-posture.ts` | Stage C evidence: the hover and resting holds with motors off, with and without pushes, against E1–E7 (writes `docs/stageC-posture.json`). |
| `npm run typecheck` | TypeScript check. |

In the browser, `window.sim` exposes a test API, for example:
- `sim.ready()`
- `sim.press(midi, forceN, ms)`, `sim.keyState([60])`, `sim.events()`
- `sim.view('hand')`, `sim.speed(0.25)`, `sim.pause(true)`
- `sim.cmd('preset', 'fiveFinger')`, `sim.cmd('presetCSV')`, `sim.cmd('excite', 'FDS3', 0.3)`
- `sim.stats()` (physics ms per step and the fraction of real time it keeps up with)

## How it works (short)

- **One config file:** `config/sim.config.ts` holds every physical number with its unit and source, or a clearly marked ESTIMATE.
- **Fixed timestep:** 1 ms (implicit-fast integrator). The physics runs in a Web Worker, and the main thread only renders. Slow motion and pause change how much simulated time is run per wall-clock second, never the timestep. The same inputs give bit-identical results; the tests check this.
- **Piano:** each key is a hinged lever coupled to its hammer through jack, repetition-lever and backcheck constraints, regulated to real touchweights (DW ≈ 50 g, UW ≈ 23 g, 10 mm dip, 2 mm let-off). The hammer–string impact uses a Hunt–Crossley felt law, and the hammer speed picks the sample.
- **Arm:** the MyoArm skeleton (MoBL-ARMS + MyoHand) with de Leva segment masses.
  - Muscles follow MuJoCo wrapped tendon paths. An extensor-hood model and juncturae couple the fingers.
  - A 200 Hz posture "tool" chooses muscle excitations, by inverse dynamics plus a sparse box-constrained optimisation, to hold the posture you set.
- **Contact:** soft fingertip pads calibrated to fingertip pulp data (≈ 2.5 mm at 5 N).

## Performance

Real time is not reached on the development laptop (Intel i5-8250U with UHD 620 graphics, often busy with other programs).
- **Cost per simulated millisecond:** about 1.1 ms of CPU in Node and about 2–3 ms in Chrome. On this laptop the physics therefore runs at roughly 35–50 % of real time, shown live as "keeping up" under Readouts.
- **Slow motion:** at 0.25× the slow motion is smooth and exact.
- **What has been done:**
  - idle piano keys are put to sleep (MuJoCo island sleeping) while exactly at rest;
  - the Hill tendon solver and the posture optimiser are tuned;
  - muscles are shaped on the GPU;
  - frames render only when something changed;
  - with "fps auto", rendering drops to 30 fps while the physics is behind (the CPU and GPU share one power budget; interacting with the camera restores full rate).
- **Why the timestep stays at 1 ms:** a 2 ms timestep would be about twice as fast, but it breaks the piano's touch curve (let-off notch, damper pickup) and the key stop, so it is not offered.
- **On a faster machine** the same build runs closer to real time.

## Licences

- Code in this repository: written for this project.
- MuJoCo and its WebAssembly bindings: Apache-2.0.
- MyoArm / MyoHand model and bone meshes (`vendor/myoarm`): Apache-2.0, derived from MoBL-ARMS (Holzbaur et al. 2005).
- Three.js: MIT.
- Salamander Grand Piano V3 samples: Alexander Holm, CC-BY 3.0 (subset in `public/audio/salamander`).
- HDRI and wood texture: Poly Haven, CC0.
