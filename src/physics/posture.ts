/**
 * "Hold posture" tool: computes muscle excitations that hold (or move toward) a target posture by
 * static optimisation, a light version of computed muscle control:
 *   1. desired joint accelerations from a critically damped PD toward the target angles
 *   2. required generalised forces by MuJoCo inverse dynamics (gravity, inertia, passive joint
 *      forces, contacts and constraint forces included)
 *   3. muscle excitations a ∈ [0, 1] minimising  Σ w_d (Σ_i R_di (g_i a_i + b_i) − τ_d)² + λ Σ a_i²
 *      where R = moment arms, g_i = force per unit activation at the muscle's current length and
 *      velocity, b_i = passive force — solved by projected Gauss–Seidel.
 * It is a posture TOOL (the body's postural tone), never an autonomous player: it only ever
 * tracks target angles it is given.
 */
import type { SimCore } from './sim-core';
import type { Arm } from './arm';
import type { MuscleSystem } from './muscles';
import { SIM } from '../../config/sim.config';

export class HoldPosture {
  active = false;
  target: Record<string, number> = {};
  /** control period in physics steps */
  every = 5;
  private tick = 0;
  /** arm dofs (all hinge joints of the arm chain incl. coupled girdle joints) */
  private dofs: number[] = [];
  private w: number[] = [];
  private omega: number[] = [];
  lastResidual = 0;
  /** freeze: keep the last computed excitations without re-optimising (for functional tests) */
  frozen = false;
  /** scales the effort penalty (higher → lower co-contraction) */
  lambda = 2e-3;
  debug: ((s: string) => void) | null = null;
  debugMuscle = '';
  debugDofs: RegExp | null = null;
  pgsIters = 80;

  constructor(public core: SimCore, public arm: Arm, public muscles: MuscleSystem) {
    const m = core.model, mj = core.mj;
    const first = core.id('body', 'clavicle_r');
    for (let j = 0; j < m.njnt; j++) {
      // joints of bodies in the arm subtree
      let b = m.jnt_bodyid[j], inArm = false;
      while (b > 0) { if (b === first) { inArm = true; break; } b = m.body_parentid[b]; }
      if (!inArm) continue;
      const name = mj.mj_id2name(m, mj.mjtObj.mjOBJ_JOINT.value, j);
      const pose = arm.byName.get(name);
      this.dofs.push(m.jnt_dofadr[j]);
      // independent joints carry the posture; coupled girdle joints only lightly
      // 4th/5th CMC joints are held by their ligaments (passive stiffness), not by the muscles
      const ligamentous = /^cmc[45]_/.test(name);
      this.w.push(ligamentous ? 0.05 : pose ? (pose.group === 'finger' || pose.group === 'thumb' ? 4 : 1) : 0.05);
      this.omega.push(pose ? (pose.group === 'shoulder' ? 12 : pose.group === 'elbow' ? 16 : pose.group === 'wrist' ? 22 : 30) : 0);
    }
    for (let e = 0; e < m.neq; e++) {
      if (!(mj.mj_id2name(m, mj.mjtObj.mjOBJ_EQUALITY.value, e) ?? '').startsWith('dip_pip')) continue;
      this.softEq.set(e, { md: m.jnt_dofadr[m.eq_obj1id[e]], pm: m.jnt_dofadr[m.eq_obj2id[e]], c: m.eq_data[mj.mjNEQDATA * e + 1] });
    }
    core.preStep.unshift(() => this.update());
  }
  private softEq = new Map<number, { md: number; pm: number; c: number }>();

  setTarget(q: Record<string, number>) { this.target = { ...q }; this.integ.clear(); }
  /** joints the tool lets go of (e.g. those moved by manually excited muscles): no target, no weight */
  released = new Set<string>();
  setReleased(names: Iterable<string>) { this.released = new Set(names); for (const dof of this.dofs) this.integ.delete(dof); }
  private integ = new Map<number, number>();

  /** Effective inertia felt at a dof (MuJoCo's inverse weight at the reference pose). */
  private inertia(dof: number): number {
    return 1 / Math.max(1e-9, this.core.model.dof_invweight0[dof]);
  }

