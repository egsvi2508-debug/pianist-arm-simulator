/**
 * Phase 4 technique presets and the measurement recorder.
 *
 * A preset is a fixed, scripted timeline in SIMULATED time: which joints are free, and muscle
 * excitations. It demonstrates one touch technique on one or a few keys; it never decides anything
 * (no autonomous playing). Everything that happens to the keys — the contact with the soft fingertip
 * pads, how much arm weight gets into the key, the hammer speed and the sound — is the physics'
 * answer to those excitations.
 *
 * SIMPLIFICATION: the joints NOT taking part in the demonstrated movement are held by the joint
 * servos (standing in for postural muscle tone): the muscular hold tool keeps fingertips only to
 * within ≈ 1–2 cm, not enough to keep resting fingers just above their keys. The demonstrated
 * movement itself is driven by muscles (finger stroke, forearm rotation) or by gravity (arm weight).
 *
 * The recorder samples every 2 ms while a preset runs: fingertip–key contact force per finger, key
 * dip and speed, joint angles, muscle activations; strike events come from the piano action. It also
 * keeps a support record (src/physics/support.ts): what holds and moves each joint — muscles,
 * motors, passive tissue, contact, constraints, gravity — so the servo assistance is auditable.
 */
import type { SimCore } from './sim-core';
import type { Arm } from './arm';
import type { MuscleSystem } from './muscles';
import type { HoldPosture } from './posture';
import type { StrikeEvent } from './piano-action';
import { fiveFingerPosture } from './postures';
import { midiFromName, buildKeys } from '../shared/keyboard';
import { SIM } from '../../config/sim.config';
import { SupportLedger, SUPPORT_CATEGORIES, FEATURED_SUPPORT_JOINTS } from './support';

const FINGER_ANGLE_JOINTS = ['cmc_flexion', 'ip_flexion_r', 'mcp2_flexion_r', 'pm2_flexion_r', 'mcp3_flexion_r', 'pm3_flexion_r', 'mcp4_flexion_r', 'pm4_flexion', 'mcp5_flexion_r', 'pm5_flexion_r'];
const TIP_COLS = ['th', 'f2', 'f3', 'f4', 'f5'].flatMap((f) => [`${f}_tip_across_mm`, `${f}_tip_in_mm`, `${f}_tip_height_mm`]);
const FINGER_ANGLE_COLS = ['thumb_cmc_deg', 'thumb_ip_deg', 'mcp2_deg', 'pip2_deg', 'mcp3_deg', 'pip3_deg', 'mcp4_deg', 'pip4_deg', 'mcp5_deg', 'pip5_deg'];

export type PresetName = 'armDrop' | 'fingerStrike' | 'rotation' | 'fiveFinger';

export const PRESET_INFO: Record<PresetName, { label: string; text: string }> = {
  armDrop: { label: 'Arm-weight drop (finger 3 on E4)', text: 'Finger 3 reaches lowest (3 mm above E4) and is made firm by co-contraction, the others curled away; then the elbow flexors let go and the weight of forearm and hand falls through the finger into the key. Re-engages after 0.8 s.' },
  fingerStrike: { label: 'Finger-only strike (finger 3 on E4)', text: 'Hand 1 cm above the keys, the other fingers curled away; finger 3 is raised to a planned shape, then struck from the knuckle by a short burst of lumbrical, interossei and the superficial/deep flexors; the key is held with light tone and released.' },
  rotation: { label: 'Forearm rotation (thumb on C4, soft then loud)', text: 'Forearm at ≈ 57° pronation, the fingers curled away. Forearm rotation is freed and a pronator burst (pronator teres + quadratus) rolls the hand onto the thumb; then a stronger burst gives a louder note — the speed of the roll sets the loudness. The rotation axis runs from the radial head to the ulnar head, near the little-finger side: pronation drops the thumb by several cm, the little finger hardly moves.' },
  fiveFinger: { label: 'Five fingers C–D–E–F–G', text: 'Hand 1 cm above C–G; the waiting fingers are curled out of the way. Slowly (a note every 1.3 s), each finger in turn is prepared (raised to a planned shape), struck from the knuckle by a short burst (thumb: from the CMC), stopped on the key bed and curled back. The hand shifts slightly between notes, as a player’s does.' },
};

interface Step {
  t: number; excite?: Record<string, number>; clear?: boolean; release?: string[]; ramp?: number;
  /** servo targets: 'base' (the preset's posture) or offsets from the IK posture — added to the
   *  preset's shape unless `absoluteShape` (then relative to the bare IK posture) */
  posture?: Record<string, number> | 'base'; absoluteShape?: boolean;
  /** move the servo targets there smoothly over this time, starting from the current angles (s) */
  glide?: number;
  /** add the planned keystroke preparation of this digit (see Technique.planStroke) */
  plan?: number;
  /** reposition the hand: new IK posture with these settings (the preset's shape kept) */
  ik?: IkOpts;
  /** re-aim the posture from the measured fingertip sag (after a repositioning has settled) */
  reaim?: boolean;
}
/** hand placement for the IK posture: fingertip depths into the keys, knuckle position, pronation */
interface IkOpts { yTips?: number[]; knuckleY?: number; knuckleZ?: number; proSup?: number; level?: boolean; /** lateral aim of each resting fingertip (m) */ tipDx?: number[] }
interface Preset { keys: string[]; lift: number; duration: number; steps: Step[]; shape?: Record<string, number>; ik?: IkOpts; /** servo stiffness multipliers per joint group (default: the preset stiffening) */ servoGroups?: Record<string, number> }

