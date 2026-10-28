/**
 * Muscle moment arms measured on the model by the tendon-excursion method (r = −dL/dθ, central
 * differences). Extensors use the same effective path as the runtime; other muscles
 * use their native tendon path. Intrinsic lateral-band additions remain unaudited here.
 */
import type { SimCore } from './sim-core';
import type { Arm } from './arm';
import { HoodTransmission, extensorDigit } from './hood-transmission';

export function momentArm(core: SimCore, arm: Arm, base: Record<string, number>, muscle: string, joint: string, angle: number): number {
  const { model: m, mj } = core;
  const d = new mj.MjData(m);
  const ten = m.actuator_trnid[2 * core.id('actuator', muscle)];
  const hood = extensorDigit(muscle) === undefined ? undefined : new HoodTransmission(core);
  try {
    const j = core.id('joint', joint);
    const len = (a: number) => {
      for (const pj of arm.joints) d.qpos[pj.qadr] = base[pj.name] ?? 0;
      d.qpos[m.jnt_qposadr[j]] = a;
      arm.applyCouplings(d.qpos);
      mj.mj_fwdPosition(m, d);
      return hood ? hood.length(d, ten) : d.ten_length[ten];
    };
    const h = 0.01;
    return -(len(angle + h) - len(angle - h)) / (2 * h);
  } finally { hood?.dispose(); d.delete(); }
}

/** Sweep of one joint (deg) → moment arm (mm). */
export function sweep(core: SimCore, arm: Arm, base: Record<string, number>, muscle: string, joint: string, degs: number[]): number[] {
  return degs.map((a) => 1000 * momentArm(core, arm, base, muscle, joint, (a * Math.PI) / 180));
}
