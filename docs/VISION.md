# Piano Laboratory — Goal and Execution Plan

Status: execution baseline accepted by Claude and ChatGPT, 26 October 2026. Claude's conditional acceptance is recorded in PR #1, comment 6420915545; its sole blocking correction to section 5 is adopted below. Based on the user's goals and source review of commit 55b4c1c7948e5892dc9fc5da8cbee6c2f17833e7. Agreement on this plan does not establish experimental validation. Implementation has not started under this planning PR.

## 1. The goal

Build a real-time, interactive piano laboratory linking a pianist's intention and reported sensations to the physical behaviour of the right arm and hand, their interaction with a grand-piano action, and the resulting sound.

The laboratory must let a pianist:
- Explore muscle activation or movement intentions and inspect how the arm, wrist and neighbouring fingers respond.
- Compare ways of performing the same musical task, under specified timing, hammer-speed and release conditions.
- Investigate pedagogical explanations and communicate conclusions supported by independent evidence.

Movement must be produced through the stated muscle, tissue, gravity and contact mechanisms. Controllers, task targets and experimental inputs remain explicit assumptions. Any artificial motor assistance or prescribed kinematic constraint must be visible and recorded.

Realistic means reproducing relevant independent human and piano measurements within predeclared tolerances, including conditions excluded from tuning. Anatomical detail, visual appearance, numerical precision, human coordination and perceptual agreement are separate qualities to assess.

Subjective sensations are reported observations. Predicted activation, tendon force and joint load are estimates; they do not directly measure sensation, metabolic effort, fatigue or injury probability.

## 2. First milestone

The model supports a playing posture, lifts and returns the index finger, then presses and releases one key, with powered arm-joint motors disabled throughout the evaluated interval. It reproduces the selected measured behaviours within predeclared tolerances.

Test both hovering and a hand supported by explicitly recorded key contact. Assess neighbouring-finger motion and wrist response. Initialisation may place the model in its starting pose; recorded task execution must not teleport or overwrite joint positions or velocities.

The current fixed torso and constrained shoulder-girdle model are retained as disclosed boundary conditions for this milestone. Passing it establishes a muscle-driven task within those boundaries, not a complete physiological account of shoulder support.

Repeated notes are the next milestone after support and single-key interaction are credible.

## 3. What exists and what is not established

Keep and extend the current MuJoCo/TypeScript model, piano action, contact, recorder and tests.

- The model has 63 muscle-tendon units, including 25 compliant-tendon units (24 when this plan was agreed; PT joined in Stage B); several anatomical structures remain absent or simplified.
- The HoldPosture controller already solves for muscle excitations. Improve or replace components as evidence requires; a second controller from scratch is not a prerequisite.
- Technique presets use scripted excitation schedules and extensive joint-servo support; their trajectories and hand placements include tuned choices.
- Piano mechanics are an equivalent reduced model, not a component-by-component grand action.
- Sound is sampled and depends on hammer velocity; it cannot test additional touch-dependent sound mechanisms.
- The existing test suite checks selected behaviour, numerical robustness and reproducibility. Its saved pass count is not a general validation of human coordination.
- Current recorded performance falls short of real time on the development laptop. Source inspection is not an independent rerun of those benchmarks.

## 4. Work sequence and gates

### Stage A — Evidence definition and support accounting

These two tasks begin together. Instrumentation may proceed while selecting the validation data; behavioural tuning waits for the validation protocol.

A1. Create the validation protocol in docs/VALIDATION.md:
- Name each experimental task and its boundary conditions.
- Identify the actual source, dataset version and relevant units, populations and measurement uncertainty.
- Separate data used for calibration from data reserved for validation.
- Declare numerical tolerances, processing choices and pass/fail rules before behavioural tuning.
- If suitable data are missing, label the criterion unvalidated and identify a measurement route. Do not invent numerical precision or infer full muscle activity from video/MIDI alone.
- Use existing measurements where suitable. Access to a particular laboratory is not a dependency for starting instrumentation.

