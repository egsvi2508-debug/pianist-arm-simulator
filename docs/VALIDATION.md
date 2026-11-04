# Validation protocol

Status: Stage A1 draft, 26 October 2026, declared **before any behavioural tuning** for the first milestone (docs/VISION.md §2, §4). Criteria may only be tightened, or corrected for a documented reading error, without a recorded justification. Changing a tolerance after seeing a model result requires a dated note in §8 explaining why.

The sources are the PDFs collected for the project. Values marked *(fig.)* were read from a published figure and carry the stated reading uncertainty. Values marked *(text)* are quoted from the paper's text or tables.

## 1. Rules

1. **Calibration and validation are kept apart.** Data used to build or tune the model (§6) can only show that the tuning worked. It never counts as independent validation.
2. **Conditions must match, or the mismatch is stated.** Each criterion records the experimental conditions: posture, support, speed, instruction, instrument. If the model condition differs, the criterion says so, and the result is reported as indicative.
3. **Tolerances come from the data.** They are based on the published spread (SD or SE, range across subjects) plus the measurement's own known bias, not chosen to fit the model.
4. **Missing data is labelled, not invented.** A behaviour without suitable published data is marked **UNVALIDATED**, with a measurement route (§7).
5. **Measurement, prediction and report stay distinct.** Simulated muscle activity is a model estimate. EMG is a measurement that constrains it. A player's sensation is a report. None of them stands in for another.
6. **Each criterion is run on the reference configuration:** the full model, 1 ms timestep, joint motors disabled in the evaluated arm joints (VISION §2, §5). Fixed trunk, coupled shoulder girdle and the prescribed thumb opposition rotation are disclosed boundary conditions. **Exception:** a criterion may declare an *external fixture* (for example a driven or locked joint reproducing an experimental apparatus). Fixture joints are not evaluated joints: their reactions are recorded in the support record, and the fixture is stated in the criterion.
7. **Three kinds of bound, never mixed up.**
   - **Data-derived bounds** are computed from published statistics, with the computation written out.
   - **Engineering allowances** are chosen requirements for the model to be usable; they are labelled as such and are not evidence of human agreement.
   - **Exploratory comparisons** have no acceptance bound yet. They are reported, and their quantitative acceptance stays UNVALIDATED until a justified bound exists.
8. **Comparison target.** The model represents one average adult (VISION §1), so a data-derived bound compares the model with the **population mean**. The uncertainty of that mean is its standard error (SE); individual spread (SD, range) is reported for context. Where only SD is published, SE = SD/√n.

## 2. First-milestone tasks and boundary conditions

Common to T1–T4: the reference configuration (rule 6), and the C–G playing posture (fingertips over C4–G4, forearm ≈ 72° pronated). Since Stage C this is `stageCPosture` (src/physics/postures.ts): every fingertip pad in front of the black keys (25–40 mm in from the white-key front) and the pad height defined by the measured distance between each fingertip pad and its own white key (T1: 10 mm; T2: 0.2 mm, then pressed by the prescribed resting force). The earlier `fiveFingerPosture` tips (60–70 mm in) put the middle and ring fingertips inside the black keys at hover heights below the black-key top, so T1/T2 were physically impossible as first set up. Each task starts from a valid configuration: T1 collision-free, T2 with only the five pads touching, each its own key. The simulation is deterministic, so each task is run once from its initial state, and a repeat must be bit-identical. If a stochastic element (motor noise, perturbations) is added later, each task will be run 10 times and a repeatability bound will be declared here before that evaluation. Every number in this table is an **engineering allowance** (rule 7) unless stated otherwise.

