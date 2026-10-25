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

export const ELBOW_REFS: MomentArmRef[] = [
  { muscle: 'BRD', joint: 'elbow_flexion_r', lo: 50, hi: 85, src: MURRAY },
  { muscle: 'BIClong', joint: 'elbow_flexion_r', lo: 30, hi: 52, src: MURRAY },
  { muscle: 'BRA', joint: 'elbow_flexion_r', lo: 15, hi: 30, src: MURRAY },
  { muscle: 'ECRL', joint: 'elbow_flexion_r', lo: 15, hi: 45, src: MURRAY },
  { muscle: 'PT', joint: 'elbow_flexion_r', lo: 10, hi: 25, src: MURRAY },
  { muscle: 'TRIlong', joint: 'elbow_flexion_r', lo: -30, hi: -15, src: MURRAY },
];
