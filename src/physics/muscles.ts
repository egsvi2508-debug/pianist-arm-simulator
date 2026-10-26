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
 * Extensor hood (SIMPLIFIED): the long extensors (EDC2–5, EIP, EDM) pull on the MCP and wrist through
 * their full tendon path, but only a fraction of their tension reaches the PIP (central slip) and the
 * DIP (lateral bands → terminal tendon). The fraction grows as the MCP flexes and the hood glides
 * distally (Garcia-Elias et al. 1991; Valero-Cuevas et al. 1998). Their forces are therefore applied
 * as generalised forces with those joints' moment arms scaled, and the fibre sees the matching
 * (scaled) excursion.
 */
import { SIM } from '../../config/sim.config';
import { HillMuscle, HillParams } from './hill';
import type { SimCore } from './sim-core';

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
  /** how far each band's relief exceeds the relieved tendon's tension this step (N; 0 = none) */
  juncturaeExcessRelief = [0, 0];
  /** juncturae bands: tendon k (EDC3 or EDC5) and EDC4, each with its finger joints, the relaxed
   *  cascade angle and the CONSTANT reference moment arm r̄ (hood-scaled, at the cascade), so the
   *  band energy ½k·s² has an exact gradient and the applied force is conservative (Stage B audit) */
  private junc: { k: number; four: number; jk: { q: number; dof: number; rest: number; r: number }[]; j4: { q: number; dof: number; rest: number; r: number }[] }[] = [];
  enabled = true;
  /** intrinsic muscles joining the lateral bands: muscle index → DIP dof and terminal-tendon lever (m) */
  private lateralBand = new Map<number, { dip: number; r: number }>();
  /** extensor-hood muscles: muscle index → digit dofs */
  private hood = new Map<number, { mcpQ: number; mcp: number; pip: number; dip: number; pipQ: number; dipQ: number; rPip: number; rDip: number }>();
  /** effective musculotendon length used by each compliant muscle's fibre (m) */
  effLength: Float64Array;
  private armDofs: number[] = [];
  /**
   * Support accounting (observation only): the generalised forces this system wrote into
   * qfrc_applied during the last step, attributed where they are written (the summed array cannot
   * be separated afterwards). muscle = extensor-hood and lateral-band muscle tension; tissue =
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
    const H0 = SIM.muscles.extensorHood.v;
    const digitScale: Record<number, number> = { 2: 1, 3: 1.05, 4: 0.95, 5: 0.85 };
    this.muscles.forEach((mu, i) => {
      const lb = /^(?:LU_RB|RI|UI_UB)([2-5])$/.exec(mu.name);
      if (lb) { const dg = Number(lb[1]); this.lateralBand.set(i, { dip: jd(dipN(dg)), r: H0.lateralBandShare * H0.terminalMomentArm * digitScale[dg] }); }
    });
    this.muscles.forEach((mu, i) => {
      const mm = /^(?:EDC([2-5])|(EIP)|(EDM))$/.exec(mu.name);
      if (!mm || mu.kind !== 'compliant') return;
      const dg = mm[1] ? Number(mm[1]) : mm[2] ? 2 : 5;
      this.hood.set(i, { rPip: 0, rDip: 0, mcpQ: jq(`mcp${dg}_flexion_r`), mcp: jd(`mcp${dg}_flexion_r`), pip: jd(pipN(dg)), dip: jd(dipN(dg)), pipQ: jq(pipN(dg)), dipQ: jq(dipN(dg)) });
    });
    // reference PIP/DIP moment arms of the hood muscles, at the relaxed-hand cascade (scratch data):
    // the part of the IP excursion the hood takes up is (1 − c)·r̄·(q − q_ref) with these CONSTANT r̄,
    // so the applied generalised force is exactly −F·∂L_eff/∂q (power-consistent; Stage B audit)
    {
      const Rr = SIM.pianist.fingerJointRest.v;
      const d2 = new mj.MjData(m);
      for (const [, h] of this.hood) { d2.qpos[h.mcpQ] = Rr.mcp; d2.qpos[h.pipQ] = Rr.pip; d2.qpos[h.dipQ] = Rr.dip; }
      mj.mj_fwdPosition(m, d2);
      const ra2 = d2.moment_rowadr, rn2 = d2.moment_rownnz, ci2 = d2.moment_colind, am2 = d2.actuator_moment;
      for (const [i, h] of this.hood) {
        const a = this.muscles[i].act;
        for (let k = ra2[a]; k < ra2[a] + rn2[a]; k++) { if (ci2[k] === h.pip) h.rPip = am2[k]; if (ci2[k] === h.dip) h.rDip = am2[k]; }
      }
      d2.delete();
    }
    for (let j = 0; j < m.njnt; j++) {
      const nm = mj.mj_id2name(m, mj.mjtObj.mjOBJ_JOINT.value, j) ?? '';
      if (!/^(mcp[2-5]_(flexion|abduction)_r|pm[2-5]_flexion(_r)?|md[2-5]_flexion(_r)?|cmc[45]?_flexion(_r)?|cmc_abduction|mp_flexion_r|ip_flexion_r)$/.test(nm)) continue;
      this.endRange.push({ q: m.jnt_qposadr[j], dof: m.jnt_dofadr[j], lo: m.jnt_range[2 * j], hi: m.jnt_range[2 * j + 1] });
    }
    // juncturae: the bands lie on the dorsum of the hand, so their stretch is the difference of the
    // tendons' excursions at the FINGER joints only, measured from the relaxed-hand cascade
    const R = SIM.pianist.fingerJointRest.v;
    const fj = (dg: number) => [[`mcp${dg}_flexion_r`, R.mcp], [pipN(dg), R.pip], [dipN(dg), R.dip]] as [string, number][];
    const digitOf: Record<string, number> = { EDC3: 3, EDC4: 4, EDC5: 5 };
    for (const nm of ['EDC3', 'EDC5']) {
      const k = this.muscles.findIndex((x) => x.name === nm), four = this.muscles.findIndex((x) => x.name === 'EDC4');
      if (k < 0 || four < 0) continue;
      const mk = (dg: number) => fj(dg).map(([jn, rest]) => ({ q: jq(jn), dof: jd(jn), rest, r: 0 }));
      this.junc.push({ k, four, jk: mk(digitOf[nm]), j4: mk(4) });
    }
    if (this.junc.length) {
      // reference moment arms at the relaxed cascade (scratch data), hood-scaled at the IP joints
      const d2 = new mj.MjData(m);
      for (const jn of this.junc) for (const jj of [...jn.jk, ...jn.j4]) d2.qpos[jj.q] = jj.rest;
      mj.mj_fwdPosition(m, d2);
      const ra2 = d2.moment_rowadr, rn2 = d2.moment_rownnz, ci2 = d2.moment_colind, am2 = d2.actuator_moment;
      const [cpR, cdR] = MuscleSystem.hoodFactors(R.mcp);
      for (const jn of this.junc) for (const [mi, js] of [[jn.k, jn.jk], [jn.four, jn.j4]] as [number, { dof: number; r: number }[]][]) {
        const a = this.muscles[mi].act, h = this.hood.get(mi);
        for (const jj of js) for (let q = ra2[a]; q < ra2[a] + rn2[a]; q++) if (ci2[q] === jj.dof) jj.r = am2[q] * (h && jj.dof === h.pip ? cpR : h && jj.dof === h.dip ? cdR : 1);
      }
      d2.delete();
    }
    this.equilibrate();
    core.preStep.push(() => this.apply());
  }

  /** Hood transmission to the PIP and DIP for the current MCP flexion. */
  static hoodFactors(mcp: number): [number, number] {
    const H = SIM.muscles.extensorHood.v;
    const s = Math.sin(Math.min(Math.PI / 2, Math.max(0, mcp)));
    return [H.pip0 + H.pip1 * s, H.dip0 + H.dip1 * s];
  }
  /** d(hood factors)/d(MCP angle) */
  static hoodFactorSlopes(mcp: number): [number, number] {
    const H = SIM.muscles.extensorHood.v;
    const c = mcp > 0 && mcp < Math.PI / 2 ? Math.cos(mcp) : 0;
    return [H.pip1 * c, H.dip1 * c];
  }

  /** Moment-arm row of muscle i (MuJoCo convention dL/dq, generalised force = row·(−F)), hood applied. */
  momentRow(i: number): { cols: number[]; vals: number[] } {
    const { data: d } = this.core;
    // (MuJoCo array getters build a new view per access: read each array once)
    const ci = d.moment_colind, am = d.actuator_moment;
    const a = this.muscles[i].act, adr = d.moment_rowadr[a], nnz = d.moment_rownnz[a];
    const cols: number[] = [], vals: number[] = [];
    const h = this.hood.get(i);
    const qp = d.qpos;
    const [cp, cd] = h ? MuscleSystem.hoodFactors(qp[h.mcpQ]) : [1, 1];
    for (let k = adr; k < adr + nnz; k++) {
      const c = ci[k];
      cols.push(c);
      vals.push(h && c === h.pip ? am[k] - (1 - cp) * h.rPip : h && c === h.dip ? am[k] - (1 - cd) * h.rDip : am[k]);
    }
    if (h) {
      // the hood factors depend on the MCP angle, so the effective length (updateEffLength) changes
      // with MCP through them too: add that derivative to the MCP moment arm, so that the applied
      // generalised force is exactly −F·∂L_eff/∂q (power-consistent; Stage B energy audit)
      const H = SIM.muscles.extensorHood.v;
      const [sp, sd] = MuscleSystem.hoodFactorSlopes(qp[h.mcpQ]);
      const extra = sp * h.rPip * (qp[h.pipQ] - H.pipRef) + sd * h.rDip * (qp[h.dipQ] - H.dipRef);
      if (extra !== 0) { const k = cols.indexOf(h.mcp); if (k >= 0) vals[k] += extra; else { cols.push(h.mcp); vals.push(extra); } }
    }
    // intrinsic tension carried by the lateral bands to the terminal tendon: DIP extension
    const lb = this.lateralBand.get(i);
    if (lb) { const c = cols.indexOf(lb.dip); if (c >= 0) vals[c] += lb.r; else { cols.push(lb.dip); vals.push(lb.r); } }
    return { cols, vals };
  }

  /** Effective musculotendon length: the hood takes up part of the IP excursion of the extensors. */
  updateEffLength() {
    const { data: d } = this.core;
    const H = SIM.muscles.extensorHood.v;
    const tl = d.ten_length, tv = d.ten_velocity, qpos = d.qpos, ci = d.moment_colind, am = d.actuator_moment, ra = d.moment_rowadr, rn = d.moment_rownnz;
    // (lengths as computed by MuJoCo; extrapolating them by the tendon velocity was tried and is
    //  violently unstable under strong random co-activation)
    void tv;
    this.muscles.forEach((mu, i) => {
      let L = tl[mu.tendon];
      const h = this.hood.get(i);
      if (h) {
        const [cp, cd] = MuscleSystem.hoodFactors(qpos[h.mcpQ]);
        L -= (1 - cp) * h.rPip * (qpos[h.pipQ] - H.pipRef) + (1 - cd) * h.rDip * (qpos[h.dipQ] - H.dipRef);
      }
      this.effLength[i] = L;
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
      if (!this.hood.has(i)) { ctrl[mu.act] = -F; continue; }
      // extensor hood: generalised force with the hood-scaled moment arms
      ctrl[mu.act] = 0;
      const row = this.momentRow(i);
      row.cols.forEach((c, k) => { qfrc[c] -= row.vals[k] * F; byMuscle[c] -= row.vals[k] * F; this.armDofs.push(c); });
    }
    // lateral bands: share of each intrinsic muscle's tension extends the DIP via the terminal tendon
    if (this.enabled) {
      const af = data.actuator_force;
      for (const [i, lb] of this.lateralBand) {
        const F = Math.max(0, -af[this.muscles[i].act]);
        if (F > 0) { qfrc[lb.dip] -= lb.r * F; byMuscle[lb.dip] -= lb.r * F; this.armDofs.push(lb.dip); }
      }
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
    // juncturae tendinum: E = ½k(Δe − slack)², Δe = excursion difference; tension +F on the more
    // lengthened tendon, −F (relief) on the other
    const kJ = SIM.muscles.juncturaeStiffness.v, slack = SIM.muscles.juncturaeSlack.v;
    const stretch = this.juncturaeStretch();
    this.junc.forEach((j, q) => {
      const de = stretch[q];
      const s = Math.abs(de) > slack ? de - Math.sign(de) * slack : 0;
      const F = kJ * s;
      this.juncturae[q] = F;
      // a spring between the two tendons: +F on tendon k, −F (relief) on EDC4, at the finger joints
      // through the constant reference moment arms, i.e. exactly τ = −∂E/∂q with E = ½k·s² (the bands
      // lie distal to the wrist). APPROXIMATION: the relief is not capped at the relieved tendon's
      // tension (a cap breaks the equal-and-opposite pair and the energy balance); how far it exceeds
      // that tension is recorded in juncturaeExcessRelief (Stage B review)
      const Fk = this.muscles[j.k].hill!.F, F4 = this.muscles[j.four].hill!.F;
      this.juncturaeExcessRelief[q] = F >= 0 ? Math.max(0, F - F4) : Math.max(0, -F - Fk);
      for (const [js, add] of [[j.jk, F], [j.j4, -F]] as [{ dof: number; r: number }[], number][]) {
        for (const jj of js) { qfrc[jj.dof] -= jj.r * add; byTissue[jj.dof] -= jj.r * add; this.armDofs.push(jj.dof); }
      }
    });
  }

  /** Juncturae band stretch per band (m): difference of the finger-joint excursions of the two
   *  tendons from the relaxed cascade (hood-scaled moment arms × angle). */
  juncturaeStretch(): number[] {
    const qp = this.core.data.qpos;
    const exc = (js: { q: number; rest: number; r: number }[]) => js.reduce((e, jj) => e + jj.r * (qp[jj.q] - jj.rest), 0);
    return this.junc.map((j) => exc(j.jk) - exc(j.j4));
  }
  /** ∂s/∂q · δq for band k (the gradient the applied force uses), δq by dof */
  juncturaeGradientDot(k: number, dq: Map<number, number>): number {
    const j = this.junc[k];
    return j.jk.reduce((a, jj) => a + jj.r * (dq.get(jj.dof) ?? 0), 0) - j.j4.reduce((a, jj) => a + jj.r * (dq.get(jj.dof) ?? 0), 0);
  }
  /** finger dofs the juncturae act on */
  juncturaeDofs(): number[] { return this.junc.flatMap((j) => [...j.jk, ...j.j4].map((jj) => jj.dof)); }
  /** the juncturae bands' tendon pairs (muscle indices) */
  get juncturaePairs(): { k: number; four: number }[] { return this.junc.map((j) => ({ k: j.k, four: j.four })); }
  /** terminal-tendon (lateral band) DIP lever of intrinsic muscle i (m), 0 if none */
  lateralBandLever(i: number): { dip: number; r: number } | null { return this.lateralBand.get(i) ?? null; }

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
