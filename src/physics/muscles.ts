/**
 * All 63 muscles of the arm:
 *  - "native": MuJoCo's Hill-type muscle (rigid tendon, MyoArm parameters) — shoulder, elbow,
 *    forearm rotators, intrinsic hand muscles; excitation = ctrl, MuJoCo does activation dynamics.
 *  - "compliant": long-tendon wrist/finger muscles driven by our Hill model with an elastic tendon
 *    (src/physics/hill.ts); the tendon force is applied through MuJoCo's wrapped tendon path.
 * Excitation of each muscle = manual (UI sliders / presets) + "hold" (posture optimizer), with the
 * shared FDP belly of fingers 3–5 spreading excitation to neighbouring slips. The juncturae tendinum
 * are springs between the EDC tendon excursions (fingers 3–4 and 5–4).
 *
 * Extensor hood (SIMPLIFIED): long-extensor IP excursion is reduced by an MCP-dependent
 * coordinate map about the configured IP reference angles. Effective length and force
 * rows come from the same scalar tendon path, including MCP cross terms. The factors
 * remain estimates; this is not a validated force-sharing network.
 * Intrinsic terminal branches are part of their native tendon paths. Juncturae forces
 * derive from a passive spring potential over finger-only tendon excursions.
 * Restored MoBL path points (src/physics/mobl-path.ts): the effective length of those muscles is
 * the native tendon length plus a hinge-only correction; force rows are its gradient.
 */
import { SIM } from '../../config/sim.config';
import { HillMuscle, HillParams } from './hill';
import type { SimCore } from './sim-core';
import { HoodTransmission, hoodFactors, extensorDigit } from './hood-transmission';
import { PathRestoration, pathRestorations } from './mobl-path';

export interface HillSpecJson extends HillParams { tendon: string }

export interface MuscleInfo {
  name: string;
  act: number; // actuator id
  kind: 'native' | 'compliant';
  tendon: number; // tendon id
  hill?: HillMuscle;
  F0: number;
  region: string;
}

/** Regions for the UI and reports. */
export function regionOf(name: string): string {
  if (/^(DELT|SUPSP|INFSP|SUBSC|TMIN|TMAJ|PECM|LAT|CORB)/.test(name)) return 'shoulder';
  if (/^(BIC|BRA|BRD|TRI|ANC)/.test(name)) return 'elbow';
  if (/^(SUP|PT|PQ)$/.test(name)) return 'forearm rotation';
  if (/^(FCR|FCU|ECRL|ECRB|ECU|PL)$/.test(name)) return 'wrist';
  if (/^(FDS|FDP|EDC|EIP|EDM)/.test(name)) return 'extrinsic finger';
  if (/^(FPL|EPL|EPB|APL|OP|APB|FPB|ADP)/.test(name)) return 'thumb';
  return 'intrinsic hand';
}

export class MuscleSystem {
  muscles: MuscleInfo[] = [];
  byName = new Map<string, MuscleInfo>();
  manual: Float64Array;
  hold: Float64Array;
  excitation: Float64Array;
  /** hold tool: force per unit excitation of compliant muscles (NaN = off). Their tendon force then
   *  tracks gain·u + passive, compensating the activation and tendon-stretch lag. */
  holdGain: Float64Array;
  /** current juncturae band forces (N), EDC3–EDC4 and EDC5–EDC4 */
  juncturae = [0, 0];
  private junc: { tendon: number; four: number; digit: number; rest: number }[] = [];
  enabled = true;
  /** extensor-hood muscles: muscle index → digit dofs */
  private hood = new Map<number, { mcpQ: number; pip: number; dip: number; pipQ: number; dipQ: number }>();
  /** muscles on a restored MoBL path: muscle index → length correction */
  private restored = new Map<number, PathRestoration>();
  /** effective musculotendon length used by each compliant muscle's fibre (m) */
  effLength: Float64Array;
  private armDofs: number[] = [];
  private hoodTransmission: HoodTransmission;
  /**
   * Support accounting (observation only): the generalised forces this system wrote into
   * qfrc_applied during the last step, attributed where they are written (the summed array cannot
   * be separated afterwards). muscle = extensor-hood and restored-path (PT) muscle tension; tissue =
   * finger end-range moments and juncturae tendinum bands.
   */
  appliedBy: { muscle: Float64Array; tissue: Float64Array };
  /** finger/thumb joints with an exponential end-range (capsule/ligament) passive moment */
  private endRange: { q: number; dof: number; lo: number; hi: number }[] = [];