// hand placements found by searching where the knuckle stroke of each finger can land on its key
// centre in front of the black keys (spike/planfeas.ts)
const IK_A: IkOpts = { yTips: [0.03, 0.035, 0.02, 0.045, 0.03], knuckleY: -0.04, knuckleZ: 0.04, level: true };
const IK_B: IkOpts = { yTips: [0.025, 0.035, 0.02, 0.045, 0.045], knuckleY: -0.04, knuckleZ: 0.04, level: true };
const IK_RING: IkOpts = { yTips: [0.025, 0.04, 0.045, 0.045, 0.04], knuckleY: -0.03, knuckleZ: 0.048, proSup: 1.45, level: true };
// (the index's resting tip is aimed 11.5 mm toward the bass: its knuckle stroke sweeps toward the
//  treble and lands right of the plan — chosen by simulating the preset)
const IK_INDEX: IkOpts = { yTips: [0.025, 0.04, 0.045, 0.045, 0.04], knuckleY: -0.045, knuckleZ: 0.048, level: true };
const IK_FOR_DIGIT: Record<number, IkOpts> = { 1: IK_A, 2: { ...IK_B, tipDx: [0, -0.0115, 0, 0, 0] }, 3: IK_B, 4: IK_RING, 5: IK_B };
void IK_INDEX;

const fingerJ = (dg: number) => [`mcp${dg}_flexion_r`, `mcp${dg}_abduction_r`, dg === 4 ? 'pm4_flexion' : `pm${dg}_flexion_r`, dg === 3 ? 'md3_flexion' : `md${dg}_flexion_r`];
const pipN = (dg: number) => (dg === 4 ? 'pm4_flexion' : `pm${dg}_flexion_r`);
const dipN = (dg: number) => (dg === 3 ? 'md3_flexion' : `md${dg}_flexion_r`);
void fingerJ;
/** preparatory raise of a finger: flatter and lifted (MCP extended, PIP/DIP opened) — servo posture change */
/** fingers kept out of the way (index and middle curled up, ring and little lifted from the knuckle):
 *  with the hand 1 cm above the keys every segment of a waiting finger clears every key, black keys
 *  included, by ≥ 17 mm in all the hand placements used (mj_geomDistance check, spike/clear2.ts) */
const lifted = (dg: number): Record<string, number> => dg === 1 ? { cmc_abduction: -0.3 }
  : dg <= 3 ? { [`mcp${dg}_flexion_r`]: -0.6, [pipN(dg)]: 0.7, [dipN(dg)]: 0.45 }
  : { [`mcp${dg}_flexion_r`]: -0.8, [pipN(dg)]: 0.4, [dipN(dg)]: 0.25 };
const firmFinger = (dg: number, u: number): Record<string, number> => ({ [`FDS${dg}`]: u, [`FDP${dg}`]: u, [dg === 5 ? 'EDM' : `EDC${dg}`]: u * 0.8, [`LU_RB${dg}`]: u * 0.7, [`RI${dg}`]: u * 0.5, [`UI_UB${dg}`]: u * 0.5 });
const strokeJoint = (dg: number) => (dg === 1 ? 'cmc_abduction' : `mcp${dg}_flexion_r`);
/** keystroke burst: MCP-led flexion (thumb: CMC movement toward the key by FPL + EPB) */
const burst = (dg: number): Record<string, number> => {
  if (dg === 1) return { FPL: 0.55, EPB: 0.55 };
  const g = dg === 4 ? 1.5 : 1; // the ring finger's muscles are the weakest relative to its load
  return { [`FDS${dg}`]: 0.12 * g, [`FDP${dg}`]: 0.1 * g, [`LU_RB${dg}`]: 0.25 * g, [`RI${dg}`]: 0.12 * g, [`UI_UB${dg}`]: 0.12 * g };
};
/** light tone that keeps the key down without dragging the fingertip along it */
const tone = (dg: number): Record<string, number> => {
  if (dg === 1) return { FPL: 0.03, EPB: 0.03 };
  const g = dg === 4 ? 1.5 : 1;
  return { [`FDS${dg}`]: 0.02 * g, [`FDP${dg}`]: 0.02 * g, [`LU_RB${dg}`]: 0.04 * g, [`RI${dg}`]: 0.02 * g, [`UI_UB${dg}`]: 0.02 * g };
};
const zero = (r: Record<string, number>) => Object.fromEntries(Object.keys(r).map((k) => [k, 0]));
const merge = (...r: Record<string, number>[]) => Object.assign({}, ...r);