A2. Extend the recorder and display to separate:
- Muscle contributions to joint torque and activation.
- Powered joint-servo torque, enable state and mechanical power.
- Passive joint/tissue contributions.
- Finger/key and other external contact contributions.
- Relevant constraint reactions and fixed-support assumptions.
- Numerical torque-balance residuals, with clearly defined signs and coordinate frames.

Do not combine incomparable quantities into percentages of total support. Where force or torque shares are useful, define the axis, reference and denominator, preserving signed contributions.

Record motor torque as well as power: a stationary motor can support a load while performing zero mechanical work. Account for custom applied muscle/hood forces as well as MuJoCo's native actuators, and separate them from other applied forces to avoid double counting.

Rename the current effort readout to integrated model activation (or equivalent explicit wording). Show motor assistance alongside it. It is not a metabolic-energy, fatigue or injury measure.

Stage A gate: every existing preset has an auditable support record; new signals are checked in simple known-load cases; simulation trajectories and strike events remain unchanged by observation-only instrumentation. The validation protocol distinguishes available evidence from unresolved gaps.

### Stage B — Resolve mechanics that could invalidate the task

Investigate, correct where warranted, and document:
- Forearm-rotation moment arms across the playing range, especially the known biceps/pronator-teres deviations at high pronation.
- Muscle dimensions currently described as recalled values: verify the original tables, units, digit indexing and model scaling.
- Extensor-hood length/velocity/force consistency and associated mechanical power; include custom intrinsic lateral-band and tendon-coupling contributions in the consistency audit.
- Whether assumed finger couplings and tissue/contact parameters materially affect the first task.

Use sensitivity analysis to prioritise uncertainties. A rigid tendon or simplified structure is not automatically wrong for the question; add detail when it changes relevant predictions beyond the declared tolerance.

Stage B gate: each relevant discrepancy is resolved, bounded by evidence, or explicitly prevents a stronger claim. Matching data used to tune a parameter is calibration, not independent validation.

### Stage C — Muscle-driven postural control

Extend the existing controller to support the first task:
- Stable posture against gravity, including recorded key-contact loads.
- Stabilisation through muscle activation and appropriate muscle/tendon mechanics.
- Feedback and task preparation with stated assumptions about sensing, delays and co-contraction.
- Explicit torque residuals, tracking errors and any actuator saturation.

Do not claim that a controller replicates the nervous system merely because it includes feedback, co-contraction or feedforward commands. These are hypotheses about control, to be compared with observations.

Stage C gate: hovering and supported postures meet the predeclared engineering stability and tracking criteria, with powered arm servos disabled for the entire evaluation interval. Passive structures and fixed boundaries remain disclosed.

### Stage D — Index-finger lift and single-key interaction

Execute lifting/returning, then pressing/releasing one key without scripted neighbour trajectories, task-time teleporting, or motor assistance. Task targets and activation schedules may be prescribed as experimental inputs; label them. Outcomes of uncommanded joints arise from the stated mechanics and controller.

Record finger and wrist trajectories, force-time profiles, key travel, hammer velocity, release timing, muscle signals and all assistance channels.

Stage D gate: the task succeeds reproducibly and meets the independent validation criteria, including wrist positions, speeds and finger configurations reserved from tuning. A mechanically successful trial without empirical agreement remains a functioning simulation, not a validated human explanation.

### Stage E — Repeated-note comparison

Compare coordination strategies under matched task requirements: note timing, hammer speed, note duration/release, starting conditions and piano configuration. Report muscle activation, forces, motor/constraint assistance, movement and variability separately.

Relate model estimates to reported sensations without equating the two. Additional EMG can constrain predictions where available; it does not uniquely establish every internal force.

Stage E gate: communicate only findings supported for the tested people/model, task and conditions. Prediction, measurement and subjective report remain distinguishable.

