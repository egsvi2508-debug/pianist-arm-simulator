# Stage C — muscle-only posture (in progress)

Goal (docs/VISION.md §4): the arm holds the hovering (T1) and supported (T2) piano postures with
**every arm joint motor disabled for the whole run**, meeting the engineering criteria E1–E7 that
were declared in docs/VALIDATION.md §3 before this work. These are engineering allowances for a
stable, accurate hold; meeting them is **not** evidence of human agreement (that is Stage D).

## Status

| | E1 motors off | E2 tip error | E3 drift | E4 joints | E5 saturation | E6 residual | T2 force / dip | E7 push |
|---|---|---|---|---|---|---|---|---|
| T1 hover | pass | pass (≤ 2.7 mm) | pass (≤ 0.6 mm/s) | pass (0.2° / 3.1°) | pass | pass (≈ 1e-15 N·m) | — | **open** |
| T2 resting | pass | pass (≤ 2.3 mm) | pass (≤ 0.5 mm/s) | pass (0.3° / 3.7°) | pass | pass | pass (0.33–0.42 N; dip ≤ 0.35 mm) | **open** |

The Stage C gate is therefore **not yet met**: push recovery (E7) is open and kept visible as two
expected failures in `tests/known-failures.ts`. Evidence: `docs/stageC-posture.json`
(`node --import tsx tools/stage-c-posture.ts`) and the `stageC` test suite.

## What was found and changed

**1. The task posture was physically invalid.** The default five-finger posture places the middle
and ring fingertips 65–70 mm in from the white-key front. Black keys start 55 mm in and stand
12.5 mm higher, so at a 10 mm hover those fingertips sat inside D#4 and F#4 (1.9 and 3.2 mm
penetration, ≈ 37 N contact forces at t = 0). The "errors" of the first baseline were the contact
pushing the fingers out, not muscle failure (reproduced in `docs/stageC-posture.json`,
`ablations.preStageC_posture_T1_contacts_at_t0`). The Stage C posture (`stageCPosture`,
src/physics/postures.ts) keeps every pad in front of the black keys (25–40 mm in) and defines the
height by the measured distance between each fingertip pad and its own white key (T1 10 mm,
T2 0.2 mm), found by iterating the IK on that distance. T1 starts collision-free; in T2 only the
five pads touch, each its own key.