function build(name: PresetName): Preset {
  const C_G = ['C4', 'D4', 'E4', 'F4', 'G4'];
  switch (name) {
    case 'armDrop':
      // finger 3 reaches lowest (3 mm above E4) and is made firm by co-contraction; the other fingers
      // are curled out of the way (≥ 27 mm clearance). The elbow flexors let go: the weight of forearm
      // and hand falls through finger 3 (the hand drops almost vertically about the elbow; freeing
      // the shoulder as well swings the hand sideways off the key).
      return {
        keys: C_G, lift: 0.025, duration: 1.9, servoGroups: { wrist: 1 }, // the wrist yields on landing (absorbs the impact), the finger stays firm
        shape: merge(lifted(1), lifted(2), lifted(4), lifted(5), { pm3_flexion_r: -0.35, md3_flexion: -0.23, mcp3_flexion_r: 0.1 }),
        steps: [
          { t: 0, excite: firmFinger(3, 0.15), ramp: 0.15 },
          { t: 0.45, release: ['elbow_flexion_r'] },
          // the arm is caught on the key just after landing (no bounce)
          { t: 0.53, release: [] },
          { t: 1.25, clear: true, release: [], posture: 'base', glide: 0.3 },
        ],
      };
    case 'fingerStrike':
      return {
        keys: C_G, lift: 0.01, duration: 1.5, shape: merge(lifted(1), lifted(2), lifted(4), lifted(5)), ik: IK_B,
        steps: [
          { t: 0.1, posture: {}, plan: 3, glide: 0.25 },
          { t: 0.42, release: [strokeJoint(3)], excite: burst(3) },
          { t: 0.5, excite: tone(3) },
          { t: 0.8, excite: zero(burst(3)) },
          // return: the servo takes over from wherever the finger is and glides it back up
          { t: 0.85, release: [], posture: {}, plan: 3, glide: 0.25 },
          { t: 1.15, posture: 'base', glide: 0.25 },
        ],
      };
    case 'rotation': {
      // forearm rotation about its axis (radial head → ulnar head, i.e. near the little-finger side):
      // pronation drops the thumb by several cm per 20°, the little finger barely moves (so a
      // "rotation onto the 5th finger" needs the arm as well — not shown). Two pronation strokes
      // onto the thumb, a soft one and a stronger one; between them supination lifts the thumb back.
      const firm = { FPL: 0.1, EPL: 0.06, OP: 0.1 };
      return {
        keys: C_G, lift: 0.012, duration: 1.8, ik: { proSup: 1.0, tipDx: [-0.013, 0, 0, 0, 0] },
        shape: merge(lifted(2), lifted(3), lifted(4), lifted(5)),
        steps: [
          { t: 0, excite: firm, ramp: 0.15 },
          { t: 0.2, release: ['pro_sup_r'] },
          { t: 0.3, excite: { PT: 0.45, PQ: 0.5 } },
          { t: 0.38, excite: { PT: 0.03, PQ: 0.03 } },
          { t: 0.48, release: [] },
          { t: 0.6, posture: 'base', glide: 0.25 },
          { t: 0.95, release: ['pro_sup_r'] },
          { t: 1.0, excite: { PT: 0.72, PQ: 0.82 } },
          { t: 1.06, excite: { PT: 0.03, PQ: 0.03 } },
          { t: 1.1, release: [] },
          { t: 1.3, clear: true, release: [], posture: 'base', glide: 0.25 },
        ],
      };
    }
    case 'fiveFinger': {
      // the waiting fingers are curled out of the way; each in turn is raised, struck from the
      // knuckle (thumb: CMC), and curled back
      const steps: Step[] = [];
      // played slowly (one note every 1.1 s) so each stroke starts from a settled, re-aimed hand:
      // reposition → settle → re-aim from the measured sag → planned preparation → stroke → brake → back
      [1, 2, 3, 4, 5].forEach((dg, i) => {
        const T = 0.2 + 1.3 * i;
        const waiting = merge(lifted(1), lifted(2), lifted(3), lifted(4), lifted(5));
        const own = Object.fromEntries(Object.keys(lifted(dg)).map((k) => [k, 0]));
        steps.push({ t: T, ik: IK_FOR_DIGIT[dg], posture: 'base', glide: 0.15 });
        steps.push({ t: T + 0.32, reaim: true, posture: 'base', glide: 0.08 });
        steps.push({ t: T + 0.46, posture: merge(waiting, own), plan: dg, glide: 0.2, absoluteShape: true });
        const t0 = T + 0.72;
        steps.push({ t: t0, release: [strokeJoint(dg)], excite: burst(dg) });
        // light tone keeps the finger on the bottomed key (no rebound re-strike), then the knuckle
        // is held where it is
        steps.push({ t: t0 + (dg === 1 ? 0.1 : 0.05), excite: tone(dg) });
        steps.push({ t: t0 + 0.16, release: [], excite: zero(burst(dg)) });
        // back up slowly to the prepared shape (a quick lift lets the key rise under a fingertip that
        // is still pressing and strikes it again), then curl away
        steps.push({ t: t0 + 0.18, posture: merge(waiting, own), plan: dg, glide: 0.25, absoluteShape: true });
        steps.push({ t: t0 + 0.45, posture: waiting, glide: 0.12, absoluteShape: true });
      });
      return { keys: C_G, lift: 0.01, duration: 6.7, steps, shape: merge(lifted(1), lifted(2), lifted(3), lifted(4), lifted(5)), ik: IK_A };
    }
  }
}

/** single keystroke by one finger from a given hand placement (used to choose the placements) */
export function singleStrokePreset(dg: number, ik: IkOpts): Preset {
  const C_G = ['C4', 'D4', 'E4', 'F4', 'G4'];
  const waiting = merge(lifted(1), lifted(2), lifted(3), lifted(4), lifted(5));
  const own = Object.fromEntries(Object.keys(lifted(dg)).map((k) => [k, 0]));
  const t0 = 0.55;
  return {
    keys: C_G, lift: 0.01, duration: 1.1, shape: waiting, ik,
    steps: [
      { t: 0.1, posture: merge(waiting, own), plan: dg, glide: 0.2, absoluteShape: true },
      { t: t0, release: [strokeJoint(dg)], excite: burst(dg) },
      { t: t0 + (dg === 1 ? 0.1 : 0.05), excite: zero(burst(dg)) },
      { t: t0 + (dg === 1 ? 0.13 : 0.08), release: [] },
      { t: t0 + 0.18, posture: merge(waiting, own), plan: dg, glide: 0.1, absoluteShape: true },
      { t: t0 + 0.32, posture: waiting, glide: 0.1, absoluteShape: true },
    ],
  };
}
export type { IkOpts, Preset };

export interface PresetRecord {
  name: PresetName | 'custom';
  /** simulation time at which the recording starts (strike times are absolute) */
  t0?: number;
  columns: string[];
  rows: number[][];
  strikes: StrikeEvent[];
  readouts: [string, string][];
  /** support record: per featured joint and category (N·m), same 2 ms sampling as `rows` */
  support?: { columns: string[]; rows: number[][] };
  /** per pose joint over the whole recording (torques N·m, power W, work J) */
  supportSummary?: SupportJointSummary[];
}

export interface SupportJointSummary {
  joint: string;
  /** RMS of each category's torque */
  rms: Record<string, number>;
  /** peak |motor torque| */
  motorPeak: number;
  /** ∫ motor power dt (net mechanical work) and ∫ |motor power| dt */
  motorWork: number; motorAbsWork: number;
  /** fraction of samples with the joint's servo enabled */
  motorOnFraction: number;
}

/** Hammer speed → dynamic marking (Askenfelt & Jansson 1991: pp ≈ 1 m/s … ff ≈ 5–6 m/s at C4). */
export function dynamicMarking(v: number): string {
  if (v < 0.6) return 'ppp'; if (v < 1.2) return 'pp'; if (v < 1.9) return 'p'; if (v < 2.7) return 'mp';
  if (v < 3.6) return 'mf'; if (v < 4.6) return 'f'; if (v < 5.8) return 'ff'; return 'fff';
}

