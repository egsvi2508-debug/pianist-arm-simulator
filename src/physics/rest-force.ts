/**
 * Fingertip resting-force regulator (Stage C, T2 supported hold). The hold tool produces a prescribed
 * downward fingertip force through the muscles (HoldPosture.tipForces); with five fingertip contacts
 * and the arm the load sharing between the fingers is statically indeterminate, so each finger's
 * commanded force is corrected toward its target by slow integral feedback on its sensed key-contact
 * force. SENSING ASSUMPTION: the normal contact force of each fingertip on the keys is known to the
 * controller at its update rate, without further delay (cutaneous mechanoreceptors; a hypothesis
 * about control, not a claim about the nervous system).
 */
import type { SimCore } from './sim-core';
import type { HoldPosture } from './posture';
import { SIM } from '../../config/sim.config';

const DIGIT_BODIES: string[][] = [['firstmc_r', 'proximal_thumb_r', 'distal_thumb_r'], ['secondmc_r', '2proxph_r', 'midph2_r', 'distph2_r'], ['thirdmc_r', '3proxph_r', 'midph3_r', 'distph3_r'], ['fourthmc_r', '4proxph_r', 'midph4_r', 'distph4_r'], ['fifthmc_r', '5proxph_r', 'midph5_r', 'distph5_r']];
export const TIP_SITES = ['THtip_r', 'IFtip_r', 'MFtip_r', 'RFtip_r', 'LFtip_r'];

export class RestForceRegulator {
  /** commanded downward force per digit (N) */
  readonly command = [0, 0, 0, 0, 0];
  /** last sensed key-contact force per digit (N) */
  readonly sensed = [0, 0, 0, 0, 0];
  private digitOf = new Map<number, number>();
  private keyBody = new Set<number>();
  private sites: number[];
  private f6: { GetView(): Float64Array; delete(): void };
  private tick = 0;
  enabled = true;

  constructor(private core: SimCore, private hold: HoldPosture, public target: number[]) {
    const { model: m, mj } = core;
    DIGIT_BODIES.forEach((bs, k) => bs.forEach((b) => { const id = core.id('body', b); if (id >= 0) this.digitOf.set(id, k); }));
    for (let b = 0; b < m.nbody; b++) if (/^key_\d+$/.test(mj.mj_id2name(m, mj.mjtObj.mjOBJ_BODY.value, b) ?? '')) this.keyBody.add(b);
    this.sites = TIP_SITES.map((n) => core.id('site', n));
    this.f6 = new mj.DoubleBuffer(6);
    core.onDispose.push(() => this.f6.delete());
    target.forEach((t, k) => { this.command[k] = t; this.hold.tipForces.set(this.sites[k], [0, 0, -t]); });
    core.preStep.push(() => this.update());
  }

  /** Normal key-contact force of each digit (N). */
  measure(): number[] {
    const { model: m, data: d, mj } = this.core;
    const out = [0, 0, 0, 0, 0], gb = m.geom_bodyid;
    for (let i = 0; i < d.ncon; i++) {
      const c = d.contact.get(i)!; const b1 = gb[c.geom1], b2 = gb[c.geom2]; c.delete?.();
      const dg = this.digitOf.get(b1) ?? this.digitOf.get(b2), other = this.digitOf.has(b1) ? b2 : b1;
      if (dg === undefined || !this.keyBody.has(other)) continue;
      mj.mj_contactForce(m, d, i, this.f6); out[dg] += Math.abs(this.f6.GetView()[0]);
    }
    return out;
  }

  private update() {
    if (!this.enabled || !this.hold.active || this.tick++ % this.hold.every !== 0) return;
    const f = this.measure(), rate = SIM.muscles.restForceRate.v, dt = this.hold.every * this.core.dt;
    f.forEach((v, k) => {
      this.sensed[k] = v;
      const t = this.target[k];
      this.command[k] = Math.min(2 * t, Math.max(0, this.command[k] + rate * dt * (t - v)));
      this.hold.tipForces.set(this.sites[k], [0, 0, -this.command[k]]);
    });
  }
}