**2. Two tendon paths of the vendored model skipped a via point.** MyoArm defines FDP3-P7 and
FDP4-P7 on the proximal phalanx, 8–11 mm from the PIP like FDP2/FDP5-P7, but leaves them out of the
FDP3/FDP4 paths, so these tendons bowstring across the PIP (FDP3 PIP moment arm 9.9 mm mid-range,
above An et al. 1983, and 11.4 mm at the T1 posture). With that lever no muscle combination can hold
a curved middle finger: FDP is the only DIP flexor and its PIP:DIP torque ratio (2.7) exceeded what
the posture needs (2.2), leaving the DIP 7° short. Restored in path order (`omittedViaPoints`), no
coordinates changed. The FDP PIP routing factors of digits 3 and 4, which had compensated the
missing points (0.35/0.55), were re-derived by their existing declared rule (mid-range FDP PIP
moment arm = 7.5 mm × digit scale of An 1983): 0.68/0.95, in line with digits 2 and 5 (0.75/0.84).
FDP3/FDP4 PIP now 7.88/7.12 mm. FDS3-P5 is also unused in the vendor file but sits ≈ 10 mm more
distal and palmar than the other digits' points; including it reverses FDS3 at > 60° MCP flexion,
so it was not restored (FDS3 MCP moment arm stays 16.5 mm mid-range, above An's ≤ 15.6 mm).

**3. Controller (src/physics/posture.ts, src/physics/rest-force.ts).** Each change is an
engineering choice made against E1–E7 and labelled so in the config; none is evidence of human
agreement.

- *Activation-lag compensation* (`holdActivationLag` 10 ms, native muscles): the optimiser's output
  is a desired activation; every step the excitation inverts the first-order activation dynamics
  so the activation approaches it with a 10 ms time constant (computed-muscle-control style,
  Thelen & Anderson 2006). Elastic-tendon muscles already track force (`holdForceGain`).
- *Anchored effort penalty* (`prime(…, anchored)`, `holdAnchorLambdaScale` 0.01): for a fixed
  target the static solution is computed with a 100× smaller effort penalty and the penalty then
  measures the distance from that solution, λ‖a − a_static‖², instead of from zero. The plain
  penalty is not scale-aware: finger torques are a few mN·m, so it preferred leaving a 4 mN·m
  residual to co-activating antagonists, and the light fingers turned that residual into a
  start-up transient. Setting a new target clears the anchor (interactive use is unchanged).
- *Integral rate* 2 → 3 /s and *damping ratio* 0.7 → 1.0 (`holdIntegralRate`, `holdDampingRatio`):
  2/s left a slow transient (E3); 5/s and above oscillate; with the anchor, 0.7 left a sustained
  ≈ 2–3 Hz PIP/DIP oscillation of the index finger that critical damping removes.
- *Fingertip resting force* (T2): the hold tool produces a prescribed downward fingertip force
  through the muscles (Jᵀ·F added to the requirement). Load sharing over five contacts and the arm
  is statically indeterminate, so each finger's command is corrected toward 0.40 N by slow integral
  feedback on its sensed key-contact force (`restForceRate` 3/s). **Sensing assumption:** the
  fingertip normal force is known at the 200 Hz controller rate without further delay. 0.40 N sits
  inside the declared 0.3–1.0 N and below the ≈ 0.5 N that starts a key moving at 25–40 mm from its
  front.

Things tried and rejected (recorded so they are not retried blindly): more solver iterations (the
solver had converged); finger weights ×10–100 or effort penalty ×0.01–0.1 without the anchor
(oscillation, abduction errors up to 13°); re-solving every 1 ms (no change); pre-loading the
integral to its static steady state during priming (winds up in unreachable directions, errors up
to 20°); integral rate ≥ 5/s; finger feedback stiffness ×3 (breaks the unperturbed hold); a uniform
background tone of 5 or 10 % in every hand muscle, applied as voluntary excitation that the hold
tool compensates (the unperturbed hold fails: fingertips 18–37 mm off, because a uniform tone is
not torque-neutral and cannot be cancelled within the muscles' bounds).

**4. Side effects, recorded.** The FDP3 fix removed a bowstring whose extra passive PIP flexion had
masked how strongly the simplified extensor-hood transmission extends the PIP when EDC alone extends
the MCP: the Phase 3 "EDC claw" check now shows 3.0° PIP extension (allowance 2°; the pre-Stage C
hold settings give 3.4°, so this is not a controller effect; both in `docs/stageC-posture.json`,
`ablations.edc_claw`). It is an expected failure owned by the
hood-transmission estimates; the hood coefficients were not re-tuned to it. `docs/moment-arms.*` were
regenerated (last generated in Phase 4): FDP3 PIP is now inside An's band, EDM's MCP extension now
just outside it (−4.3 vs −4.7 mm, from the Stage B hood transmission); 55/70 within, as before.
The Stage B evidence was regenerated; its readiness gate stays ready-for-review, and the
finger-strike sensitivity numbers shifted slightly (docs/STAGE_B.md).

**Verification:** 252/260 checks pass, 8 expected failures, 0 unexpected
(`shots/stageC/test-output.txt`).

## What remains open

- **E7 push recovery.** After a 5 N, 50 ms push on the hand the shoulder, elbow and wrist recover
  within 0.25–0.5 s, but the fingers ring for ≈ 1.3 s (tips 3–8 mm off), so E2/E3 fail 0.5 s after
  the push in most directions; in T2 vertical pushes also make a key dip 1.7–3.9 mm. Doubling the
  finger feedback stiffness helps but is not enough. A different stabilisation is needed — for
  example antagonist co-contraction for intrinsic (short-range) muscle stiffness, which the
  effort-minimising optimiser never chooses, applied in the torque null space so it adds stiffness
  but no net torque — and its assumptions must be stated (VISION: feedback,
  co-contraction and feedforward are control hypotheses, not replicas of the nervous system).
- **CMC4/CMC5** are held only by their ligaments; under the holding loads CMC5 settles ≈ 2.8° from
  the IK target, which takes most of the little finger's E2 budget (2.7 of 3 mm).
- The finger feedback gains are very low (0.08 N·m/rad); the hold is stable, but its margins are
  narrow (integral rate 3–4/s works, 5/s oscillates).

## Reproduce

```sh
npm run build:model
node --import tsx tools/stage-c-posture.ts   # writes docs/stageC-posture.json (14 runs)
node --import tsx tests/run-one.ts stageC
```