export class Technique {
  running: PresetName | 'custom' | null = null;
  last: PresetRecord | null = null;
  private t0 = 0;
  private rec: PresetRecord | null = null;
  private digitOfBody = new Map<number, number>();
  private keyBodies = new Map<number, number>(); // body id → midi
  private force6: { GetView(): Float64Array };
  private tick = 0;
  private armWeight: number;
  private watchedMuscles = ['FDS3', 'FDP3', 'EDC3', 'ECRB', 'FCU', 'PT', 'SUP', 'DELT1', 'BIClong', 'TRIlong'];
  /** support accounting (observation only) */
  readonly ledger: SupportLedger;
  private supRec: { columns: string[]; rows: number[][] } | null = null;
  private supAcc: { sq: Float64Array[]; motorPeak: Float64Array; work: Float64Array; absWork: Float64Array; on: Float64Array; n: number } | null = null;

  /** called when a preset ends (the owner restores its control mode) */
  onFinish: (() => void) | null = null;
  constructor(public core: SimCore, public arm: Arm, public muscles: MuscleSystem, public hold: HoldPosture, private schedule: (t: number, fn: () => void) => void) {
    const { model: m, mj } = core;
    // digit of every hand body (for attributing key contacts): thumb 1 … little finger 5
    const digitBodies: [number, string[]][] = [[1, ['firstmc_r', 'proximal_thumb_r', 'distal_thumb_r']], [2, ['secondmc_r', '2proxph_r', 'midph2_r', 'distph2_r']], [3, ['thirdmc_r', '3proxph_r', 'midph3_r', 'distph3_r']], [4, ['fourthmc_r', '4proxph_r', 'midph4_r', 'distph4_r']], [5, ['fifthmc_r', '5proxph_r', 'midph5_r', 'distph5_r']]];
    for (const [dg, bs] of digitBodies) for (const b of bs) { const id = core.id('body', b); if (id >= 0) this.digitOfBody.set(id, dg); }
    for (let b = 0; b < m.nbody; b++) {
      const nm = mj.mj_id2name(m, mj.mjtObj.mjOBJ_BODY.value, b) ?? '';
      const mm = /^key_(\d+)$/.exec(nm);
      if (mm) this.keyBodies.set(b, Number(mm[1]));
    }
    this.force6 = new mj.DoubleBuffer(6);
    // weight of the whole free arm (upper arm + forearm + hand), de Leva 1996
    const P = SIM.pianist;
    this.armWeight = (P.upperArmMassFraction.v + P.forearmMassFraction.v + P.handMassFraction.v) * P.bodyMass.v * SIM.physics.gravity.v;
    this.ledger = new SupportLedger(core, arm, muscles);
    core.postStep.push(() => this.record());
  }

  /** Normal forces of fingertip pads on keys, per digit 1–5 (N). */
  padForces(): number[] {
    const { model: m, data: d, mj } = this.core;
    const out = [0, 0, 0, 0, 0];
    const gb = m.geom_bodyid;
    const n = d.ncon;
    if (!n) return out;
    const cv = d.contact;
    for (let i = 0; i < n; i++) {
      const c = cv.get(i);
      if (!c) continue;
      const b1 = gb[c.geom1], b2 = gb[c.geom2];
      c.delete?.();
      const d1 = this.digitOfBody.get(b1), d2 = this.digitOfBody.get(b2);
      const dg = d1 ?? d2;
      if (!dg) continue;
      const other = d1 ? b2 : b1;
      if (!this.keyBodies.has(other)) continue;
      mj.mj_contactForce(m, d, i, this.force6);
      out[dg - 1] += Math.abs(this.force6.GetView()[0]);
    }
    return out;
  }