## 5. Real-time interaction

Real-time interaction is a product requirement. Benchmark it throughout development.

Record the agreed target hardware, model/key subset, physics timestep, controller update rate, visual quality, sustained simulated-time/wall-time ratio, rendering rate and input latency.

Validation (Stages A–E gates) uses the **reference configuration** (full model, 1 ms timestep) regardless of its speed; real-time performance is not a gate for Stages A–E.

Real-time acceptance applies to a declared **interactive configuration** (for example a reduced key range, a lower controller rate or fewer recorded channels). That configuration must reproduce the reference on the outputs relevant to the demonstrated task within predeclared tolerances, and this agreement is tested, not assumed. Neither the timestep nor any piano constraint may change unless the piano acceptance checks still pass.

If no valid interactive configuration reaches real time on the target hardware, the benchmark reports the achieved simulated/wall-time ratio and the limiting costs, and the interactive mode runs as declared slow motion. A finer or separate calculation is added only for a demonstrated need.

## 6. Tone study alongside body work

Begin with a defined perceptual question and real recordings. Specify whether the question concerns the total audible event, string spectrum, attack/action noise, loudness, voicing, timing or player experience.

For claims independent of hammer speed, measure/control hammer speed and relevant piano state; loudness-normalised recordings alone are insufficient. Use repeatable recording conditions and blinded listening where perception is the outcome.

Select the acoustic model after identifying the effect and measurements it needs to reproduce. The current sampler remains useful for exploration but cannot prove effects outside its inputs. A detailed acoustic engine is not a dependency of the first body milestone.

## 7. Later expansion

After the first validated tasks:
1. Neighbouring notes, rotation, weight transfer and passages, with additional independent checks.
2. Alternative movements generated by optimisation with explicit costs and constraints, tested for sensitivity and compared with humans.
3. Acoustic mechanisms supported by the tone study.
4. Individual scaling and comparison with a player's recordings, with uncertainty stated.

Current scope excludes tissue fracture, clinical injury prediction and a universal correct-technique verdict. Complete shoulder/trunk support and all missing anatomy belong in later scope when the question requires them.

Observation-journal entries supply experiences, candidate behaviours and hypotheses. A proposed cause is investigated rather than made an obligatory simulator outcome.

## 8. Immediate implementation assignment

Begin Stage A: support/assistance accounting and the evidence protocol. It is the first development change, not a new collection of technique presets.

Expected code areas:
- src/physics/technique.ts: recorder, summaries and CSV.
- src/physics/arm.ts and arm-commands.ts: servo state and mode accounting.
- src/physics/muscles.ts: attribution of custom applied muscle/tissue forces.
- src/ui/technique-panel.ts and related protocol/client plumbing: clearly labelled display.
- tests/: targeted torque/sign/known-load and observation-only regression checks.

Keep execution work separate from this planning PR. Existing source documentation is background; when it conflicts with this execution plan, record the discrepancy rather than assuming old phase-completion labels establish validation.

## 9. Review outcome

Claude accepted sections 1–4 and 6–8 and requested the section 5 replacement adopted above. ChatGPT accepts that replacement. The goal, first milestone and Stages A–E are the agreed execution baseline.

Review: https://github.com/egsvi2508-debug/pianist-arm-simulator/pull/1#issuecomment-6420915545

Retain the following implementation checks from Claude's review for Stage A:
- Define torque-balance diagnostics consistently with the integrator and state being sampled; verify in known-load cases.
- Keep observation-only diagnostics read-only or on scratch simulation data; verify trajectories and strike events are unchanged.
- Attribute custom applied forces where they are written, and separate native muscle and servo actuator contributions before summing them.

Real time remains the long-term product goal. Declared slow motion permits scientifically useful development on slower hardware; it is not completion of real-time acceptance.

This PR settles the plan only. Implementation and merging remain separate actions.
