/**
 * Reference muscle moment arms (mm, + = flexion) used by the moment-arm report (tools/moment-arms.ts)
 * and the Phase 3 tests.
 *
 * Fingers — An, Ueba, Chao, Cooney & Linscheid 1983, "Tendon excursion and moment arm of index finger
 * muscles", J. Biomech. 16: 419–425 (cadaver index fingers, tendon excursion method). Values are
 * mid-range (≈ 30–60° flexion) magnitudes, rounded; the extensor-hood entries (central slip, terminal
 * tendon, lumbrical/interosseous lateral bands) are the hood slips each muscle acts through. Other
 * fingers are scaled by digit size (middle ×1.05, ring ×0.95, little ×0.85; Buchholz et al. 1992).
 *
 * Elbow — Murray, Delp & Buchanan 1995, "Variation of muscle moment arms with elbow and forearm
 * position", J. Biomech. 28: 513–525: peak elbow-flexion moment arms (forearm neutral), rounded.
 * Ranges are wide on purpose: they bracket the specimen spread reported in the paper.
 */
export interface MomentArmRef { muscle: string; joint: string; lo: number; hi: number; src: string }

const AN = 'An et al. 1983 (index finger, mid-range), scaled by digit size';
const MURRAY = 'Murray et al. 1995, peak elbow flexion moment arm';

const indexRefs: [string, string, number][] = [
  // muscle prefix, joint kind, nominal mm (index finger)
  ['FDS', 'mcp', 11], ['FDP', 'mcp', 10], ['EDC', 'mcp', -8.5], ['LU_RB', 'mcp', 9], ['RI', 'mcp', 7], ['UI_UB', 'mcp', 6],
  ['FDS', 'pm', 7.5], ['FDP', 'pm', 6.5], ['EDC', 'pm', -3.5], ['LU_RB', 'pm', -2.5], ['UI_UB', 'pm', -2.5],
  ['FDP', 'md', 4.5], ['EDC', 'md', -2.2],
];
const digitScale: Record<number, number> = { 2: 1, 3: 1.05, 4: 0.95, 5: 0.85 };

/** Joint names of the model per digit/kind (MyoHand naming is inconsistent for a few joints). */
export function fingerJoint(digit: number, kind: 'mcp' | 'pm' | 'md'): string {
  if (kind === 'mcp') return `mcp${digit}_flexion_r`;
  if (kind === 'pm') return digit === 4 ? 'pm4_flexion' : `pm${digit}_flexion_r`;
  return digit === 3 ? 'md3_flexion' : `md${digit}_flexion_r`;
}

export function fingerRefs(): MomentArmRef[] {
  const out: MomentArmRef[] = [];
  for (const digit of [2, 3, 4, 5]) for (const [mus, kind, v] of indexRefs) {
    const name = mus === 'EDC' && digit === 5 ? 'EDM' : `${mus}${digit}`; // the little finger's main extensor slip is EDM
    const nom = v * digitScale[digit];
    const tol = Math.max(1.2, Math.abs(nom) * 0.35);
    out.push({ muscle: name, joint: fingerJoint(digit, kind as 'mcp' | 'pm' | 'md'), lo: nom - tol, hi: nom + tol, src: AN });
  }
  return out;
}

/**
 * Wrist — independent of any calibration in this model. Measured moment arms with the forearm
 * mid-prone and the wrist neutral, by tendon excursion (TE) and by MRI centrelines, in the same
 * specimens (PMC5793998, "Wrist tendon moment arms: quantification by imaging and experimental
 * techniques"). Band = union of TE mean ± 2 SD and MRI mean ± 2 SD. + = flexion / RADIAL deviation in
 * this model (the paper's RUD axis is + ulnar, so its signs are flipped here).
 */
const WRIST = 'PMC5793998 (TE and MRI, mean ± 2 SD), forearm mid-prone';
const band = (te: [number, number], mri: [number, number], flip = 1): [number, number] => {
  const lo = Math.min(te[0] - 2 * te[1], mri[0] - 2 * mri[1]), hi = Math.max(te[0] + 2 * te[1], mri[0] + 2 * mri[1]);
  return flip > 0 ? [lo, hi] : [-hi, -lo];
};
export const WRIST_REFS: MomentArmRef[] = ([
  ['FCR', 'flexion_r', band([12.2, 2.1], [16.2, 1.5])], ['FCU', 'flexion_r', band([11.3, 2.1], [14.8, 4.3])],
  ['ECRL', 'flexion_r', band([-6.6, 3.0], [-4.8, 1.3])], ['ECRB', 'flexion_r', band([-10.8, 2.8], [-9.2, 1.6])],
  ['ECU', 'flexion_r', band([-4.0, 0.9], [-10.2, 3.2])], ['APL', 'flexion_r', band([6.8, 1.9], [10.7, 4.0])],
  ['FCR', 'deviation_r', band([-10.2, 2.5], [-8.6, 4.0], -1)], ['FCU', 'deviation_r', band([11.7, 4.2], [19.8, 6.6], -1)],
  ['ECRL', 'deviation_r', band([-17.2, 3.6], [-16.7, 2.4], -1)], ['ECRB', 'deviation_r', band([-10.0, 2.2], [-11.1, 2.6], -1)],
  ['ECU', 'deviation_r', band([23.7, 3.3], [23.0, 3.1], -1)], ['APL', 'deviation_r', band([-23.6, 2.5], [-19.7, 3.9], -1)],
] as [string, string, [number, number]][]).map(([muscle, joint, [lo, hi]]) => ({ muscle, joint, lo, hi, src: WRIST }));

export const ELBOW_REFS: MomentArmRef[] = [
  { muscle: 'BRD', joint: 'elbow_flexion_r', lo: 50, hi: 85, src: MURRAY },
  { muscle: 'BIClong', joint: 'elbow_flexion_r', lo: 30, hi: 52, src: MURRAY },
  { muscle: 'BRA', joint: 'elbow_flexion_r', lo: 15, hi: 30, src: MURRAY },
  { muscle: 'ECRL', joint: 'elbow_flexion_r', lo: 15, hi: 45, src: MURRAY },
  { muscle: 'PT', joint: 'elbow_flexion_r', lo: 10, hi: 25, src: MURRAY },
  { muscle: 'TRIlong', joint: 'elbow_flexion_r', lo: -30, hi: -15, src: MURRAY },
];