  /**
   * Plans a keystroke kinematically from the preset's own posture: searches the finger's preparatory
   * shape (MCP, PIP/DIP curve, MCP spread; thumb: CMC/MP) so that rotating the stroke joint brings the
   * fingertip pad down near the key centre, in front of the black keys, without first passing low
   * over a black key. Returns offsets from the posture (servo targets for the preparation).
   */
  planStroke(dg: number, q: Record<string, number>, keyName: string): Record<string, number> {
    const { model: m, mj } = this.core;
    const k = new mj.MjData(m);
    k.qpos.set(this.core.data.qpos);
    const key = buildKeys().find((x) => x.midi === midiFromName(keyName))!;
    const sid = this.core.id('site', ['THtip_r', 'IFtip_r', 'MFtip_r', 'RFtip_r', 'LFtip_r'][dg - 1]);
    // black keys start 55 mm in from the white key front and stand 12.5 mm higher; the pulp pad has a
    // 6.5–7 mm radius, so wherever it is sideways it must reach black-key height only in front of
    // y = 55 − 7 − 2 mm
    const PAD = 0.0075, PAD_R = 0.0075, BLACK_H = 0.0125;
    // black keys near this key (absolute x ranges, front y): the pad must not reach their height
    // while its footprint overlaps one of them
    const blacks = buildKeys().filter((b) => b.black && Math.abs(b.xCenter - key.xCenter) < 0.04).map((b) => ({ x0: b.tail.x0 - key.xCenter, x1: b.tail.x1 - key.xCenter, y0: b.tail.y0 }));
    const overBlack = (t: number[]) => t[2] < BLACK_H + 0.003 && blacks.some((b) => t[1] + PAD_R > b.y0 && t[0] + PAD_R > b.x0 && t[0] - PAD_R < b.x1);
    const tip = (qq: Record<string, number>) => {
      const kq = k.qpos;
      for (const j of this.arm.joints) kq[j.qadr] = qq[j.name] ?? kq[j.qadr];
      this.arm.applyCouplings(kq);
      mj.mj_kinematics(m, k);
      const sx = k.site_xpos;
      return [sx[3 * sid] - key.xCenter, sx[3 * sid + 1], sx[3 * sid + 2] - key.topZ - PAD];
    };
    // the real (servo-held) hand sags a little under gravity: measure it now, at rest, against the
    // commanded posture, and add it to every kinematic prediction
    const ctrl = this.core.data.ctrl, cmd: Record<string, number> = {};
    for (const j of this.arm.joints) if (j.servo >= 0) cmd[j.name] = ctrl[j.servo];
    const sagNow = this.tipSag(cmd)[dg - 1];
    const tipRaw = tip;
    const tipS = (qq: Record<string, number>) => { const t = tipRaw(qq); return [t[0] + sagNow[0], t[1] + sagNow[1], t[2] + sagNow[2]]; };
    const stroke = dg === 1 ? 'cmc_abduction' : `mcp${dg}_flexion_r`;
    const grid: Record<string, number>[] = [];
    if (dg === 1) {
      for (const a of [-0.35, -0.25, -0.15, -0.05]) for (const f of [-0.1, 0, 0.1, 0.2, 0.3]) for (const mp of [-0.2, 0, 0.2]) grid.push({ cmc_abduction: a, cmc_flexion: f, mp_flexion_r: mp });
    } else {
      for (const dm of [-0.8, -0.6, -0.45, -0.3, -0.15, 0]) for (const dp of [-0.8, -0.6, -0.4, -0.2, 0, 0.2]) for (let da = -0.4; da <= 0.401; da += 0.05)
        grid.push({ [`mcp${dg}_flexion_r`]: dm, [pipN(dg)]: dp, [dipN(dg)]: dp * 0.67, [`mcp${dg}_abduction_r`]: da });
    }
    if ((globalThis as { __planDebug?: boolean }).__planDebug) {
      const path: string[] = [];
      for (let a = 0; a <= 1.3; a += 0.1) { const t = tipS({ ...q, [stroke]: q[stroke] + a }); path.push(`${(a * 57.3).toFixed(0)}°:${(t[0] * 1000).toFixed(0)},${(t[1] * 1000).toFixed(0)},${(t[2] * 1000).toFixed(0)}`); }
      console.log(`[plan0] digit ${dg} zero-offset path ${path.join(' ')}`);
    }
    let best: Record<string, number> = grid[0], bestCost = Infinity;
    const why = { low: 0, black: 0, noContact: 0, ok: 0 };
    for (const off of grid) {
      const q0: Record<string, number> = { ...q };
      for (const [jn, v] of Object.entries(off)) q0[jn] = (q[jn] ?? 0) + v;
      const t0 = tipS(q0);
      if (t0[2] < 0.015) { why.low++; continue; } // must start ≥ 15 mm above the key (a finger lift of 1.5–2 cm)
      let cost = Infinity;
      for (let a = 0.02; a <= 1.3; a += 0.02) {
        const t = tipS({ ...q0, [stroke]: q0[stroke] + a });
        // passing low over the black keys on the way down = wrong note
        if (overBlack(t)) { cost = Infinity; why.black++; break; }
        if (t[2] <= 0) {
          // the key travels 10 mm while the stroke continues: the pad must stay centred down to the
          // key bed (the knuckle stroke also sweeps sideways), not just at first contact
          let tb = t;
          for (let b = a; b <= a + 0.6; b += 0.02) { tb = tipS({ ...q0, [stroke]: q0[stroke] + b }); if (tb[2] <= -0.0095) break; }
          // (+ a measured per-finger landing correction: the real stroke lands slightly off the
          //  kinematic prediction, consistently for a given finger)
          const bias = Technique.LANDING_BIAS[dg] ?? 0;
          cost = 2000 * Math.max(Math.abs(t[0] + bias), Math.abs(tb[0] + bias)) + 3000 * Math.max(0, 0.012 - Math.min(t[1], tb[1])) + 0.3 * a;
          why.ok++;
          break;
        }
        if (a > 1.28) why.noContact++;
      }
      if (cost < bestCost) { bestCost = cost; best = off; }
    }
    if ((globalThis as { __planDebug?: boolean }).__planDebug) {
      const q0: Record<string, number> = { ...q };
      for (const [jn, v] of Object.entries(best)) q0[jn] = (q[jn] ?? 0) + v;
      const path: string[] = [];
      for (let a = 0; a <= 1.3; a += 0.1) { const t = tipS({ ...q0, [stroke]: q0[stroke] + a }); path.push(`${(a * 57.3).toFixed(0)}°:${(t[0] * 1000).toFixed(0)},${(t[1] * 1000).toFixed(0)},${(t[2] * 1000).toFixed(0)}`); if (t[2] <= 0) break; }
      console.log(`[plan] digit ${dg} key ${keyName} off ${JSON.stringify(best)} cost ${bestCost.toFixed(2)} sag ${sagNow.map((v) => (v * 1000).toFixed(1)).join(',')} | path ${path.join(' ')}`);
    }
    (globalThis as { __lastCost?: number }).__lastCost = bestCost;
    (globalThis as { __why?: unknown }).__why = why;
    k.delete();
    return best;
  }

  /** fingertip sag per digit (actual − where the commanded posture puts it kinematically), metres */
  private tipSag(q: Record<string, number>): number[][] {
    const { model: m, data: d, mj } = this.core;
    const k = new mj.MjData(m);
    k.qpos.set(d.qpos);
    const kq = k.qpos;
    for (const j of this.arm.joints) kq[j.qadr] = q[j.name] ?? kq[j.qadr];
    this.arm.applyCouplings(kq);
    mj.mj_kinematics(m, k);
    const sx = k.site_xpos, dx = d.site_xpos;
    const out = ['THtip_r', 'IFtip_r', 'MFtip_r', 'RFtip_r', 'LFtip_r'].map((sname) => {
      const id = this.core.id('site', sname);
      return [dx[3 * id] - sx[3 * id], dx[3 * id + 1] - sx[3 * id + 1], dx[3 * id + 2] - sx[3 * id + 2]];
    });
    k.delete();
    return out;
  }