  /**
   * Starts the hold from rest without a transient: solves for the static excitations at the current
   * posture and puts every muscle's activation (and elastic-tendon fibre) straight into that state.
   */
  prime(iters = 6) {
    const { core, muscles } = this;
    const { model: m, data: d, mj } = core;
    for (let i = 0; i < m.nv; i++) d.qvel[i] = 0;
    mj.mj_forward(m, d);
    for (let it = 0; it < iters; it++) {
      this.solve();
      muscles.muscles.forEach((mu, i) => {
        const u = Math.min(1, Math.max(0, muscles.manual[i] + muscles.hold[i]));
        if (mu.kind === 'native') d.act[m.actuator_actadr[mu.act]] = u;
        else mu.hill!.a = Math.max(0.005, u);
      });
      muscles.equilibrate();
      muscles.apply();
      mj.mj_forward(m, d);
    }
    this.active = true; this.wasActive = true; this.tick = 1;
  }

  private wasActive = false;
  private update() {
    if (!this.active) {
      if (this.wasActive) { this.muscles.hold.fill(0); this.muscles.holdGain.fill(NaN); this.wasActive = false; }
      return;
    }
    this.wasActive = true;
    if (this.frozen) return;
    if (this.tick++ % this.every !== 0) return;
    this.solve();
  }

