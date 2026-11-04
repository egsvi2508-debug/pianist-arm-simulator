/**
 * Named postures computed by inverse kinematics on the model itself (so they always fit the
 * skeleton and the keyboard). These are posture TARGETS for the pose servos / hold-posture tool.
 */
import { buildKeys, midiFromName } from '../shared/keyboard';
import type { Arm, IKTarget } from './arm';
import { SIM } from '../../config/sim.config';

const keyTop = (name: string) => {
  const k = buildKeys().find((x) => x.midi === midiFromName(name))!;
  return { x: k.xCenter, z: k.topZ };
};

/** Seed close to a pianist's arm: elbow ~90°, forearm pronated, fingers curved. */
export const PIANO_SEED: Record<string, number> = {
  elv_angle_r: 1.0, shoulder_elv_r: 0.35, shoulder_rot_r: 0.3, elbow_flexion_r: 1.6, pro_sup_r: 1.4,
  flexion_r: 0, deviation_r: 0,
  cmc_flexion: 0.2, cmc_abduction: 0.3, mp_flexion_r: 0.2, ip_flexion_r: 0.2,
  mcp2_flexion_r: 0.5, mcp3_flexion_r: 0.5, mcp4_flexion_r: 0.5, mcp5_flexion_r: 0.5,
  pm2_flexion_r: 0.8, pm3_flexion_r: 0.8, pm4_flexion: 0.8, pm5_flexion_r: 0.8,
  md2_flexion_r: 0.4, md3_flexion: 0.4, md4_flexion_r: 0.4, md5_flexion_r: 0.4,
};

/**
 * Five-finger position: thumb..little finger resting on five adjacent white keys starting at
 * `thumbKey` (default C4), fingertips on the key surfaces, arched hand, level wrist.
 */
export function fiveFingerPosture(arm: Arm, keys = ['C4', 'D4', 'E4', 'F4', 'G4'], lift = 0, thumbDx = 0.004, offsets?: number[][], yTips?: number[], knuckleY = 0, opts: { proSup?: number; level?: boolean; knuckleZ?: number } = {}) {
  const sites = ['THtip_r', 'IFtip_r', 'MFtip_r', 'RFtip_r', 'LFtip_r'];
  const yTip = yTips ?? [0.03, 0.06, 0.07, 0.065, 0.05];
  const pad = 0.0075; // fingertip site sits ~7–8 mm above the pad contact point
  const targets: IKTarget[] = sites.map((s, i) => {
    const k = keyTop(keys[i]);
    const o = offsets?.[i] ?? [0, 0, 0];
    return { kind: 'site', name: s, pos: [k.x + (i === 0 ? thumbDx : 0) + o[0], yTip[i] + o[1], k.z + pad + lift + o[2]], weight: i === 0 ? 1.5 : 1 };
  });
  const kx = (i: number) => keyTop(keys[i]).x;
  const zKnuckle = keyTop(keys[2]).z + (opts.knuckleZ ?? 0.048) + lift;
  // knuckle heights (arched, level hand) and wrist height/depth; their x is left free
  targets.push({ kind: 'body', name: '2proxph_r', pos: [0, 0.005 + knuckleY, zKnuckle], weight: [0, 0.15, 0.4] });
  targets.push({ kind: 'body', name: '5proxph_r', pos: [0, -0.005 + knuckleY, zKnuckle - (opts.level ? 0 : 0.006)], weight: [0, 0.15, 0.4] });
  targets.push({ kind: 'body', name: 'lunate_r', pos: [0, -0.075 + knuckleY, zKnuckle - 0.002], weight: [0, 0.2, 0.4] });
  void kx;
  const reg: Record<string, [number, number]> = {
    deviation_r: [0, 0.02], flexion_r: [0, 0.01], pro_sup_r: [opts.proSup ?? 1.25, 0.01], cmc4_flexion_r: [0.05, 0.01], cmc5_flexion_r: [0.08, 0.01], shoulder_rot_r: [0.3, 0.002], elv_angle_r: [1.0, 0.002],
    mcp2_abduction_r: [0, 0.0005], mcp3_abduction_r: [0, 0.0005], mcp4_abduction_r: [0, 0.0005], mcp5_abduction_r: [0, 0.0005],
    // arched hand: knuckles flexed ~25°, not collapsed
    mcp2_flexion_r: [0.45, 0.02], mcp3_flexion_r: [0.45, 0.02], mcp4_flexion_r: [0.45, 0.02], mcp5_flexion_r: [0.45, 0.02],
  };
  // DIP follows the PIP through the oblique retinacular ligament (soft DIP–PIP coupling of the model)
  const c = SIM.pianist.dipPipCoupling.v;
  const soft = [['md2_flexion_r', 'pm2_flexion_r'], ['md3_flexion', 'pm3_flexion_r'], ['md4_flexion_r', 'pm4_flexion'], ['md5_flexion_r', 'pm5_flexion_r']]
    .map(([a, b]) => ({ a, b, c, w: 0.05 }));
  return arm.solveIK(targets, PIANO_SEED, reg, 400, soft);
}