| Task | Targets and timing (prescribed inputs) | Recorded outcomes | Pass/fail |
|---|---|---|---|
| T1 Hover hold | Fingertips 10 mm above the key tops; hold 2.0 s after a 0.5 s settling period | Fingertip positions, joint angles, support record, muscle excitations | E1–E6 over the 2.0 s |
| T2 Supported hold | Fingertips resting on the key tops with 0.3–1.0 N per finger (no key moves past 1 mm of dip); hold 2.0 s after 0.5 s settling | As T1, plus contact force per finger and key dips | E1–E6, plus no key beyond 1 mm dip |
| T3 Index lift | From T1 and from T2: index MCP extension of 20° (fingertip rise ≈ 30 mm for a ≈ 90 mm MCP-to-tip lever) in 0.25 s, hold 0.5 s, return in 0.25 s; other fingers and the wrist get no new command | Index trajectory, neighbouring-finger and wrist motion, contact forces (T2 start), support record, excitations | Index reaches 20° ± 3° and returns within 3° of start; E1, E5, E6 throughout; neighbouring motion is an **outcome** (compared in V2/V6), not a pass/fail item |
| T4 Index key press | From T2, 5 presses of the index key (D4 in the C–G posture, thumb on C4). Press k (k = 0…4) is commanded at t_k = 1.0 s·k after the 0.5 s settling period, aiming for key bottom with a hammer velocity of 2.0 m/s (mf) ± 0.3 m/s. The release is commanded at t_k + 0.5 s. | Key travel, finger–key force–time profile, hammer velocity, let-off and strike times, release timing, support record | Each press sounds exactly its key, once, at 2.0 ± 0.3 m/s, with key bottom reached by t_k + 0.15 s. After every release, **including the last**, the key is back at rest by release + 0.30 s (dip < 0.2 mm and key speed < 1 mm/s) and the hammer is back on its rest support (hammer angle within 0.5° of its settled rest value). E1, E5, E6 hold throughout, from the first command to the last release + 0.30 s. |

Task targets and activation schedules are prescribed experimental inputs and are labelled as such. Task execution may not teleport or overwrite joint positions or velocities.

## 3. Engineering criteria (Stage C gate)

These are stability and tracking criteria: **engineering allowances** (rule 7), declared now, not derived from experiments and not evidence of human agreement.

| ID | Quantity | Criterion |
|---|---|---|
| E1 | Motor assistance during the evaluated interval (support record, `src/physics/support.ts`) | Arm joint motors disabled: the recorded motor enable flag (`motorOn`) is 0 for every evaluated joint at every sample, **and** motor torque is exactly 0 on every evaluated joint. Zero torque alone is not enough: an enabled servo can momentarily exert none. |
| E2 | Fingertip position error in T1/T2, all five tips, RMS over the 2 s | ≤ 3 mm (a white key is 22.5 mm wide; the fingertip pad is ≈ 15 mm wide) |
| E3 | Fingertip drift (linear trend over the 2 s) | ≤ 1 mm/s |
| E4 | Joint-angle error of proximal joints (shoulder, elbow, forearm, wrist) | ≤ 2°; fingers ≤ 5° |
| E5 | Muscle saturation | No muscle at excitation 1.0 for more than 5 % of the interval |
| E6 | Torque-balance residual (constraint-solver convergence, support record) | RMS ≤ 1e-3 N·m on every evaluated joint |
| E7 | Robustness | T1/T2 criteria still met after a 5 N, 50 ms push on the hand in any of 6 directions, within 0.5 s |

How the criteria are evaluated (stated with the first evaluation, Stage C; `tools/stage-c-posture.ts`): the evaluated joints are the 29 pose joints. E2 is each fingertip's RMS distance from its position in the target posture; E3 the magnitude of each fingertip's linear-regression velocity over the window; E4 the maximum absolute joint error over the window (proximal = shoulder, elbow/forearm and wrist groups; fingers = finger and thumb groups, including the ligament-held CMC4/5); E5 counts excitation ≥ 0.999; E6 is the per-joint RMS of the support-ledger residual. T2's force condition is the time-averaged key-contact force of each digit in 0.3–1.0 N, and the dip condition the maximum key-front dip of every key at every sample. E7: the push (5 N on the third metacarpal body, world ±x, ±y, ±z) follows the 0.5 s settling period; the 2.0 s window starts 0.5 s after the push ends, and every T1/T2 criterion must hold in it.

## 4. Human-agreement criteria for the first milestone (Stage D gate)

Each criterion records its source, population and sample size, measurement method and known biases, the exact table or figure used and how values were extracted, the bound's kind (rule 7) with its derivation, and any condition mismatch.

### V1 Passive finger coupling (mechanics only, no controller). Primary criterion

- **Source:** Lang CE, Schieber MH (2004). *Human finger independence: limitations due to passive mechanical coupling versus active neuromuscular control.* J Neurophysiol 92:2802–2810. DOI 10.1152/jn.00480.2004.
- **Population:** 10 healthy right-handed adults (6 female, 4 male), aged 19–45 *(Methods)*.
- **Measurement:**
  - instrumented glove (CyberGlove), MCP/PIP/DIP angles, calibrated per subject against a goniometer;
  - motor-driven paddle with an angle encoder;
  - known bias: the glove's own coupling lowers II by about 0.009 ± 0.003 *(Results, stuffed-glove control: II 0.991 ± 0.003, range 0.982–1.0)*.
