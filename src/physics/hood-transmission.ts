/** Conservative simplified extensor transmission.
 * L(q) = L_native(T(q)), with IP coordinates shortened about their reference angles.
 * The force row is J_T^T grad L_native, including MCP cross terms. This is a
 * mathematical model assumption, not an experimentally validated hood network.
 */
import { SIM } from '../../config/sim.config';
import type { SimCore } from './sim-core';

export function extensorDigit(name: string): number | undefined {
  const match = /^(?:EDC([2-5])|(EIP)|(EDM))$/.exec(name);
  return match ? match[1] ? Number(match[1]) : match[2] ? 2 : 5 : undefined;
}

export function hoodFactors(mcp: number): [number, number, number, number] {
  const h = SIM.muscles.extensorHood.v;
  const angle = Math.min(Math.PI / 2, Math.max(0, mcp));
  // The clamped law is piecewise smooth; derivatives at its corners are one-sided.
  const slope = mcp > 0 && mcp < Math.PI / 2 ? Math.cos(mcp) : 0;
  return [h.pip0 + h.pip1 * Math.sin(angle), h.dip0 + h.dip1 * Math.sin(angle), h.pip1 * slope, h.dip1 * slope];
}

export class HoodTransmission {
  private scratch: SimCore['data'];
  private cachedQ: Float64Array;
  private cachedConfig = '';
  private digits = new Map<number, { mcpQ: number; mcp: number; pipQ: number; pip: number; dipQ: number; dip: number }>();

  constructor(private core: SimCore) {
    // MjData normally reserves the model's 256 MB contact/solver arena. This scratch
    // never runs collisions or a solver. Override only the allocation size during
    // this synchronous constructor, restoring it even on error; the live data and
    // all subsequent model allocations retain their original arena size.
    const arena = core.model.narena;
    try {
      core.model.narena = 1024 * 1024;
      this.scratch = new core.mj.MjData(core.model);
    } finally { core.model.narena = arena; }
    this.cachedQ = new Float64Array(core.model.nq).fill(NaN);
    for (const digit of [2, 3, 4, 5]) {
      const names = [`mcp${digit}_flexion_r`, digit === 4 ? 'pm4_flexion' : `pm${digit}_flexion_r`, digit === 3 ? 'md3_flexion' : `md${digit}_flexion_r`];
      const ids = names.map(name => core.id('joint', name));
      if (ids.some(id => id < 0)) { this.dispose(); throw new Error('Missing hood joint'); }
      const q = ids.map(id => core.model.jnt_qposadr[id]), dof = ids.map(id => core.model.jnt_dofadr[id]);
      this.digits.set(digit, { mcpQ: q[0], mcp: dof[0], pipQ: q[1], pip: dof[1], dipQ: q[2], dip: dof[2] });
    }
  }

  dispose() { this.scratch.delete(); }

  private update(data: SimCore['data']) {
    const q = data.qpos, h = SIM.muscles.extensorHood.v;
    const config = [h.pip0, h.pip1, h.dip0, h.dip1, h.pipRef, h.dipRef, this.core.model.opt.jacobian].join(',');
    if (config === this.cachedConfig && q.every((v: number, i: number) => v === this.cachedQ[i])) return;
    this.cachedQ.set(q); this.cachedConfig = config;
    this.scratch.qpos.set(q);
    for (const digit of this.digits.values()) {
      const [cp, cd] = hoodFactors(q[digit.mcpQ]);
      this.scratch.qpos[digit.pipQ] = h.pipRef + cp * (q[digit.pipQ] - h.pipRef);
      this.scratch.qpos[digit.dipQ] = h.dipRef + cd * (q[digit.dipQ] - h.dipRef);
    }
    // Only the position pipeline needed for tendon lengths and actuator Jacobians.
    // No contacts, constraints or solver work is performed in this scratch data.
    const { mj, model } = this.core;
    mj.mj_kinematics(model, this.scratch);
    mj.mj_comPos(model, this.scratch);
    mj.mj_tendon(model, this.scratch);
    mj.mj_transmission(model, this.scratch);
  }

  length(data: SimCore['data'], tendon: number): number {
    this.update(data);
    return this.scratch.ten_length[tendon];
  }

  row(data: SimCore['data'], actuator: number, digit: number): { cols: number[]; vals: number[] } {
    this.update(data);
    const s = this.scratch;
    const adr = s.moment_rowadr[actuator], end = adr + s.moment_rownnz[actuator];
    return this.transformRow(data, digit, Array.from(s.moment_colind.slice(adr, end)), Array.from(s.actuator_moment.slice(adr, end)));
  }

  tendonRow(data: SimCore['data'], tendon: number, digit: number): { cols: number[]; vals: number[] } {
    this.update(data);
    const s = this.scratch;
    // MuJoCo 3.17 tendon Jacobians always use the model's fixed sparse pattern,
    // independently of the dense/sparse constraint-Jacobian option.
    const m = this.core.model;
    const adr = m.ten_J_rowadr[tendon], end = adr + m.ten_J_rownnz[tendon];
    return this.transformRow(data, digit, Array.from(m.ten_J_colind.slice(adr, end)), Array.from(s.ten_J.slice(adr, end)));
  }

  private transformRow(data: SimCore['data'], digit: number, indices: number[], native: number[]) {
    const q = data.qpos, h = SIM.muscles.extensorHood.v, j = this.digits.get(digit)!;
    const [cp, cd, dp, dd] = hoodFactors(q[j.mcpQ]);
    const cols: number[] = [], vals: number[] = [];
    let cross = 0;
    for (let k = 0; k < indices.length; k++) {
      const col = indices[k], r = native[k];
      cols.push(col);
      vals.push(col === j.pip ? cp * r : col === j.dip ? cd * r : r);
      if (col === j.pip) cross += r * dp * (q[j.pipQ] - h.pipRef);
      if (col === j.dip) cross += r * dd * (q[j.dipQ] - h.dipRef);
    }
    const k = cols.indexOf(j.mcp);
    if (k < 0) { cols.push(j.mcp); vals.push(cross); } else vals[k] += cross;
    return { cols, vals };
  }
}
