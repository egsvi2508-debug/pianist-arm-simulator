# Validation protocol

Status: Stage A1 draft, 26 October 2026, declared **before any behavioural tuning** for the first milestone (docs/VISION.md §2, §4). Criteria may only be tightened, or corrected for a documented reading error, without a recorded justification. Changing a tolerance after seeing a model result requires a dated note in §8 explaining why.

The sources are the PDFs collected for the project. Values marked *(fig.)* were read from a published figure and carry the stated reading uncertainty. Values marked *(text)* are quoted from the paper's text or tables.

## 1. Rules

1. **Calibration and validation are kept apart.** Data used to build or tune the model (§6) can only show that the tuning worked. It never counts as independent validation.
2. **Conditions must match, or the mismatch is stated.** Each criterion records the experimental conditions: posture, support, speed, instruction, instrument. If the model condition differs, the criterion says so, and the result is reported as indicative.
3. **Tolerances come from the data.** They are based on the published spread (SD or SE, range across subjects) plus the measurement's own known bias, not chosen to fit the model.
4. **Missing data is labelled, not invented.** A behaviour without suitable published data is marked **UNVALIDATED**, with a measurement route (§7).
5. **Measurement, prediction and report stay distinct.** Simulated muscle activity is a model estimate. EMG is a measurement that constrains it. A player's sensation is a report. None of them stands in for another.
6. **Each criterion is run on the reference configuration:** the full model, 1 ms timestep, joint motors disabled in the evaluated arm joints (VISION §2, §5). Fixed trunk and coupled shoulder girdle are disclosed boundary conditions.

## 2. First-milestone tasks and boundary conditions

| Task | Description | Boundary conditions |
|---|---|---|
| T1 Hover hold | Playing posture, fingertips 5–15 mm above C–G, held for 2 s | Arm joint motors off for the whole evaluated interval. Trunk fixed. Shoulder girdle coupled to humeral elevation (MoBL rhythm). No key contact. |
| T2 Supported hold | Same posture with fingertips resting on the keys, contact forces recorded | As T1. Key contact allowed and recorded, keys may not reach let-off. |
| T3 Index lift | From T1 or T2, lift the index finger and return it | As T1/T2. Neighbouring fingers and wrist uncommanded. Their motion is an outcome. |
| T4 Index key press | From T2, press and release the index finger's key | As T2. Key travel, force–time profile, hammer velocity and release recorded. |

Task targets and activation schedules may be prescribed as experimental inputs and must be labelled as such. Task execution may not teleport or overwrite joint positions or velocities.

## 3. Engineering criteria (Stage C gate)

These are stability and tracking criteria, not human-agreement criteria. They are declared now and are not derived from experiments.

| ID | Quantity | Criterion |
|---|---|---|
| E1 | Motor assistance during the evaluated interval (support record, `src/physics/support.ts`) | Arm joint motors disabled: motor torque exactly 0 on every evaluated joint. |
| E2 | Fingertip position error in T1/T2, all five tips, RMS over the 2 s | ≤ 3 mm (a white key is 22.5 mm wide; the fingertip pad is ≈ 15 mm wide) |
| E3 | Fingertip drift (linear trend over the 2 s) | ≤ 1 mm/s |
| E4 | Joint-angle error of proximal joints (shoulder, elbow, forearm, wrist) | ≤ 2°; fingers ≤ 5° |
| E5 | Muscle saturation | No muscle at excitation 1.0 for more than 5 % of the interval |
| E6 | Torque-balance residual (constraint-solver convergence, support record) | RMS ≤ 1e-3 N·m on every evaluated joint |
| E7 | Robustness | T1/T2 criteria still met after a 5 N, 50 ms push on the hand in any of 6 directions, within 0.5 s |

## 4. Human-agreement criteria for the first milestone (Stage D gate)

### V1 Passive finger coupling (mechanics only, no controller). Primary criterion

- **Source:** Lang CE, Schieber MH (2004). *Human finger independence: limitations due to passive mechanical coupling versus active neuromuscular control.* J Neurophysiol 92:2802–2810. DOI 10.1152/jn.00480.2004.
- **Protocol (paper):**
  - Seated, shoulder ≈ 30° flexion and 20° abduction, elbow ≈ 60°.
  - Forearm in neutral pronation/supination, wrist neutral, both in a vacuum cast.
  - Metal rods between the fingers at mid proximal phalanx.
  - The instructed finger is strapped to a paddle with PIP and DIP fixed in full extension, and rotated about its MCP axis at 20°/s by a motor while the subject relaxes.
  - **Large arc:** starting at 0° MCP, range set per subject (initially 80°).
  - **Small arc:** half the range, starting at 20°.