  constructor(public core: SimCore, hillSpecs: HillSpecJson[]) {
    const { model: m, mj } = core;
    const hillByName = new Map(hillSpecs.map((h) => [h.name, h]));
    for (let a = 0; a < m.nu; a++) {
      const name = mj.mj_id2name(m, mj.mjtObj.mjOBJ_ACTUATOR.value, a) ?? '';
      if (name.startsWith('servo_')) continue;
      const tendon = m.actuator_trnid[2 * a];
      const native = m.actuator_biastype[a] === mj.mjtBias.mjBIAS_MUSCLE.value;
      const hs = hillByName.get(name);
      if (!native && !hs) continue;
      const info: MuscleInfo = {
        name, act: a, tendon, kind: native ? 'native' : 'compliant',
        F0: native ? m.actuator_gainprm[10 * a + 2] : hs!.F0, region: regionOf(name),
      };
      if (hs) info.hill = new HillMuscle(hs);
      this.muscles.push(info);
      this.byName.set(name, info);
    }
    const n = this.muscles.length;
    this.manual = new Float64Array(n);
    this.hold = new Float64Array(n);
    this.excitation = new Float64Array(n);
    this.holdGain = new Float64Array(n).fill(NaN);
    this.effLength = new Float64Array(n);
    this.appliedBy = { muscle: new Float64Array(m.nv), tissue: new Float64Array(m.nv) };
    const jq = (nm: string) => m.jnt_qposadr[core.id('joint', nm)], jd = (nm: string) => m.jnt_dofadr[core.id('joint', nm)];
    const pipN = (dg: number) => (dg === 4 ? 'pm4_flexion' : `pm${dg}_flexion_r`), dipN = (dg: number) => (dg === 3 ? 'md3_flexion' : `md${dg}_flexion_r`);
    this.muscles.forEach((mu, i) => {
      const mm = /^(?:EDC([2-5])|(EIP)|(EDM))$/.exec(mu.name);
      if (!mm || mu.kind !== 'compliant') return;
      const dg = mm[1] ? Number(mm[1]) : mm[2] ? 2 : 5;
      this.hood.set(i, { mcpQ: jq(`mcp${dg}_flexion_r`), pip: jd(pipN(dg)), dip: jd(dipN(dg)), pipQ: jq(pipN(dg)), dipQ: jq(dipN(dg)) });
    });
    for (let j = 0; j < m.njnt; j++) {
      const nm = mj.mj_id2name(m, mj.mjtObj.mjOBJ_JOINT.value, j) ?? '';
      if (!/^(mcp[2-5]_(flexion|abduction)_r|pm[2-5]_flexion(_r)?|md[2-5]_flexion(_r)?|cmc[45]?_flexion(_r)?|cmc_abduction|mp_flexion_r|ip_flexion_r)$/.test(nm)) continue;
      this.endRange.push({ q: m.jnt_qposadr[j], dof: m.jnt_dofadr[j], lo: m.jnt_range[2 * j], hi: m.jnt_range[2 * j + 1] });
    }
    const restorations = pathRestorations(mj, m, (name) => {
      const mu = this.byName.get(name);
      return mu ? mj.mj_id2name(m, mj.mjtObj.mjOBJ_TENDON.value, mu.tendon) ?? undefined : undefined;
    });
    for (const [name, r] of restorations) {
      const i = this.muscles.findIndex((mu) => mu.name === name);
      if (this.muscles[i].kind !== 'compliant') throw new Error(`restored path of ${name} needs an elastic-tendon (compliant) muscle`);
      this.restored.set(i, r);
    }
    this.hoodTransmission = new HoodTransmission(core);
    core.onDispose.push(() => this.hoodTransmission.dispose());
    const reference = Float64Array.from(core.data.qpos);
    const R = SIM.pianist.fingerJointRest.v;
    for (const digit of [2, 3, 4, 5]) {
      reference[jq(`mcp${digit}_flexion_r`)] = R.mcp;
      reference[jq(pipN(digit))] = R.pip;
      reference[jq(dipN(digit))] = R.dip;
    }
    for (const digit of [3, 5]) {
      const tendon = core.id('tendon', `EDC${digit}_finger_excursion`), four = core.id('tendon', 'EDC4_finger_excursion');
      if (tendon < 0 || four < 0) throw new Error('Rebuild model: missing conservative juncturae tendons');
      const rest = this.hoodTransmission.length({ qpos: reference }, tendon) - this.hoodTransmission.length({ qpos: reference }, four);
      this.junc.push({ tendon, four, digit, rest });
    }
    this.equilibrate();
    core.preStep.push(() => this.apply());
  }