  solve() {
    const { core, arm, muscles } = this;
    const { model: m, data: d, mj } = core;
    const nv = m.nv;
    // 1–2. gravity/inertia by inverse dynamics (zero acceleration) plus a posture-holding joint
    //      impedance K(q* − q) − B q̇ (K of the order of measured voluntary joint stiffness)
    const qacc = new Float64Array(nv);
    const imp = new Float64Array(nv);
    const K = SIM.muscles.holdStiffness.v, zeta = SIM.muscles.holdDampingRatio.v;
    this.dofs.forEach((dof) => {
      const jid = m.dof_jntid[dof];
      const pose = arm.byName.get(mj.mj_id2name(m, mj.mjtObj.mjOBJ_JOINT.value, jid));
      if (!pose) return;
      const tgt = this.target[pose.name];
      if (tgt === undefined || /^cmc[45]_/.test(pose.name) || this.released.has(pose.name)) return;
      const k = K[pose.group] ?? 1;
      const I = this.inertia(dof);
      const e = tgt - d.qpos[m.jnt_qposadr[jid]];
      // slow integral action removes the steady-state error left by model mismatch (anti-windup clamp)
      const ki = k * SIM.muscles.holdIntegralRate.v, lim = 0.5 * k; // ≤ the torque of 0.5 rad error
      const prev = this.integ.get(dof) ?? 0;
      const it = Math.max(-lim / Math.max(ki, 1e-9), Math.min(lim / Math.max(ki, 1e-9), prev + e * this.every * core.dt));
      this.integ.set(dof, it);
      imp[dof] = k * e + ki * it - 2 * zeta * Math.sqrt(k * I) * d.qvel[dof];
    });
    // coupled (dependent) joints must accelerate consistently with their equality constraints,
    // otherwise inverse dynamics would demand huge constraint forces
    for (const c of arm.couplings) {
      const di = m.jnt_dofadr[c.indep], dd = m.jnt_dofadr[c.dep];
      const x = d.qpos[m.jnt_qposadr[c.indep]], xd = d.qvel[di];
      const d1 = c.coef[1] + 2 * c.coef[2] * x + 3 * c.coef[3] * x * x + 4 * c.coef[4] * x ** 3;
      const d2 = 2 * c.coef[2] + 6 * c.coef[3] * x + 12 * c.coef[4] * x * x;
      qacc[dd] = d1 * qacc[di] + d2 * xd * xd;
    }
    // required generalised forces: M·q̈ + bias − passive (recursive Newton–Euler). Constraint forces
    // are deliberately left out: the stiff girdle couplings are handled by projection below, and
    // external contact loads are absorbed by the PD feedback.
    const out = new mj.DoubleBuffer(nv);
    const saveQacc = Float64Array.from(d.qacc);
    for (let i = 0; i < nv; i++) d.qacc[i] = qacc[i];
    mj.mj_rne(m, d, 1, out);
    for (let i = 0; i < nv; i++) d.qacc[i] = saveQacc[i];
    const rne = out.GetView() as Float64Array;
    const tauFull = new Float64Array(nv);
    for (let i = 0; i < nv; i++) tauFull[i] = rne[i] - d.qfrc_passive[i] + imp[i];
    out.delete();
    // the soft DIP–PIP couplings (oblique retinacular ligament) are tissue forces the muscles feel:
    // joint equality md = c·pm, row Jacobian [md: 1, pm: −c]
    const EQ = mj.mjtConstraint.mjCNSTR_EQUALITY.value;
    for (let r0 = 0; r0 < d.nefc; r0++) {
      if (d.efc_type[r0] !== EQ) continue;
      const e = this.softEq.get(d.efc_id[r0]);
      if (!e) continue;
      const fe = d.efc_force[r0];
      tauFull[e.md] -= fe; tauFull[e.pm] += e.c * fe;
    }
    // gains/biases of native muscles: force with activation 1 and 0 (MuJoCo muscle = gain·act + bias)
    const N = muscles.muscles.length;
    const g = new Float64Array(N), b = new Float64Array(N);
    const actSave = Float64Array.from(d.act);
    for (const mu of muscles.muscles) if (mu.kind === 'native') d.act[m.actuator_actadr[mu.act]] = 1;
    mj.mj_fwdActuation(m, d);
    const f1 = Float64Array.from(d.actuator_force);
    for (const mu of muscles.muscles) if (mu.kind === 'native') d.act[m.actuator_actadr[mu.act]] = 0;
    mj.mj_fwdActuation(m, d);
    const f0 = Float64Array.from(d.actuator_force);
    for (let i = 0; i < actSave.length; i++) d.act[i] = actSave[i];
    mj.mj_fwdActuation(m, d); // restore actuator forces of the current state (debug readers)
    muscles.muscles.forEach((mu, i) => {
      if (mu.kind === 'native') { g[i] = f1[mu.act] - f0[mu.act]; b[i] = f0[mu.act]; }
      else { g[i] = -mu.hill!.activeGain(); b[i] = -mu.hill!.passiveForce(); }
    });
    // juncturae band forces act on the EDC tendons like passive forces
    for (const [q, nm] of [[0, 'EDC3'], [1, 'EDC5']] as [number, string][]) {
      const k = muscles.muscles.findIndex((mu) => mu.name === nm), four = muscles.muscles.findIndex((mu) => mu.name === 'EDC4');
      if (k >= 0 && four >= 0) { b[k] -= muscles.juncturae[q]; b[four] += muscles.juncturae[q]; }
    }
    // Independent dofs only: a coupled (dependent) girdle dof contributes to its driver through
    // dq_dep/dq_ind (virtual work), both for the required torque and for every muscle's moment arm.
    const indep = this.dofs.filter((dof) => !arm.couplings.some((c) => m.jnt_dofadr[c.dep] === dof));
    const D = indep.length;
    const col = new Map<number, number>(); indep.forEach((dof, k) => col.set(dof, k));
    const chain = new Map<number, { to: number; dq: number }>();
    for (const c of arm.couplings) {
      const x = d.qpos[m.jnt_qposadr[c.indep]];
      chain.set(m.jnt_dofadr[c.dep], { to: m.jnt_dofadr[c.indep], dq: c.coef[1] + 2 * c.coef[2] * x + 3 * c.coef[3] * x * x + 4 * c.coef[4] * x ** 3 });
    }
    const project = (dof: number, v: number, acc: Float64Array) => {
      const k = col.get(dof);
      if (k !== undefined) { acc[k] += v; return; }
      const ch = chain.get(dof);
      if (ch) { const k2 = col.get(ch.to); if (k2 !== undefined) acc[k2] += ch.dq * v; }
    };
    const tau = new Float64Array(D);
    for (const dof of this.dofs) project(dof, tauFull[dof], tau);
    const R: Float64Array[] = muscles.muscles.map(() => new Float64Array(D));
    muscles.muscles.forEach((_, i) => {
      const row = muscles.momentRow(i);
      row.cols.forEach((c, k) => project(c, row.vals[k], R[i]));
    });
    const wIndep = indep.map((dof) => (this.released.has(mj.mj_id2name(m, mj.mjtObj.mjOBJ_JOINT.value, m.dof_jntid[dof])) ? 0 : this.w[this.dofs.indexOf(dof)]));
    // A_di = R_di g_i ; r_d = τ_d − Σ_i R_di b_i
    const r = new Float64Array(D);
    for (let k = 0; k < D; k++) { let sum = tau[k]; for (let i = 0; i < N; i++) sum -= R[i][k] * b[i]; r[k] = sum; }
    // normal equations H a = f with H = Aᵀ W A + λ I
    const H = Array.from({ length: N }, () => new Float64Array(N));
    const f = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      for (let k = 0; k < D; k++) { const ai = R[i][k] * g[i]; if (ai === 0) continue; f[i] += wIndep[k] * ai * r[k]; }
      for (let j = i; j < N; j++) {
        let s = 0;
        for (let k = 0; k < D; k++) { const ai = R[i][k] * g[i]; if (ai === 0) continue; s += wIndep[k] * ai * R[j][k] * g[j]; }
        H[i][j] = H[j][i] = s;
      }
      H[i][i] += this.lambda;
    }
    if (this.debugMuscle) {
      const i = muscles.muscles.findIndex((mu) => mu.name === this.debugMuscle);
      const nz = Array.from(R[i]).map((v, k) => [mj.mj_id2name(m, mj.mjtObj.mjOBJ_JOINT.value, m.dof_jntid[indep[k]]), v] as [string, number]).filter((x) => x[1] !== 0);
      console.log(`[opt] ${this.debugMuscle}: g ${g[i].toFixed(2)} b ${b[i].toFixed(2)} f ${f[i].toExponential(2)} H_ii ${H[i][i].toExponential(2)} R: ${nz.map(([n, v]) => `${n}=${(v * 1000).toFixed(2)}mm`).join(' ')} | r: ${nz.map(([n]) => { const k = indep.findIndex((dof) => mj.mj_id2name(m, mj.mjtObj.mjOBJ_JOINT.value, m.dof_jntid[dof]) === n); return `${n}=${r[k].toFixed(3)}(w${wIndep[k]})`; }).join(' ')}`);
    }
    // projected Gauss–Seidel, warm-started from the previous solution
    const a = Float64Array.from(muscles.hold);
    for (let it = 0; it < this.pgsIters; it++) {
      for (let i = 0; i < N; i++) {
        let s = f[i];
        for (let j = 0; j < N; j++) if (j !== i) s -= H[i][j] * a[j];
        a[i] = Math.min(1, Math.max(0, s / H[i][i]));
      }
    }
    muscles.hold.set(a);
    // elastic-tendon muscles track the force the solution asks for (activation/tendon lag feedback)
    muscles.muscles.forEach((mu, i) => { muscles.holdGain[i] = mu.kind === 'compliant' ? -g[i] : NaN; });
    // residual (N·m, weighted rms) for diagnostics
    let res = 0;
    for (let k = 0; k < D; k++) { let s = -r[k]; for (let i = 0; i < N; i++) s += R[i][k] * g[i] * a[i]; res += wIndep[k] * s * s; }
    this.lastResidual = Math.sqrt(res / D);
    if (this.debugDofs) {
      const act = new Float64Array(D); for (const dof of this.dofs) project(dof, d.qfrc_actuator[dof] + d.qfrc_applied[dof], act);
      console.log('[hold] ' + indep.map((dof, k) => [mj.mj_id2name(m, mj.mjtObj.mjOBJ_JOINT.value, m.dof_jntid[dof]) as string, k] as [string, number]).filter(([n]) => this.debugDofs!.test(n)).map(([n, k]) => {
        let pred = 0; for (let i = 0; i < N; i++) pred += R[i][k] * (g[i] * a[i] + b[i]);
        return `${n.replace('_flexion_r', '')}: need ${tau[k].toFixed(3)} pred ${pred.toFixed(3)} actual ${act[k].toFixed(3)}`;
      }).join(' | '));
    }
    if (this.debug) {
      const rows = indep.map((dof, k) => [mj.mj_id2name(m, mj.mjtObj.mjOBJ_JOINT.value, m.dof_jntid[dof]), tau[k], r[k]] as [string, number, number]).sort((x, y) => Math.abs(y[1]) - Math.abs(x[1])).slice(0, 6);
      this.debug(rows.map(([n, t, rr]) => `${n}: tau ${t.toFixed(2)} r ${rr.toFixed(2)}`).join(' | ') + ` | ncon ${d.ncon}`);
    }
    void arm;
  }
}