  start(name: PresetName | 'custom', onPosture: (q: Record<string, number>) => void, custom?: Preset) {
    const P = custom ?? build(name as PresetName);
    // fingertips rest in front of the black keys (white-key passage), so strokes can land there
    const Y_TIPS = [0.025, 0.04, 0.045, 0.045, 0.04];
    let ik: IkOpts = P.ik ?? {};
    const solve = (o: IkOpts, offsets?: number[][]) => {
      const off = [0, 1, 2, 3, 4].map((i) => { const b = offsets?.[i] ?? [0, 0, 0]; return [b[0] + (o.tipDx?.[i] ?? 0), b[1], b[2]]; });
      return fiveFingerPosture(this.arm, P.keys, P.lift, -0.004, off, o.yTips ?? Y_TIPS, o.knuckleY ?? 0, { proSup: o.proSup, level: o.level, knuckleZ: o.knuckleZ }).q;
    };
    const q0 = solve(ik);
    const q: Record<string, number> = { ...q0 };
    const applyShape = () => { for (const k of Object.keys(q0)) q[k] = q0[k] + (P.shape?.[k] ?? 0); };
    applyShape();
    this.arm.servoGainScale = SIM.pianist.presetServoStiffening.v;
    this.arm.servoGroupScale = { ...(P.servoGroups ?? {}) };
    onPosture(q);
    // re-aim once settled: the servo-held hand sags a few mm under gravity; the targets are shifted
    // by the measured fingertip sag and the IK solved again (as a player adjusts the hand)
    const reaim = () => {
      const sag = this.tipSag(q);
      Object.assign(q0, solve(ik, sag.map((e) => e.map((v) => -v))));
      applyShape();
    };
    this.schedule(this.core.time + Technique.SETTLE * 0.5, () => { reaim(); this.arm.setTargets(q); });
    this.muscles.clearManual();
    this.hold.setReleased([]);
    this.freed = new Set();
    this.plans.clear();
    // the timeline (and the recording) starts after the arm and keys have settled in the new posture
    this.t0 = this.core.time + Technique.SETTLE;
    this.running = name;
    const cols = ['t_s', ...P.keys.map((k) => `dip_${k}_mm`), ...P.keys.map((k) => `keyvel_${k}_mps`), 'force_thumb_N', 'force_f2_N', 'force_f3_N', 'force_f4_N', 'force_f5_N', 'wrist_flex_deg', 'elbow_flex_deg', 'pro_sup_deg', 'shoulder_elv_deg', ...FINGER_ANGLE_COLS, ...TIP_COLS, 'sum_activation', ...this.watchedMuscles.map((n) => `act_${n}`)];
    this.rec = { name, columns: cols, rows: [], strikes: [], readouts: [], t0: this.t0 };
    this.startSupportRecord();
    this.keyMidis = P.keys.map(midiFromName);
    const all = buildKeys();
    this.keyGeo = this.keyMidis.map((m) => { const k = all.find((x) => x.midi === m)!; return { x: k.xCenter, z: k.topZ }; });
    this.tipSites = ['THtip_r', 'IFtip_r', 'MFtip_r', 'RFtip_r', 'LFtip_r'].map((n) => this.core.id('site', n));
    for (const s of P.steps) {
      this.schedule(this.t0 + s.t, () => {
        if (s.clear) this.muscles.clearManual();
        if (s.ik) { ik = s.ik; Object.assign(q0, solve(ik)); applyShape(); this.plans.clear(); }
        if (s.reaim) reaim();
        if (s.release) {
          // joints whose servo comes back on start from where they are (no snap)
          const back = [...this.freed].filter((j) => !s.release!.includes(j));
          if (back.length) { const a = this.arm.angles(); this.arm.setTargets(Object.fromEntries(back.map((j) => [j, a[j]]))); }
          this.arm.setServoFor(this.allJoints, true); this.arm.setServoFor(s.release, false);
          this.freed = new Set(s.release);
        }
        if (s.posture) {
          const goal: Record<string, number> = { ...q };
          if (s.posture !== 'base') {
            const ref = s.absoluteShape ? q0 : q;
            for (const j of this.arm.joints) goal[j.name] = ref[j.name] ?? 0;
            for (const [k, v] of Object.entries(s.posture)) goal[k] = (ref[k] ?? 0) + v;
          }
          if (s.plan) {
            const key = P.keys[s.plan - 1];
            const off = this.plans.get(s.plan) ?? this.planStroke(s.plan, { ...goal }, key);
            this.plans.set(s.plan, off);
            for (const [k, v] of Object.entries(off)) goal[k] = (goal[k] ?? 0) + v;
          }
          if (!s.glide) this.arm.setTargets(goal);
          else {
            const from = this.arm.angles(), n = Math.max(1, Math.round(s.glide / 0.01));
            for (let i = 1; i <= n; i++) this.schedule(this.t0 + s.t + (i * s.glide) / n, () => {
              const u = i / n, w = u * u * (3 - 2 * u), tg: Record<string, number> = {};
              for (const [k, v] of Object.entries(goal)) tg[k] = (from[k] ?? v) + (v - (from[k] ?? v)) * w;
              this.arm.setTargets(tg);
            });
          }
        }
        if (!s.excite) return;
        if (!s.ramp) { for (const [k, v] of Object.entries(s.excite)) this.muscles.setManual(k, v); return; }
        // tonic changes build up over `ramp` seconds (a step in co-contraction kicks the arm)
        const from = Object.fromEntries(Object.keys(s.excite).map((k) => [k, this.muscles.manual[this.muscles.muscles.findIndex((x) => x.name === k)] ?? 0]));
        const n = Math.max(1, Math.round(s.ramp / 0.01));
        for (let i = 1; i <= n; i++) this.schedule(this.t0 + s.t + (i * s.ramp) / n, () => {
          for (const [k, v] of Object.entries(s.excite!)) this.muscles.setManual(k, from[k] + ((v - from[k]) * i) / n);
        });
      });
    }
    this.schedule(this.t0 + P.duration, () => this.finish());
  }
  private keyMidis: number[] = [];
  private freed = new Set<string>();
  private plans = new Map<number, Record<string, number>>();
  private keyGeo: { x: number; z: number }[] = [];
  private tipSites: number[] = [];
  private get allJoints() { return this.arm.joints.map((j) => j.name); }