- **Measure:** individuation index II = 1 − Ē(non-instructed) / Ē(instructed), where Ē is the mean joint angular excursion over all MCP/PIP/DIP joints of the non-instructed fingers (and of the instructed finger).
- **Data (index finger, passive):**

  | Arc | II | Source |
  |---|---|---|
  | Large | ≈ 0.87 ± 0.02 SE | *(fig. 5A, reading ±0.01)* |
  | Small | ≈ 0.89 ± 0.02 SE | *(fig. 5B)* |

  - Index, middle and ring passive II all lie within 0.84–0.90 *(text)*. Little finger: 0.95 large arc, 0.96 small arc *(text)*.
  - The glove itself biased II downward by about 0.009 *(text, stuffed-glove control)*.
- **Model protocol:**
  - Same posture.
  - Index MCP driven kinematically at 20°/s through the large and small arcs.
  - Index PIP and DIP locked straight. All muscles at minimum activation (relaxed, no posture controller).
  - Non-instructed fingers free.
  - The rods are modelled as preventing finger-on-finger contact only (finger–finger contacts disabled).
- **Criterion:**
  - Index passive II **0.80–0.94** (large arc) and **0.82–0.95** (small arc). That is the figure value ± 3 SE, widened by the glove bias and the reading uncertainty.
  - The ordering must hold: thumb ≈ 1 > little > index, middle, ring.
- **Why primary:** passive coupling depends only on the model's mechanics (juncturae, shared FDP, passive muscle force, tissue), not on any control hypothesis. It tests the "lift one finger, the others are affected" mechanism directly.
- **Risk:** the juncturae stiffness was set qualitatively against Kilbreath & Gandevia 1994 (§6). V1 is quantitative and was not used, so it remains independent.

### V2 Active finger individuation (tests the control hypothesis)

- **Source:** Häger-Ross C, Schieber MH (2000). *Quantifying the independence of human finger movements.* J Neurosci 20(22):8542–8550. DOI 10.1523/JNEUROSCI.20-22-08542.2000.
- **Protocol (paper):**
  - Shoulder ≈ 30° abducted, elbow ≈ 120°, forearm in intermediate pronation/supination, wrist extended 10–20°, forearm and wrist in a vacuum cast.
  - Fingertips in cardboard slots, fingers resting semiflexed.
  - Cyclic flexion–extension of one finger at a time, self-paced (≈ 2 Hz) and at 3 Hz.
  - Fingertip motion measured by video and glove.
- **Measure:** II from the relative-motion slopes of the non-instructed fingertips; stationarity index SI.
- **Data, right hand, self-paced *(text, Tables 1–2)*:**

  | Finger | II mean ± SD | II range | SI mean ± SD |
  |---|---|---|---|
  | Thumb | 0.983 ± 0.013 | 0.947–0.999 | 0.994 ± 0.005 |
  | Index | 0.982 ± 0.012 | 0.951–0.995 | 0.967 ± 0.021 |
  | Middle | 0.937 ± 0.034 | 0.860–0.992 | 0.941 ± 0.031 |
  | Ring | 0.907 ± 0.046 | 0.809–0.985 | 0.908 ± 0.054 |
  | Little | 0.943 ± 0.042 | 0.825–0.994 | 0.943 ± 0.036 |

- **Criterion:** in the model's active index lift, II(index) **0.951–0.995** (the published subject range), and the rank order across fingers preserved.
- **Condition mismatch:**
  - Fingers in slots, not on keys; a different elbow angle.
  - Fingertip-based II here, versus joint-based II in V1.
  - Reported as indicative for the piano posture.
- **Note:** II in active movement depends on the controller's assumptions. A pass shows that the controller reproduces the observed individuation; it does not show that it reproduces the nervous system.

### V3 Range of motion

- **Source:** Hume MC et al. (1990). *Functional range of motion of the joints of the hand.* J Hand Surg 15A:240–243. DOI 10.1016/0363-5023(90)90102-W.
- **Data *(Table II)*:** normal active ROM MCP 0–100°, PIP 0–105°, DIP 0–85°. Functional ROM (mean ± SD): MCP 61 ± 12°, PIP 60 ± 12°, DIP 39 ± 14°. Thumb: MCP 0–56° (85 % of people), IP −5 to 73°.
- **Criterion:** each joint's model range covers the functional ROM fully. The active range reachable by the muscles (not the joint-limit setting) is within 15° of normal ROM.
- **Known discrepancy:** the model's MCP flexion limit is 90° (MyoArm), against 100° normal. This is recorded now: if V3 fails at the MCP, the result is reported, not hidden.