- **Protocol:**
  - Seated, shoulder ≈ 30° flexion and 20° abduction, elbow ≈ 60°.
  - Forearm neutral pronation/supination, wrist neutral, both in a vacuum cast.
  - Metal rods between the fingers at mid proximal phalanx keep the fingers from resting on each other, while allowing flexion and extension.
  - The instructed finger is strapped to a paddle from just distal to the MCP to the fingertip, with PIP and DIP fixed in full extension.
  - The paddle rotates the MCP at a constant 20°/s (average 19°/s including direction reversals) while the subject relaxes.
  - **Large arc:** starting at 0° MCP (measured −5° to 6°), range set per subject, initially 80°.
  - **Small arc:** half the range, starting at 20° (measured 17–25°).
- **Measure:** II = 1 − Ē(non-instructed) / Ē(instructed), with Ē the mean angular excursion over all MCP, PIP and DIP joints *(Methods)*. The excursion is the peak-to-peak range of each joint over the trial.
- **Extraction:**
  - Index passive II read from Fig. 5A (large arc) and Fig. 5B (small arc) of the paper, at the plotted mean and SE bar, by visual reading of the scanned figure.
  - Reading uncertainty ±0.01 (the axis ticks are 0.1 apart; the plotted symbols are located to about a tenth of that spacing).
  - Values: **large arc 0.87, SE 0.02; small arc 0.89, SE 0.02**.
  - *(text)* Index, middle and ring passive II all lie within 0.84–0.90; little finger 0.95 large arc, 0.96 small arc.
- **Bound (data-derived):**
  - The comparison target is the population mean (rule 8).
  - Lower bound = mean − (3 × SE + reading uncertainty).
  - Upper bound = mean + (3 × SE + reading uncertainty + glove bias). The glove bias is added to the upper side only, because the glove made measured II lower than true II.
  - Large arc: 0.87 − (0.06 + 0.01) = **0.80**; 0.87 + (0.06 + 0.01 + 0.009) = 0.949 → **0.95**.
  - Small arc: 0.89 − 0.07 = **0.82**; 0.89 + 0.079 = 0.969 → **0.97**.
  - Bounds are rounded outward to 0.01.
  - Ordering check *(text)*: II(thumb) > II(little) > II(index, middle, ring). Required in the model for the four fingers simulated with the same protocol.
- **Model protocol (an external fixture, rule 6 exception):**
  - Same arm posture.
  - Index MCP driven kinematically at 20°/s through both arcs by a fixture joint drive; index PIP and DIP locked straight by fixture constraints.
  - All muscles at minimum activation (relaxed), no posture controller.
  - Non-instructed fingers free; finger–finger contact disabled (the rods).
  - Recorded: fixture reaction torques at the index MCP, PIP and DIP, the full support record for the free fingers, and Ē per joint.
- **Mismatch:** none intended, except the absent PIP/DIP of the subject's hand surface on the paddle (the model locks the joints instead) and the glove (corrected for in the bound).
- **Independence:** the juncturae stiffness was set qualitatively against Kilbreath & Gandevia 1994 (§6). The Lang & Schieber values have not been used for any tuning.

### V2 Active finger individuation (tests the control hypothesis)

- **Source:** Häger-Ross C, Schieber MH (2000). *Quantifying the independence of human finger movements: comparisons of digits, hands, and movement frequencies.* J Neurosci 20(22):8542–8550. DOI 10.1523/JNEUROSCI.20-22-08542.2000.
- **Population:** 10 right-handed adults (4 men, 6 women), mean age 32.6 (range 24–45), hand length ≥ 18 cm, no particular finger skill (no pianists) *(Methods)*.
- **Measurement:**
  - Fingertip motion from video at 60 frames/s, reflective markers. Each fingertip's path is projected onto its best-fit line and normalised from 1 (maximum flexion) to 0 (maximum extension) within each recording.
  - Glove joint angles in parallel.
- **Protocol:**
  - Shoulder ≈ 30° abducted, elbow ≈ 120°, forearm in intermediate pronation/supination, wrist extended 10–20°, all in a vacuum cast.
  - Each fingertip sits in a slot cut in cardboard, scaled to the subject's hand.
  - Cyclic flexion–extension of the instructed finger between the inner and outer ends of its slot for 3.5 s.
  - Self-paced (≈ 2 Hz) and at a 3 Hz metronome; four epochs per finger.