/**
 * Stage C task posture (docs/VALIDATION.md §2, T1–T4): the C–G five-finger position with every
 * fingertip pad in front of the black keys (25–40 mm in from the white-key front; black keys start
 * at 55 mm) and each pad `gap` above its own white key, measured as the distance between the
 * fingertip pad geoms and that key (T1 hover: 10 mm; T2 resting: 0.2 mm, i.e. just touching).
 * Per-finger height offsets are found by iterating the IK on the measured pad–key distance.
 * The default fiveFingerPosture tips (60–70 mm in) put the middle and ring fingertips inside the
 * black keys at hover heights below the black-key top (12.5 mm).
 */
export const STAGE_C_TIP_DEPTH = [0.025, 0.035, 0.04, 0.037, 0.03];
export const STAGE_C_KEYS = ['C4', 'D4', 'E4', 'F4', 'G4'];
const PAD_GEOMS = [['distal_thumb_coll_r', 'distal_thumb_coll_2_r'], ['distph2_coll_r', 'distph2_coll_2_r'], ['distph3_coll_r', 'distph3_coll_2_r'], ['distph4_coll_r', 'distph4_coll_2_r'], ['5distph_coll_r', '5distph_coll_2_r']];
export function stageCPosture(arm: Arm, gap: number, iters = 6) {
  const core = arm.core, { model: m, mj } = core;
  const d = new mj.MjData(m), fromto = new mj.DoubleBuffer(6);
  try {
    const pads = PAD_GEOMS.map((g) => g.map((n) => core.id('geom', n)));
    const keyGeoms = STAGE_C_KEYS.map((k) => { const b = core.id('body', `key_${midiFromName(k)}`); const out: number[] = []; for (let g = 0; g < m.ngeom; g++) if (m.geom_bodyid[g] === b) out.push(g); return out; });
    const padGap = (dg: number) => { let best = Infinity; for (const p of pads[dg]) for (const k of keyGeoms[dg]) best = Math.min(best, mj.mj_geomDistance(m, d, p, k, 0.05, fromto)); return best; };
    let off = [0, 0, 0, 0, 0], r = fiveFingerPosture(arm, STAGE_C_KEYS, gap, 0.004, undefined, STAGE_C_TIP_DEPTH, -0.02);
    const gaps = () => { for (const j of arm.joints) d.qpos[j.qadr] = r.q[j.name]; arm.applyCouplings(d.qpos); mj.mj_kinematics(m, d); return [0, 1, 2, 3, 4].map(padGap); };
    for (let it = 0; it < iters; it++) {
      const g = gaps();
      off = off.map((z, i) => z - (g[i] - gap));
      r = fiveFingerPosture(arm, STAGE_C_KEYS, gap, 0.004, off.map((z) => [0, 0, z]), STAGE_C_TIP_DEPTH, -0.02);
    }
    return { ...r, padGap: gaps(), heightOffsets: off };
  } finally { fromto.delete(); d.delete(); }
}