### V4 Fingertip–key force profile (single key press)

- **Source:** Kinoshita H, Furuya S, Aoki T, Altenmüller E (2007). *Loudness control in pianists as exemplified in keystroke force measurements on different touches.* JASA 121(5):2959–2969. DOI 10.1121/1.2717493.
- **Data *(text)*:**
  - Struck touch: the initial force peak occurs 3–5 ms after contact, then multiple peaks follow.
  - The sound starts after the maximum finger force, at all loudness levels.
  - Earlier staccato measurements cited in the paper: peak force ≈ 8, 15 and 50 N at p, mf and ff.
  - Force fraction before the maximum key depression: > 80 % of total impulse below mf, ≈ 60 % at ff.
- **Criteria:**
  - **(a)** Model peak key force at matched hammer velocity within a factor 1.5 of 8/15/50 N for p/mf/ff.
  - **(b)** Maximum force precedes hammer–string contact.
  - **(c)** For a struck press, the first force peak occurs within 2–8 ms of contact.
- **Condition mismatch:** **upright** piano, against our grand action, and the middle finger on C4 rather than the index. Hence the wide factor of 1.5. Indicative until grand-piano data are available (§7).

### V5 Grand-piano action timing (piano side of T4)

- **Source:** Goebl W, Bresin R, Galembo A (2005). *Touch and temporal behavior of grand piano actions.* JASA 118(2):1154–1165. DOI 10.1121/1.1944648. Never used in building the piano model.
- **Criteria:** the relations between key-bottom time, hammer–string contact time and hammer velocity, for pressed and struck touches, within the published spread. **Numerical values to be extracted** from the paper's figures before the T4 evaluation. Until then, V5 is declared but not quantified.

## 5. Later-stage criteria (declared, quantified when their stage starts)

| ID | Stage | Behaviour | Source | Status |
|---|---|---|---|---|
| B1 | B | Forearm-rotation torque of the pronators and supinators across the pronation range | Haugstvedt, Berger & Berglund 2001, Acta Orthop Scand 72:629–634 | values to extract; not used for tuning |
| B2 | B | Finger-flexor tendon excursion and moment arms (index) | *Modelling tendon excursions and moment arms of the finger flexors: anatomic fidelity versus function*, J Biomech 44 (2011) 1967–1973 | independent of the An 1983 data used for routing (§6) |
| B3 | B | Extensor-mechanism force transmission and stiffness | Garcia-Elias et al. 1991 (II, in folder); Valero-Cuevas et al. 2007 | B3 is the energy-consistency audit's reference |
| B4 | B | Deep-flexor interconnections (FDP force transfer) | Leijnse 1995 thesis / Leijnse 1997 | shared-belly fraction 0.4 was an estimate citing Leijnse: calibration-adjacent, to be checked quantitatively |
| D1 | D | Force enslaving in isometric pressing | Zatsiorsky, Li & Latash 2000, Exp Brain Res 131:187–195 | needs the controller; quantify at Stage D |
| E1 | E | Arm joint torques in keystrokes; pressed vs struck touch | Furuya & Kinoshita 2008, Neuroscience 156:390–402; Furuya et al. 2010, BMC Neurosci 11:82 | Stage E |
| E2 | E | Effect of loudness and tempo on repeated keystrokes (joint velocities, muscle activity, co-activation) | Furuya et al. 2012, Hum Mov Sci 31:26–39 | Stage E: the repeated-note comparison's main reference |
| P1 | tone | Perceptual distinguishability of touch at matched hammer velocity | Goebl, Bresin & Fujinaga 2014, JASA 136:2839–2850; Goebl et al. 2004 (ISMA) | tone study (VISION §6) |

## 6. Calibration data (used to build or tune: never counted as validation)

| Data | Used for |
|---|---|
| de Leva 1996 | segment masses and inertias |
| Holzbaur, Murray & Delp 2005 (MoBL) / MyoArm | skeleton geometry, muscle paths, most muscle parameters |
| Lieber et al. 1990, 1992; Jacobson et al. 1992 | optimal fibre lengths and pennation of the forearm and hand muscles (values were *recalled*; verification against the PDFs now in hand is a Stage B task) |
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