- **Measure:**
  - S_ij is the slope of the best-fit line of digit i's normalised position against the instructed digit j's.
  - II_j = 1 − (Σ_i |S_ij| − 1)/(n − 1).
  - SI_i = 1 − (Σ_j |S_ij| − 1)/(m − 1), with n = m = 5.
- **Extraction:** Table 1 (II) and Table 2 (SI), right hand, self-paced, mean ± SD and range *(text)*.

  | Finger | II mean ± SD | II range | SI mean ± SD |
  |---|---|---|---|
  | Thumb | 0.983 ± 0.013 | 0.947–0.999 | 0.994 ± 0.005 |
  | Index | 0.982 ± 0.012 | 0.951–0.995 | 0.967 ± 0.021 |
  | Middle | 0.937 ± 0.034 | 0.860–0.992 | 0.941 ± 0.031 |
  | Ring | 0.907 ± 0.046 | 0.809–0.985 | 0.908 ± 0.054 |
  | Little | 0.943 ± 0.042 | 0.825–0.994 | 0.943 ± 0.036 |

- **Bound (data-derived), index finger:**
  - SE = 0.012/√10 = 0.0038.
  - Mean ± 3 SE = 0.982 ± 0.011 → **0.971–0.993**.
  - Cross-finger rank order required: index ≥ middle and index ≥ ring (both differences exceed 3 combined SE).
- **Model task (matched):**
  - The same arm posture (not the piano posture), fingertips in modelled slots.
  - Cyclic index flexion–extension at 2.0 Hz for 3.5 s.
  - The amplitude is not reported in the paper (slots scaled per subject). The model uses a full comfortable range of 60° MCP + 60° PIP (the functional means of V3), with a sensitivity run at ±30 % amplitude.
  - The same normalisation and slope statistic as the paper.
- **Status:** this compares the **controller's** behaviour, not anatomy alone (rule 5). A pass shows that the controller reproduces the observed individuation, not that it reproduces the nervous system.
- **Mismatch:** for the piano posture (T3), this criterion is **exploratory** only, because posture and support differ (fingers on keys, not in slots).

### V3 Range of motion

- **Source:** Hume MC, Gellman H, McKellop H, Brumfield RH (1990). *Functional range of motion of the joints of the hand.* J Hand Surg 15A:240–243. DOI 10.1016/0363-5023(90)90102-W.
- **Population:** 35 right-handed men aged 26–28, no hand injury *(Methods)*.
- **Measurement:** standard goniometry (active ROM) and electrogoniometer (functional positions in 11 activities of daily living).
- **Extraction:** Table II *(scanned page, read directly)*:
  - Normal active ROM: MCP 0–100°, PIP 0–105°, DIP 0–85°; thumb MCP 0–56° (85 % of subjects), thumb IP −5 to 73°.
  - Functional ROM (mean ± SD): MCP 61 ± 12°, PIP 60 ± 12°, DIP 39 ± 14°; thumb MCP 21 ± 5°, thumb IP 18 ± 5°.
- **Bound V3a (engineering allowance, rule 7):**
  - Each model joint's limit range must include 0° (the neutral, straight joint, which Hume's normal ROM starts from) up to the **functional mean + 2 SD**.
  - Values: MCP 0–85°, PIP 0–84°, DIP 0–67°, thumb MCP 0–31°, thumb IP 0–28°.
  - These intervals are a chosen usability requirement, so that the model can adopt postures well beyond the average functional flexion. They are **not** a statistical coverage claim. Hume's functional values are averages over activities and subjects, not a distribution of positions, so no percentage of positions follows from them.
  - Exception to rule 8: a joint range must accommodate postures beyond the average, so it is not compared with the population mean.
  - The model ranges (MCP up to 90° flexion, etc.) can be checked directly.
- **V3b active reachable ROM (exploratory):** the range the muscles can actually reach is compared with the normal active ROM above and reported. There is no acceptance bound, because Hume reports no SD for active ROM. Known: the model's MCP flexion limit is 90° (MyoArm) against 100° normal.

### V4 Fingertip–key force profile (exploratory comparison)