  private seen = new WeakSet<object>();
  /** lateral landing offset of each finger's real stroke relative to the planned one (m), measured
   *  in the five-finger preset (the planner aims to cancel it) */
  static LANDING_BIAS: Record<number, number> = { 2: 0.0065 };

  /** settling time after the preset's posture is set, before its timeline starts (s) */
  static SETTLE = 0.4;

  private record() {
    if (!this.running || !this.rec || this.core.time < this.t0) return;
    // strike events straight from the piano action (each once, whoever drains the queue later)
    for (const e of this.core.piano.events) if (e.type === 'strike' && !this.seen.has(e)) { this.seen.add(e); this.rec.strikes.push(e as StrikeEvent); }
    if (this.tick++ % 2) return;
    const { data: d } = this.core;
    const qpos = d.qpos, qvel = d.qvel;
    const piano = this.core.piano;
    const row: number[] = [this.core.time - this.t0];
    const ks = this.keyMidis.map((m) => piano.byMidi.get(m)!);
    for (const k of ks) row.push(k ? 1000 * k.act.key.frontLever * Math.sin(qpos[k.qKey]) : 0);
    for (const k of ks) row.push(k ? k.act.key.frontLever * qvel[k.dKey] : 0);
    row.push(...this.padForces());
    const a = this.arm.angles();
    row.push(a.flexion_r * 57.2958, a.elbow_flexion_r * 57.2958, a.pro_sup_r * 57.2958, a.shoulder_elv_r * 57.2958);
    for (const j of FINGER_ANGLE_JOINTS) row.push((a[j] ?? 0) * 57.2958);
    // fingertip position relative to its key: across (+ toward the treble), into the key, above the key top (mm)
    const sx = d.site_xpos;
    this.tipSites.forEach((sid, i) => { const k = this.keyGeo[i]; row.push((sx[3 * sid] - k.x) * 1000, sx[3 * sid + 1] * 1000, (sx[3 * sid + 2] - k.z) * 1000); });
    const act = this.muscles.activations();
    let sum = 0; for (let i = 0; i < act.length; i++) sum += act[i];
    row.push(sum);
    for (const n of this.watchedMuscles) { const i = this.muscles.muscles.findIndex((x) => x.name === n); row.push(i >= 0 ? act[i] : 0); }
    this.rec.rows.push(row);
    this.recordSupport(row[0]);
  }

  private static SUPPORT_COLS = [...SUPPORT_CATEGORIES, 'inertia', 'residual'] as const;
  private startSupportRecord() {
    // t_eval_s: when these forces were evaluated (start of the completed step); t_state_s: the
    // recorder's time base (state after the step, as in the main recording)
    const cols = ['t_eval_s', 't_state_s'];
    for (const j of FEATURED_SUPPORT_JOINTS) for (const c of Technique.SUPPORT_COLS) cols.push(`${j}_${c}_Nm`);
    for (const j of FEATURED_SUPPORT_JOINTS) cols.push(`${j}_motor_on`, `${j}_motor_power_W`);
    this.supRec = { columns: cols, rows: [] };
    const nJ = this.arm.joints.length, nC = Technique.SUPPORT_COLS.length;
    this.supAcc = { sq: Array.from({ length: nC }, () => new Float64Array(nJ)), motorPeak: new Float64Array(nJ), work: new Float64Array(nJ), absWork: new Float64Array(nJ), on: new Float64Array(nJ), n: 0 };
  }
  /** one support sample (every recorded row, 2 ms): featured joints in full, all pose joints summarised */
  private recordSupport(t: number) {
    if (!this.supRec || !this.supAcc) return;
    const S = this.ledger.compute(), A = this.supAcc, dtS = 2 * this.core.dt;
    const val = (c: string, dof: number) => (c === 'inertia' ? S.inertia[dof] : c === 'residual' ? S.residual[dof] : S.by[c as keyof typeof S.by][dof]);
    const row: number[] = [S.evalTime - this.t0, t];
    const fIdx = FEATURED_SUPPORT_JOINTS.map((n) => this.arm.joints.findIndex((j) => j.name === n));
    for (const k of fIdx) { const dof = k >= 0 ? this.arm.joints[k].dadr : -1; for (const c of Technique.SUPPORT_COLS) row.push(dof >= 0 ? val(c, dof) : 0); }
    for (const k of fIdx) row.push(k >= 0 ? S.motorOn[k] : 0, k >= 0 ? S.motorPower[k] : 0);
    this.supRec.rows.push(row);
    this.arm.joints.forEach((j, k) => {
      Technique.SUPPORT_COLS.forEach((c, ci) => { const v = val(c, j.dadr); A.sq[ci][k] += v * v; });
      A.motorPeak[k] = Math.max(A.motorPeak[k], Math.abs(S.by.motor[j.dadr]));
      A.work[k] += S.motorPower[k] * dtS; A.absWork[k] += Math.abs(S.motorPower[k]) * dtS; A.on[k] += S.motorOn[k];
    });
    A.n++;
  }
  private supportSummary(): SupportJointSummary[] {
    const A = this.supAcc;
    if (!A || !A.n) return [];
    return this.arm.joints.map((j, k) => ({
      joint: j.name,
      rms: Object.fromEntries(Technique.SUPPORT_COLS.map((c, ci) => [c, Math.sqrt(A.sq[ci][k] / A.n)])),
      motorPeak: A.motorPeak[k], motorWork: A.work[k], motorAbsWork: A.absWork[k], motorOnFraction: A.on[k] / A.n,
    }));
  }

  noteStrikes(ev: { type: string }[]) {
    if (!this.rec || !this.running) return;
    for (const e of ev) if (e.type === 'strike' && !this.seen.has(e)) { this.seen.add(e); this.rec.strikes.push(e as StrikeEvent); }
  }