  /** Restored MoBL path of muscle i, if it has one. */
  restoration(i: number): PathRestoration | undefined { return this.restored.get(i); }

  /** Hood transmission to the PIP and DIP for the current MCP flexion. */
  static hoodFactors(mcp: number): [number, number] {
    const [cp, cd] = hoodFactors(mcp);
    return [cp, cd];
  }

  /** Moment-arm row of muscle i (MuJoCo convention dL/dq, generalised force = row·(−F)), hood applied. */
  momentRow(i: number): { cols: number[]; vals: number[] } {
    const { data: d } = this.core;
    const digit = extensorDigit(this.muscles[i].name);
    if (this.hood.has(i)) return this.hoodTransmission.row(d, this.muscles[i].act, digit!);
    // (MuJoCo array getters build a new view per access: read each array once)
    const ci = d.moment_colind, am = d.actuator_moment;
    const a = this.muscles[i].act, adr = d.moment_rowadr[a], nnz = d.moment_rownnz[a];
    const cols: number[] = [], vals: number[] = [];
    for (let k = adr; k < adr + nnz; k++) {
      cols.push(ci[k]); vals.push(am[k]);
    }
    const r = this.restored.get(i);
    if (r) {
      const dL = r.delta(d.qpos)[1], k = cols.indexOf(r.dof);
      if (k < 0) { cols.push(r.dof); vals.push(dL); } else vals[k] += dL;
    }
    return { cols, vals };
  }

  /** Effective musculotendon length: the hood takes up part of the IP excursion of the extensors;
   *  restored MoBL paths add their hinge-only correction. */
  updateEffLength() {
    const { data: d } = this.core;
    this.muscles.forEach((mu, i) => {
      const r = this.restored.get(i);
      this.effLength[i] = this.hood.has(i) ? this.hoodTransmission.length(d, mu.tendon) : r ? d.ten_length[mu.tendon] + r.delta(d.qpos)[0] : d.ten_length[mu.tendon];
    });
  }

  /** Puts every compliant fibre in static equilibrium with the current tendon length. */
  equilibrate() {
    this.updateEffLength();
    this.muscles.forEach((mu, i) => { if (mu.hill) mu.hill.equilibrate(this.effLength[i]); });
  }

  /** Manual (voluntary) excitation of muscle i after the shared FDP belly spread. */
  manualEffective(i: number): number {
    const nm = this.muscles[i].name;
    if (nm === 'FDP3' || nm === 'FDP4' || nm === 'FDP5') {
      const c = SIM.muscles.fdpCommonBelly.v;
      const others = ['FDP3', 'FDP4', 'FDP5'].filter((x) => x !== nm).map((x) => { const k = this.muscles.findIndex((mu) => mu.name === x); return k >= 0 ? this.manual[k] : 0; });
      return Math.min(1, Math.max(this.manual[i], c * Math.max(...others)));
    }
    return Math.min(1, Math.max(0, this.manual[i]));
  }

  setManual(name: string, u: number) { const i = this.muscles.findIndex((m) => m.name === name); if (i >= 0) this.manual[i] = u; }
  clearManual() { this.manual.fill(0); }

