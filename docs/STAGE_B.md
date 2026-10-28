# Stage B — conservative long-extensor transmission

Stage B remains **in progress**. The first audit measured the old inconsistencies
at commit `86d711d295b0c19d0b87a6e7ea1cce98a85047ae`. This increment corrects the
six long-extensor paths (EDC2–5, EIP, EDM). It does not establish human validity.

## Reproduce

From the repository root after `npm ci`:

```sh
npm run build:model
npm run typecheck
node --import tsx tests/run-one.ts stageB
npm run audit:mechanics
npm test
```

On hosts that prohibit tsx's IPC socket, use `node --import tsx` for each tool/test
entry point. The complete suite can be run by invoking `tests/run-one.ts` with
phase1, phase2, phase3, phase4, stageA and stageB in separate processes.

The audit exports 57 muscle/posture samples, nine forearm positions and an inventory
of the 24 compliant-muscle parameters. The JSON includes source/model SHA-256
hashes, units, step sizes and coordinate assumptions. The audit itself uses a
mesh-free kinematic model, never steps, and makes no contact/support claim. The
arm/playing/support regression suites separately use the complete reference model.

## The corrected transmission

Define an effective native-tendon configuration T(q):

- MCP and all proximal coordinates retain their actual values.
- PIP maps to `pipRef + cp(MCP) * (PIP - pipRef)`.
- DIP maps to `dipRef + cd(MCP) * (DIP - dipRef)`.
- cp and cd retain the configured MCP-dependent factors.

The effective muscle length is now **L(q) = L_native(T(q))**. The force row is
**dL/dq**, obtained by the chain rule from MuJoCo's native tendon Jacobian at T(q).
This includes the MCP cross terms `rPIP * cp' * (PIP - pipRef)` and
`rDIP * cd' * (DIP - dipRef)`. Applied torque is `-F * dL/dq`. The Hill fibre,
posture optimiser, applied forces and moment-arm plotting tool use this same path.

The IP-reference posture preserves the native length. No coefficients, native
attachment locations or tendon slack lengths have been retuned. The generated
reference XML and Hill parameter files rebuild byte-identically. Nevertheless,
the geometry change alters off-reference lengths, moment arms and predictions;
future calibration must use the corrected model, not assume old curve agreement.

The coordinate map is an explicit simplified transmission, **not** a measured
force-sharing network or a complete anatomical hood. The clamped sinusoidal law
is piecewise smooth; at MCP 0 and pi/2 its derivative uses the clamped-side value.
The numerical checks are away from those corners.

## Numerical evidence

Central differences of the implemented length use 1e-5 and 5e-6 rad steps.
Mixed partials of the force row check integrability. All other coordinates are
fixed; equality constraints are not imposed during these virtual-work checks.
The samples use MCP 15/45/75 degrees, PIP 0.8 and DIP 0.4 rad, otherwise PIANO_SEED.

| Check | Before | After |
|---|---|---|
| EDC2 length-gradient error at MCP 45 degrees | MCP/PIP/DIP: -0.24799/-0.10813/-0.06137 mm/rad | All extensor samples: below 2.0e-11 m/rad |
| EDC2 MCP/PIP curl at that posture | 8.0783e-4 m/rad² | All extensor samples: below 5.7e-12 m/rad² |
| EDC2 0.05-rad MCP/PIP loop work per newton tension | -1.9308e-6 J/N | About 6.0e-16 J/N |

These are numerical consistency checks, not physiological acceptance thresholds.
FDP2 remains an unmodified negative control (error below 1.3e-11 m/rad).
A passing audit test means the diagnostic behaves correctly. Only the new
long-extensor checks require consistency; they do not hide the remaining defects.

## Runtime and resource handling

One cached scratch MjData is owned by the muscle system and released before its
model. It computes only kinematics, centre-of-mass transforms, tendon geometry
and actuator transmission. It never performs collisions or constraint solving.
The cache invalidates on any qpos or hood-configuration change.

A regular MjData allocation reserves the reference model's 256 MB solver arena;
retaining that much extra memory caused test suites to exceed WASM's 2 GB limit.
The scratch reserves 1 MB instead. Its constructor temporarily changes the model's
allocation-size field synchronously and restores it in a finally block before
returning; the live data and subsequent allocations keep their original size.
The audit checks that the model field is restored. This scratch is never stepped.
No timestep, collision setting, solver setting or live-state array is changed.

## Still open

1. **Intrinsic lateral bands:** LU_RB2/RI2/UI_UB2 still have approximately
   +1.1 mm/rad additional DIP force row without matching native excursion.
   Their native Hill actuators must receive a consistent actual transmission;
   changing the reporting length alone cannot fix them.
2. **Juncturae:** excursion still uses position-dependent rows and independently
   clipped tendon forces. Its spring-energy gradient needs a separate correction.
   Extensor consistency does not imply that the whole coupled system conserves energy.
3. **Forearm leverage:** at 72 degrees pronation, seed elbow 1.6 rad, the measured
   torque arms (positive = pronation) remain BIClong -0.3673 mm,
   BICshort +0.4096 mm and PT -2.0596 mm. Compare original curves and coordinate
   conventions before changing attachments.
4. **Dimensions:** the report inventories fibre lengths, pennations, maximum forces,
   derived slack lengths and source notes. Original PDFs are absent from the repo;
   no recalled value has been relabelled as table-verified.
5. **Sensitivity:** coupling/tissue parameter sweeps and independent agreement under
   docs/VALIDATION.md remain necessary before Stage B can pass.

The next mechanics work is the intrinsic transmission and juncturae energy model,
followed by calibration and independent validation. Muscle-only posture support
remains Stage C.