  private finish() {
    const r = this.rec;
    this.running = null;
    this.muscles.clearManual();
    this.arm.servoGainScale = 1;
    this.arm.servoGroupScale = {};
    this.arm.setServoFor(this.allJoints, true);
    this.onFinish?.();
    if (!r) return;
    const col = (n: string) => r.columns.indexOf(n);
    const forceCols = ['force_thumb_N', 'force_f2_N', 'force_f3_N', 'force_f4_N', 'force_f5_N'].map(col);
    let peakF = 0, peakDigit = 0;
    for (const row of r.rows) forceCols.forEach((c, i) => { if (row[c] > peakF) { peakF = row[c]; peakDigit = i + 1; } });
    const sumCol = col('sum_activation');
    let effort = 0; for (const row of r.rows) effort += row[sumCol] * 0.002;
    const wristFlex = r.rows.map((x) => x[col('wrist_flex_deg')]);
    const ro: [string, string][] = [];
    ro.push(['notes sounded', r.strikes.length ? r.strikes.map((s) => noteOf(s.midi)).join(' ') : 'none (key did not reach let-off)']);
    for (const s of r.strikes) ro.push([`${noteOf(s.midi)} hammer → string`, `${s.hammerVel.toFixed(2)} m/s (${dynamicMarking(s.hammerVel)}), key ${s.keyVel.toFixed(2)} m/s, at ${(s.t - this.t0).toFixed(3)} s`]);
    ro.push(['peak fingertip force', `${peakF.toFixed(1)} N (${digitName(peakDigit)})`]);
    ro.push(['= share of the arm’s weight', `${((100 * peakF) / this.armWeight).toFixed(0)} % of ${this.armWeight.toFixed(0)} N`]);
    ro.push(['wrist movement during the preset', `${(Math.max(...wristFlex) - Math.min(...wristFlex)).toFixed(1)}°`]);
    ro.push(['integrated model activation (∫ Σ a dt; not energy, fatigue or injury)', `${effort.toFixed(2)} s`]);
    // support accounting: how much of the result depends on the motors (joint servos)
    r.support = this.supRec ?? undefined;
    r.supportSummary = this.supportSummary();
    const label = (n: string) => this.arm.byName.get(n)?.label ?? n;
    const assisted = r.supportSummary.filter((x) => x.rms.motor > 0.005).sort((a, b) => b.rms.motor - a.rms.motor);
    const maxRes = Math.max(0, ...r.supportSummary.map((x) => x.rms.residual));
    ro.push(['joints assisted by motors (RMS torque > 0.005 N·m)', `${assisted.length} of ${r.supportSummary.length}`]);
    for (const x of assisted.slice(0, 4)) ro.push([`  ${label(x.joint)}`, `motor ${x.rms.motor.toFixed(3)} N·m RMS (peak ${x.motorPeak.toFixed(2)}), muscles ${x.rms.muscle.toFixed(3)}, gravity ${x.rms.gravity.toFixed(3)} N·m RMS; motor on ${(100 * x.motorOnFraction).toFixed(0)} % of the time, work ${x.motorWork.toFixed(3)} J (|work| ${x.motorAbsWork.toFixed(3)} J)`]);
    ro.push(['torque-balance residual (constraint-solver convergence)', `${maxRes.toExponential(1)} N·m RMS (max over joints)`]);
    this.supRec = null; this.supAcc = null;
    r.readouts = ro;
    this.last = r;
    this.rec = null;
  }

  csv(): string {
    const r = this.last;
    if (!r) return '';
    const lines = [`# preset ${r.name} — ${r.name === 'custom' ? 'custom' : PRESET_INFO[r.name].label}; fixed timestep ${this.core.dt * 1000} ms, sampled every 2 ms`];
    for (const s of r.strikes) lines.push(`# strike ${noteOf(s.midi)} t=${(s.t - this.t0).toFixed(4)} s hammer ${s.hammerVel.toFixed(3)} m/s key ${s.keyVel.toFixed(3)} m/s`);
    lines.push(r.columns.join(','));
    for (const row of r.rows) lines.push(row.map((v) => (Number.isInteger(v) ? String(v) : v.toFixed(5))).join(','));
    return lines.join('\n') + '\n';
  }
}

/** CSV of a recording's support record (what holds and moves each featured joint, N·m). */
export function supportCsv(r: PresetRecord | null, dt: number): string {
  if (!r?.support) return '';
  const fmt = (v: number) => (Number.isInteger(v) ? String(v) : v.toExponential(5));
  const lines = [`# preset ${r.name}: support accounting (generalised forces acting on each joint, + = joint's positive direction; inertia = sum of categories + residual; residual = constraint-solver stationarity gradient); fixed timestep ${dt * 1000} ms, sampled every 2 ms`,
    '# t_eval_s = time the forces were evaluated (start of the completed step); t_state_s = state time after that step',
    '# boundary conditions: trunk fixed; shoulder girdle coupled to humeral elevation; thumb CMC opposition rotation prescribed (their support is not muscle and not accounted further)'];
  lines.push(r.support.columns.join(','));
  for (const row of r.support.rows) lines.push(row.map(fmt).join(','));
  // summary over the whole recording for every pose joint (RMS torque per category, motor peak, work, on-time)
  const sum = r.supportSummary ?? [];
  if (sum.length) {
    const cats = Object.keys(sum[0].rms);
    lines.push('', '# summary per pose joint over the recording', ['joint', ...cats.map((c) => `${c}_rms_Nm`), 'motor_peak_Nm', 'motor_work_J', 'motor_abs_work_J', 'motor_on_fraction'].join(','));
    for (const x of sum) lines.push([x.joint, ...cats.map((c) => fmt(x.rms[c])), fmt(x.motorPeak), fmt(x.motorWork), fmt(x.motorAbsWork), fmt(x.motorOnFraction)].join(','));
  }
  return lines.join('\n') + '\n';
}

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const noteOf = (m: number) => `${NAMES[m % 12]}${Math.floor(m / 12) - 1}`;
const digitName = (d: number) => ['—', 'thumb', 'index', 'middle', 'ring', 'little'][d] ?? '—';