  /** Excitations → MuJoCo controls (native) and tendon forces (compliant). Runs before every step. */
  apply() {
    const { data, dt } = this.core;
    const n = this.muscles.length;
    for (let i = 0; i < n; i++) this.excitation[i] = Math.min(1, Math.max(0, this.manual[i] + this.hold[i]));
    // shared FDP belly (fingers 3–5): VOLUNTARY (manual) excitation of one slip spreads to its
    // neighbours (the posture tool's background tone is applied per slip)
    const c = SIM.muscles.fdpCommonBelly.v;
    const idx = ['FDP3', 'FDP4', 'FDP5'].map((nm) => this.muscles.findIndex((m) => m.name === nm));
    if (idx.every((k) => k >= 0)) {
      const man = idx.map((k) => this.manual[k]);
      idx.forEach((k, j) => {
        const others = man.filter((_, q) => q !== j);
        const spread = Math.max(man[j], c * Math.max(...others));
        this.excitation[k] = Math.min(1, Math.max(0, spread + this.hold[k]));
      });
    }
    const ctrl = data.ctrl, qfrc = data.qfrc_applied;
    this.updateEffLength();
    const L = this.effLength;
    const kF = SIM.muscles.holdForceGain.v;
    for (const dof of this.armDofs) qfrc[dof] = 0;
    this.armDofs.length = 0;
    const byMuscle = this.appliedBy.muscle.fill(0), byTissue = this.appliedBy.tissue.fill(0);
    for (let i = 0; i < n; i++) {
      const mu = this.muscles[i];
      let u = this.enabled ? this.excitation[i] : 0;
      if (mu.kind === 'native') { ctrl[mu.act] = u; continue; }
      const G = this.holdGain[i];
      if (this.enabled && G === G) u = Math.min(1, Math.max(0, u + (kF * (G * u + mu.hill!.passiveForce() - mu.hill!.F)) / mu.F0));
      const F = mu.hill!.step(dt, u, L[i]);
      if (!this.hood.has(i) && !this.restored.has(i)) { ctrl[mu.act] = -F; continue; }
      // extensor hood, restored MoBL path: generalised force from the effective-length gradient
      ctrl[mu.act] = 0;
      const row = this.momentRow(i);
      row.cols.forEach((c, k) => { qfrc[c] -= row.vals[k] * F; byMuscle[c] -= row.vals[k] * F; this.armDofs.push(c); });
    }
    // end-range passive moment of the finger joints: rises exponentially over the last few degrees
    // (MuJoCo's soft joint limits scale with the tiny finger inertia and alone let strong muscles
    // push a finger tens of degrees past its range)
    const ER = SIM.pianist.fingerEndRange.v, qp = data.qpos;
    for (const e of this.endRange) {
      const x = qp[e.q];
      const over = x - (e.hi - ER.margin), under = (e.lo + ER.margin) - x;
      // exponential up to x = 3 (stiffness k/θ·e³ ≈ 10 N·m/rad), then linear: an explicitly applied
      // spring must stay well below 4·I/dt² on the light distal segments
      const er = (d: number) => { const x = d / ER.theta; return x <= 3 ? ER.k * (Math.exp(x) - 1) : ER.k * (Math.exp(3) - 1 + Math.exp(3) * (x - 3)); };
      let t = 0;
      if (over > 0) t = -er(over);
      else if (under > 0) t = er(under);
      if (t !== 0) { qfrc[e.dof] += t; byTissue[e.dof] += t; this.armDofs.push(e.dof); }
    }
    // Independent passive spring: forces are the negative gradient of its energy.
    // No clipping against active muscle tension: that breaks the spring's potential.
    const coupling = this.juncturaeState();
    coupling.forEach((band, q) => {
      this.juncturae[q] = band.force;
      band.row.cols.forEach((c, k) => {
        const tau = -band.force * band.row.vals[k];
        qfrc[c] += tau; byTissue[c] += tau; this.armDofs.push(c);
      });
    });
  }

  /** Signed excursion difference, energy and its force gradient for each passive band. */
  juncturaeState() {
    const { data: d } = this.core;
    const stiffness = SIM.muscles.juncturaeStiffness.v, slack = SIM.muscles.juncturaeSlack.v;
    return this.junc.map(j => {
      const excursion = this.hoodTransmission.length(d, j.tendon) - this.hoodTransmission.length(d, j.four) - j.rest;
      const stretch = Math.sign(excursion) * Math.max(0, Math.abs(excursion) - slack);
      const a = this.hoodTransmission.tendonRow(d, j.tendon, j.digit), b = this.hoodTransmission.tendonRow(d, j.four, 4);
      const map = new Map<number, number>();
      a.cols.forEach((c, k) => map.set(c, (map.get(c) ?? 0) + a.vals[k]));
      b.cols.forEach((c, k) => map.set(c, (map.get(c) ?? 0) - b.vals[k]));
      return { excursion, energy: 0.5 * stiffness * stretch * stretch, force: stiffness * stretch, row: { cols: [...map.keys()], vals: [...map.values()] } };
    });
  }

  /** Current muscle forces (N, positive = pulling). */
  forces(): Float64Array {
    const out = new Float64Array(this.muscles.length);
    const f = this.core.data.actuator_force;
    this.muscles.forEach((mu, i) => { out[i] = mu.kind === 'native' ? -f[mu.act] : mu.hill!.F; });
    return out;
  }

  /** Current activations (0–1): MuJoCo's activation state for native muscles, ours for compliant. */
  activations(): Float64Array {
    const { model: m, data: d } = this.core;
    const out = new Float64Array(this.muscles.length);
    const act = d.act, adr = m.actuator_actadr;
    this.muscles.forEach((mu, i) => { out[i] = mu.kind === 'native' ? act[adr[mu.act]] : mu.hill!.a; });
    return out;
  }
}

