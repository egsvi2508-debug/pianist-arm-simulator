# STATUS

| Phase | State | Critic scores per round (≥ 8 = pass) |
|---|---|---|
| 0 Spikes | done | n/a |
| 1 Piano | done (mechanics pass; visuals carried into Phase 5) | Piano technician — mechanics: 7 → 7 → 7.5 → **8.0**; visual: 6.5 → 6 → 5.5 → 6.5. Art director — 4.5 → 5.5 → 5.5 → **6.0** |
| 2 Skeleton | in progress | |
| 3 Muscles | not started | |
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