- **Source:** Kinoshita H, Furuya S, Aoki T, Altenmüller E (2007). *Loudness control in pianists as exemplified in keystroke force measurements on different touches.* JASA 121(5):2959–2969. DOI 10.1121/1.2717493.
- **Population:** 10 classical pianists (8 female, 2 male), aged 21.6 ± 1.7, ≥ 15 years of training *(Methods)*.
- **Measurement:**
  - A force transducer built into the C4 key of an **upright** piano, 0–100 N range, 0.02 N resolution.
  - Key displacement and sound recorded.
  - The middle finger plays, with struck and pressed touch, ≈ 0.3 Hz, short (16th-note) tones.
- **Extraction *(text)*:**
  - Struck touch: the initial force peak occurs 3–5 ms after contact.
  - The sound starts after the maximum finger force, at all levels.
  - Force before maximum key depression: > 80 % of total impulse below mf, ≈ 60 % at ff.
  - Staccato peak forces of ≈ 8, 15 and 50 N at p, mf and ff, cited from earlier work.
  - Loudness is given as SPL categories, **not hammer velocity**, so the model cannot be matched to these levels by hammer velocity.
- **Status:** **exploratory comparison only** (rule 7). Quantitative acceptance remains UNVALIDATED pending grand-piano data with hammer velocity (§7). The model's T4 force profile is reported next to these values with the mismatch stated. The ordering "maximum force precedes hammer–string contact" is checked qualitatively.

### V5 Grand-piano action timing (piano side of T4)

- **Source:** Goebl W, Bresin R, Galembo A (2005). *Touch and temporal behavior of grand piano actions.* JASA 118(2):1154–1165. DOI 10.1121/1.1944648. Never used in building the piano model.
- **Status:** declared; **quantified before the T4 evaluation.** Population (instruments and players), measurement, figures and the bound derivation are to be filled in here from the paper. Until then V5 is UNVALIDATED.

### V6 Neighbouring-finger motion during the index lift at the piano (gap)

No published data were found for an index lift with the other fingers resting on piano keys or hovering in the playing posture. T3's neighbouring-finger motion is reported as a model **outcome**, with V1 (passive mechanics) and V2 (active, different posture) as the nearest evidence. It stays **UNVALIDATED** until measured (§7).

## 5. Later-stage criteria (declared, quantified when their stage starts)

| ID | Stage | Behaviour | Source | Status |
|---|---|---|---|---|
| B1 | B | Forearm-rotation torque of the pronators and supinators across the pronation range | Haugstvedt, Berger & Berglund 2001, Acta Orthop Scand 72:629–634 | values read from the figures (±0.5 mm). Biceps: the wrap side was chosen against them (partly calibration). Pronator teres: no parameter value taken from them (restored MoBL path); magnitude 2.3–3.4 mm too large at 50–70°, kept as an expected failure |
| B2 | B | Finger-flexor tendon excursion and moment arms (index) | *Modelling tendon excursions and moment arms of the finger flexors: anatomic fidelity versus function*, J Biomech 44 (2011) 1967–1973 | independent of the An 1983 data used for routing (§6) |
| B3 | B | Extensor-mechanism force transmission and stiffness | Garcia-Elias et al. 1991 (II, in folder); Valero-Cuevas et al. 2007 | B3 is the energy-consistency audit's reference |
| B4 | B | Deep-flexor interconnections (FDP force transfer) | Leijnse 1995 thesis / Leijnse 1997 | shared-belly fraction 0.4 was an estimate citing Leijnse: calibration-adjacent, to be checked quantitatively |
| D1 | D | Force enslaving in isometric pressing | Zatsiorsky, Li & Latash 2000, Exp Brain Res 131:187–195 | needs the controller; quantify at Stage D |
| RN1 | E | Arm joint torques in keystrokes; pressed vs struck touch | Furuya & Kinoshita 2008, Neuroscience 156:390–402; Furuya et al. 2010, BMC Neurosci 11:82 | Stage E |
| RN2 | E | Effect of loudness and tempo on repeated keystrokes (joint velocities, muscle activity, co-activation) | Furuya et al. 2012, Hum Mov Sci 31:26–39 | Stage E: the repeated-note comparison's main reference |
| P1 | tone | Perceptual distinguishability of touch at matched hammer velocity | Goebl, Bresin & Fujinaga 2014, JASA 136:2839–2850; Goebl et al. 2004 (ISMA) | tone study (VISION §6) |

## 6. Calibration data (used to build or tune: never counted as validation)

