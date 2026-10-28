# Stage B — mechanics audit, first increment

Stage B remains **in progress**. This change measures inconsistencies; it does not
repair the force geometry, validate human coordination, or enable muscle-only play.

## Reproduce

From the repository root, after `npm ci`:

```sh
npm run typecheck
node --import tsx tests/run-one.ts stageB
npm run audit:mechanics
```

The last command writes `docs/stageB-mechanics.json`. Source/model SHA-256 hashes,
units, finite-difference steps, and coordinate assumptions are included. Regenerate
the reference models with `npm run build:model` after changing configuration or
geometry; this command deliberately audits the committed reference without rebuilding.
On hosts that prohibit tsx's IPC socket, use
`node --import tsx tools/audit-mechanics.ts` instead of the npm audit command.

The audit compiles a separate, mesh-free model and never advances time. Joint,
site, wrapping-surface and tendon definitions remain those of the reference XML.
Mesh geoms/assets are omitted so visual assets are unnecessary. No contact,
inertia, support, dynamics or performance result is claimed from this scratch model.
The app, reference files, controls and muscle parameters are unchanged.

## Method

For each sampled scalar joint coordinate q, tensile force applies torque
`tau = -F * row`. A consistent transmission must have `row = dL/dq`.
Central differences of the implemented effective length are compared against the
implemented force row using 1e-5 and 5e-6 rad steps. The difference between those
derivatives is reported as a convergence diagnostic, not a biological tolerance.
Mixed partials of the force row are also compared: a nonzero curl means the row
cannot be the gradient of any smooth scalar length in that neighbourhood.
A closed rectangular MCP/PIP loop measures net work per newton of fixed tension.

The 57 samples cover the long extensors and intrinsic lateral-band paths at MCP
15, 45 and 75 degrees, with PIP 0.8 and DIP 0.4 rad. FDP2 provides an unmodified
transmission control. Other joints use `PIANO_SEED`. Coordinates are varied
independently: equality constraints are not imposed during differentiation. These
are virtual-work checks, not feasible motion trajectories or work predictions for
an actual player. All the reported quantities are model outputs.

## Findings on the current reference

At MCP 45 degrees for the index finger:

| Transmission | Force-row minus length-gradient at MCP/PIP/DIP (mm/rad) |
|---|---|
| EDC2 | -0.24799 / -0.10813 / -0.06137 |
| EIP | -0.30659 / -0.11784 / -0.00877 |
| FDP2 | absolute error below 0.00000002 on all three axes |
| LU_RB2, RI2, UI_UB2 | approximately 0 / 0 / +1.10000 |

EDC2 has MCP/PIP curl 0.00080783 m/rad² and a 0.05-rad rectangular-loop
work of -1.9308e-6 J/N. The finite-difference convergence difference over all
samples is below 2.8e-11 m/rad, far below the observed discrepancies.

The hood scales the IP force row by an MCP-dependent factor, while its approximate
length correction omits corresponding derivatives, including derivatives of the
changing native moment arms. Merely changing the IP length scaling cannot fix a
force row with nonzero curl.

Intrinsic lateral-band torque is appended to the native actuator force, but the
native tendon length/transmission does not include the extra DIP excursion.
`updateEffLength()` is not what drives those native Hill actuators. A correction
must change the actual native transmission or replace the actuator formulation;
editing the reporting length alone would conceal the defect.

The nine-position forearm sweep holds the seed elbow at 1.6 rad. At 72 degrees
pronation, torque moment arms (positive = pronation) are BIClong -0.3673 mm,
BICshort +0.4096 mm, PT -2.0596 mm. Thus one biceps slip and pronator teres
have reversed direction at that pose. This independently reproduces the code's
documented routing concern; it does not establish corrected attachment locations.

## Parameter provenance and unresolved work

The report inventories all 24 compliant-muscle fibre lengths, pennations, maximum
forces and derived slack lengths, alongside configuration values and source notes.
The original papers are absent from this repository. No recalled value has been
silently upgraded to a table-verified measurement. Checking those PDFs remains B2.

The following work is still required before Stage B can pass:

1. B1: compare forearm routing against the original experimental curves, including
   coordinate conventions and elbow positions, then correct the affected paths.
2. B2: check the inventory against the original tables, distinguishing fibre length,
   fascicle length, pennation, digit indexing, subject size and derived slack length.
3. B3: define a scalar length for the simplified hood, derive **all** force rows
   from it, and incorporate intrinsic lateral-band excursion into actual actuator
   dynamics. Recheck the reference pose, slack lengths, moments and existing tasks.
4. B3: audit juncturae separately. Its excursion uses position-dependent rows;
   independently clipped forces on its two tendons are not automatically the
   gradient of the declared spring energy. This increment does not measure it.
5. B4: vary coupling and tissue parameters in matched tasks; quantify sensitivity
   before deciding which anatomical detail to add. This increment has no such sweep.

Fixes must pass the unchanged piano checks and applicable arm/support tests.
Then rerun these diagnostics, including uncommanded-joint cross terms, before
calibration and independent validation under `docs/VALIDATION.md`.

## Verification of this increment

The Stage B suite tests known conservative and nonconservative analytical examples,
the sign/magnitude of loop work, a missing lateral-band excursion, invalid steps,
input immutability, and the reference model's unmodified flexor as a negative
control. Its passing result means the audit detects defects, not that the model
passes a mechanical or biological validation gate.