| Data | Used for |
|---|---|
| de Leva 1996 | segment masses and inertias |
| Holzbaur, Murray & Delp 2005 (MoBL) / MyoArm | skeleton geometry, muscle paths; peak forces of all 50 MoBL muscles (Table 1); pronator-teres fibre length and pennation (Table 1, from Murray et al. 2000); the original MoBL pronator-teres path (moving and conditional points, MOBL_ARMS_41.osim) |
| Delp et al. 1996 (via Holzbaur 2005) | peak isometric wrist moments: Holzbaur scaled forces to them, so the model's agreement is calibration consistency |
| Lieber et al. 1990 (Table I, read directly); Lieber's author compilation (Table 1.3, visually checked) | fibre lengths and pennation of 24 of the 25 elastic-tendon muscles (5 wrist, 19 finger/thumb; PT from Holzbaur Table 1), converted with the 2.7/2.2 µm sarcomere convention |
| Jacobson et al. 1992 | PCSA → peak forces of the 13 hand intrinsics (Holzbaur's method) |
| Relaxed-subject observation (limp arm) | passive-force scale of the native muscles (re-calibrated in Stage B to 0.15) |
| An et al. 1983 | finger moment arms; FDP/lumbrical routing corrections were tuned to these (`fingerRoutingCorrections`), so they are calibration |
| Murray, Delp & Buchanan 1995 | elbow moment arms: compared during Phase 3 but not tuned to; treated as seen data, so not independent |
| Serina, Mote & Rempel 1997 | fingertip-pad stiffness and damping (Phase 4 calibration) |
| Kilbreath & Gandevia 1994 | qualitative juncturae enslaving (juncturae stiffness estimate) |
| Askenfelt & Jansson; Phase 1 piano sources | piano-action regulation and timing (the Phase 1 calibration targets) |
| Hume et al. 1990 | cited for the MCP abduction range (calibration for abduction only; V3 uses flexion ranges) |
| Thelen 2003, Millard et al. 2013, Zajac 1989 | Hill muscle model forms and constants |

## 7. Gaps and measurement routes (UNVALIDATED until data exist)

| Behaviour | Why unvalidated | Route |
|---|---|---|
| Index lift with the other fingers *resting on keys* (T3 on keys) | Published individuation data use free fingers in slots (V2) or a passive device (V1) | Video of pianists (side view, 120–240 fps, scale in frame), first as low-precision indicative data. Motion capture through Werner Goebl's group (mdw). |
| Forearm muscle activity during index lift at the piano | No EMG found for this task | EMG through the Goebl or Furuya groups; until then, muscle activity is reported as a model estimate only. |
| Grand-piano key-force profiles by touch and loudness | V4 uses an upright piano | Instrumented grand key (mdw); Goebl 2005 for timing (V5). |
| Player's sensations | Reports, not measurements | Observation journal (VISION §7): structured reports alongside recordings. Never equated with model estimates. |

Papers still to obtain (they affect Stage B and the tone study, not Stage A): An et al. 1983 (moment arms, calibration reference); Garcia-Elias et al. 1991 part I; von Schroeder & Botte 1993; Knutson et al. 2000; Askenfelt & Jansson 1990–1993.

## 8. Change log

- 26 October 2026: initial declaration (Stage A1).
- 27 October 2026: corrections from ChatGPT's Stage A review (before any tuning):
  - V1 bound recomputed and its derivation written out (the earlier 0.80–0.94 did not follow from the stated arithmetic); V1 declared an external-fixture experiment.
  - V2 bound changed from the subject range to mean ± 3 SE (rule 8), with the matched task defined.
  - V3 split into a data-derived bound (functional mean + 2 SD) and an exploratory active-ROM comparison.
  - V4 made exploratory: an upright piano and no hammer velocity, so the factor 1.5 and the 2–8 ms window are withdrawn.
  - T1–T4 targets and pass/fail rules specified as engineering allowances.
  - Populations, measurement methods and extraction details added for each criterion; V6 gap added; later-stage IDs renamed RN1/RN2 to avoid clashing with E1–E7.
- 27 October 2026, review round 2:
  - V3a relabelled as an engineering allowance, with no coverage claim.
  - T4 given press and release timing, a numerical rest criterion and a deadline after every release, including the last.
  - E1 now requires the motor enable flag to be off as well as zero motor torque.
- 4 November 2026 (Stage C, before claiming the gate): the T1–T4 posture redefined as `stageCPosture` (above) because the original one penetrated the black keys; evaluation details of E2–E7 and the T2 conditions stated; T2's resting force is a prescribed input (target 0.40 N per finger, held by fingertip-force feedback with a stated sensing assumption, docs/STAGE_C.md). No criterion value changed.
