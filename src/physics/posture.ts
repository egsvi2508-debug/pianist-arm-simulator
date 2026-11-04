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

/**
 * Projected Gauss–Seidel for the box QP on a CSR matrix (off-diagonal entries only), warm-started;
 * stops early once no activation changes by more than `tol` in a sweep.
 */
function pgs(rowPtr: Int32Array, colIdx: Int32Array, val: Float64Array, diag: Float64Array, f: Float64Array, a: Float64Array, iters: number, cap: Float64Array, tol = 1e-7) {
  const N = f.length;
  for (let it = 0; it < iters; it++) {
    let change = 0;
    for (let i = 0; i < N; i++) {
      let s = f[i];
      for (let q = rowPtr[i], e = rowPtr[i + 1]; q < e; q++) s -= val[q] * a[colIdx[q]];
      let v = s / diag[i];
      v = v < 1e-9 ? 0 : v > cap[i] ? cap[i] : v; // (flushing tiny values avoids slow denormals)
      const dv = v - a[i];
      if (dv > change) change = dv; else if (-dv > change) change = -dv;
      a[i] = v;
    }
    if (change < tol) break;
  }
}

export class HoldPosture {
  active = false;
  target: Record<string, number> = {};
  /** control period in physics steps (set from the timestep: 10 ms, i.e. 100 Hz) */
  every = 10;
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
  debugDofs: RegExp | null = null;
  pgsIters = 40;
  /** per-group multipliers of the holding stiffness (a player 'sets' wrist and forearm before a stroke) */
  stiffen: Record<string, number> = {};
  /** activation-lag compensation (s): 0 = excitation set to the solved activation (original tool);
   *  > 0 = every step the excitation inverts the first-order activation dynamics so the activation
   *  approaches the solved value with this time constant (computed-muscle-control style) */
  activationLookahead = SIM.muscles.holdActivationLag.v;
  /** muscles whose activation the compensation drives (default: MuJoCo-native; elastic-tendon muscles track force) */
  compensate: ((i: number) => boolean) | null = (i) => this.muscles.muscles[i].kind === 'native';
  /** fingertip forces the hold also produces (N, world frame, force the fingertip exerts), by site id:
   *  joint torques Jᵀ·F are added to the requirement (e.g. resting on keys with a set force) */
  tipForces = new Map<number, [number, number, number]>();
  /** solved hold activations (the optimiser's output, before lag compensation) */
  private desired: Float64Array | null = null;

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
    this.every = Math.max(1, Math.round(SIM.muscles.holdControlPeriod.v / core.dt));
    core.preStep.unshift(() => this.update());
  }
  private softEq = new Map<number, { md: number; pm: number; c: number }>();

  setTarget(q: Record<string, number>) { this.target = { ...q }; this.integ.clear(); this.anchor = null; }
  /** static holding solution at a fixed target (set by prime(…, anchored)); the effort penalty then
   *  measures the distance from it, λ‖a − a_static‖², instead of from zero */
  private anchor: Float64Array | null = null;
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
   * `anchored`: the static solution is computed with the effort penalty scaled by `anchorScale`
   * (nearly exact torque balance) and kept as the anchor of the effort penalty for this target, so
   * holding the target exactly costs nothing and feedback only adds corrections (the plain effort
   * penalty pulls every solution toward zero activation and leaves a small unmet torque that the
   * light fingers turn into a start-up transient).
   */
  prime(iters = 6, anchored = false, anchorScale = SIM.muscles.holdAnchorLambdaScale.v) {
    const { core, muscles } = this;
    const { model: m, data: d, mj } = core;
    for (let i = 0; i < m.nv; i++) d.qvel[i] = 0;
    mj.mj_forward(m, d);
    this.anchor = null;
    const lambda = this.lambda, pgsIters = this.pgsIters;
    if (anchored) { this.lambda = lambda * anchorScale; this.pgsIters = Math.max(pgsIters, 400); }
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
    if (anchored) { this.lambda = lambda; this.pgsIters = pgsIters; this.anchor = Float64Array.from(this.desired ?? muscles.hold); }
    this.active = true; this.wasActive = true; this.tick = 1;
  }

  private wasActive = false;
  private update() {
    if (!this.active) {
      if (this.wasActive) { this.muscles.hold.fill(0); this.muscles.holdGain.fill(NaN); this.desired = null; this.wasActive = false; }
      return;
    }
    this.wasActive = true;
    if (this.frozen) return;
    if (this.tick++ % this.every === 0) this.solve();
    if (this.activationLookahead > 0) this.compensateLag();
  }

  /** Excitation that makes each muscle's activation approach (manual + solved hold) with time constant T. */
  private compensateLag() {
    const { muscles } = this, a = muscles.activations(), want = this.desired;
    if (!want) return;
    const T = this.activationLookahead, M = SIM.muscles;
    for (let i = 0; i < want.length; i++) {
      if (this.compensate && !this.compensate(i)) { muscles.hold[i] = want[i]; continue; }
      const target = Math.min(1, muscles.manualEffective(i) + want[i]), ai = a[i];
      const tau = target > ai ? M.activationTime.v * (0.5 + 1.5 * ai) : M.deactivationTime.v / (0.5 + 1.5 * ai);
      const u = Math.min(1, Math.max(0, ai + (target - ai) * tau / T));
      muscles.hold[i] = u - muscles.manualEffective(i);
    }
  }

  // ------------------------------------------------------------------ precomputed structure
  private prep: {
    nv: number; dofName: string[]; dofPose: (ReturnType<Arm['byName']['get']>)[]; dofQ: Int32Array; dofI: Float64Array;
    col: Int32Array; indep: number[]; chainTo: Int32Array; chainCoup: (Arm['couplings'][number] | null)[];
    nativeActAdr: Int32Array; edc: [number, number, number];
  } | null = null;
  private bufs: { qacc: Float64Array; tauFull: Float64Array; out: { GetView(): Float64Array; delete(): void }; jac?: { GetView(): Float64Array; delete(): void } } | null = null;

  private prepare() {
    const { core, arm, muscles } = this;
    const { model: m, mj } = core;
    const nv = m.nv;
    const dofName = this.dofs.map((dof) => mj.mj_id2name(m, mj.mjtObj.mjOBJ_JOINT.value, m.dof_jntid[dof]) ?? '');
    const jq = m.jnt_qposadr, dj = m.dof_jntid;
    const col = new Int32Array(nv).fill(-1);
    const depDofs = new Set(arm.couplings.map((c) => m.jnt_dofadr[c.dep]));
    const indep = this.dofs.filter((dof) => !depDofs.has(dof));
    indep.forEach((dof, k) => { col[dof] = k; });
    const chainTo = new Int32Array(nv).fill(-1);
    const chainCoup: (Arm['couplings'][number] | null)[] = new Array(nv).fill(null);
    for (const c of arm.couplings) { const dd = m.jnt_dofadr[c.dep]; chainTo[dd] = col[m.jnt_dofadr[c.indep]]; chainCoup[dd] = c; }
    const aa = m.actuator_actadr;
    const find = (n: string) => muscles.muscles.findIndex((mu) => mu.name === n);
    this.prep = {
      nv, dofName, dofPose: dofName.map((n) => arm.byName.get(n)),
      dofQ: Int32Array.from(this.dofs.map((dof) => jq[dj[dof]])),
      dofI: Float64Array.from(this.dofs.map((dof) => this.inertia(dof))),
      col, indep, chainTo, chainCoup,
      nativeActAdr: Int32Array.from(muscles.muscles.map((mu) => (mu.kind === 'native' ? aa[mu.act] : -1))),
      edc: [find('EDC3'), find('EDC5'), find('EDC4')],
    };
    this.bufs = { qacc: new Float64Array(nv), tauFull: new Float64Array(nv), out: new mj.DoubleBuffer(nv) };
  }

  solve() {
    if (!this.prep) this.prepare();
    const P = this.prep!, B = this.bufs!;
    const { core, arm, muscles } = this;
    const { model: m, data: d, mj } = core;
    const nv = P.nv;
    // MuJoCo array getters build a new view per access: read every array once
    const qpos = d.qpos, qvel = d.qvel;
    // 1–2. gravity/inertia by inverse dynamics (zero acceleration) plus a posture-holding joint
    //      impedance K(q* − q) − B q̇ (K of the order of measured voluntary joint stiffness)
    const qacc = B.qacc.fill(0), tauFull = B.tauFull;
    const K = SIM.muscles.holdStiffness.v, zeta = SIM.muscles.holdDampingRatio.v, kiRate = SIM.muscles.holdIntegralRate.v;
    const imp = new Float64Array(nv);
    for (let n = 0; n < this.dofs.length; n++) {
      const pose = P.dofPose[n];
      if (!pose) continue;
      const tgt = this.target[pose.name];
      if (tgt === undefined || /^cmc[45]_/.test(pose.name) || this.released.has(pose.name)) continue;
      const dof = this.dofs[n];
      const k = (K[pose.group] ?? 1) * (this.stiffen[pose.group] ?? 1);
      const e = tgt - qpos[P.dofQ[n]];
      // slow integral action removes the steady-state error left by model mismatch (anti-windup clamp)
      const ki = k * kiRate, lim = 0.5 * k; // ≤ the torque of 0.5 rad error
      const prev = this.integ.get(dof) ?? 0;
      const it = Math.max(-lim / Math.max(ki, 1e-9), Math.min(lim / Math.max(ki, 1e-9), prev + e * this.every * core.dt));
      this.integ.set(dof, it);
      imp[dof] = k * e + ki * it - 2 * zeta * Math.sqrt(k * P.dofI[n]) * qvel[dof];
    }
    // coupled (dependent) joints must accelerate consistently with their equality constraints,
    // otherwise inverse dynamics would demand huge constraint forces
    const jq = m.jnt_qposadr, jd = m.jnt_dofadr;
    for (const c of arm.couplings) {
      const di = jd[c.indep], dd = jd[c.dep];
      const x = qpos[jq[c.indep]], xd = qvel[di];
      const d1 = c.coef[1] + 2 * c.coef[2] * x + 3 * c.coef[3] * x * x + 4 * c.coef[4] * x ** 3;
      const d2 = 2 * c.coef[2] + 6 * c.coef[3] * x + 12 * c.coef[4] * x * x;
      qacc[dd] = d1 * qacc[di] + d2 * xd * xd;
    }
    // required generalised forces: M·q̈ + bias − passive (recursive Newton–Euler). Constraint forces
    // are deliberately left out: the stiff girdle couplings are handled by projection below, and
    // external contact loads are absorbed by the PD feedback.
    const dqacc = d.qacc;
    const saveQacc = Float64Array.from(dqacc);
    dqacc.set(qacc);
    mj.mj_rne(m, d, 1, B.out);
    dqacc.set(saveQacc);
    const rne = B.out.GetView(), qp = d.qfrc_passive;
    for (let i = 0; i < nv; i++) tauFull[i] = rne[i] - qp[i] + imp[i];
    // prescribed fingertip forces: the muscles produce the joint torques that push with F at the site
    if (this.tipForces.size) {
      const J = B.jac ?? (B.jac = new mj.DoubleBuffer(3 * nv));
      for (const [site, F] of this.tipForces) {
        mj.mj_jacSite(m, d, J, null, site);
        const jv = J.GetView();
        for (let i = 0; i < nv; i++) tauFull[i] += jv[i] * F[0] + jv[nv + i] * F[1] + jv[2 * nv + i] * F[2];
      }
    }
    // the soft DIP–PIP couplings (oblique retinacular ligament) are tissue forces the muscles feel:
    // joint equality md = c·pm, row Jacobian [md: 1, pm: −c]
    const EQ = mj.mjtConstraint.mjCNSTR_EQUALITY.value;
    const et = d.efc_type, ei = d.efc_id, ef = d.efc_force, nefc = d.nefc;
    for (let r0 = 0; r0 < nefc; r0++) {
      if (et[r0] !== EQ) continue;
      const e = this.softEq.get(ei[r0]);
      if (!e) continue;
      tauFull[e.md] -= ef[r0]; tauFull[e.pm] += e.c * ef[r0];
    }
    // gains/biases of native muscles: force with activation 1 and 0 (MuJoCo muscle = gain·act + bias)
    const N = muscles.muscles.length;
    const g = new Float64Array(N), b = new Float64Array(N);
    const act = d.act;
    const actSave = Float64Array.from(act);
    for (let i = 0; i < N; i++) if (P.nativeActAdr[i] >= 0) act[P.nativeActAdr[i]] = 1;
    mj.mj_fwdActuation(m, d);
    const f1 = Float64Array.from(d.actuator_force);
    for (let i = 0; i < N; i++) if (P.nativeActAdr[i] >= 0) act[P.nativeActAdr[i]] = 0;
    mj.mj_fwdActuation(m, d);
    const f0 = Float64Array.from(d.actuator_force);
    act.set(actSave);
    mj.mj_fwdActuation(m, d); // restore actuator forces of the current state
    for (let i = 0; i < N; i++) {
      const mu = muscles.muscles[i];
      if (mu.kind === 'native') { g[i] = f1[mu.act] - f0[mu.act]; b[i] = f0[mu.act]; }
      else { g[i] = -mu.hill!.activeGain(); b[i] = -mu.hill!.passiveForce(); }
    }
    // manually excited (voluntary) muscle force is known: the tool compensates it feed-forward
    // instead of waiting for the posture error it causes; its own share is capped at 1 − manual
    const cap = new Float64Array(N);
    for (let i = 0; i < N; i++) { const um = muscles.manualEffective(i); b[i] += g[i] * um; cap[i] = 1 - um; }
    // juncturae band forces act on the EDC tendons like passive forces
    const [e3, e5, e4] = P.edc;
    if (e3 >= 0 && e4 >= 0) { b[e3] -= muscles.juncturae[0]; b[e4] += muscles.juncturae[0]; }
    if (e5 >= 0 && e4 >= 0) { b[e5] -= muscles.juncturae[1]; b[e4] += muscles.juncturae[1]; }
    // Independent dofs only: a coupled (dependent) girdle dof contributes to its driver through
    // dq_dep/dq_ind (virtual work), both for the required torque and for every muscle's moment arm.
    const D = P.indep.length;
    const chainDq = new Float64Array(nv);
    for (const c of arm.couplings) {
      const x = qpos[jq[c.indep]];
      chainDq[jd[c.dep]] = c.coef[1] + 2 * c.coef[2] * x + 3 * c.coef[3] * x * x + 4 * c.coef[4] * x ** 3;
    }
    const tau = new Float64Array(D);
    const project = (dof: number, v: number, acc: Float64Array) => {
      const k = P.col[dof];
      if (k >= 0) { acc[k] += v; return; }
      const k2 = P.chainTo[dof];
      if (k2 >= 0) acc[k2] += chainDq[dof] * v;
    };
    for (const dof of this.dofs) project(dof, tauFull[dof], tau);
    // sparse moment arms: per muscle a dense row over the D independent dofs + its nonzero columns
    const R: Float64Array[] = new Array(N);
    const nz: number[][] = new Array(N);
    for (let i = 0; i < N; i++) {
      const Ri = new Float64Array(D);
      const row = muscles.momentRow(i);
      for (let k = 0; k < row.cols.length; k++) project(row.cols[k], row.vals[k], Ri);
      R[i] = Ri;
      const cols: number[] = [];
      for (let k = 0; k < D; k++) if (Ri[k] !== 0) cols.push(k);
      nz[i] = cols;
    }
    const wIndep = new Float64Array(D);
    const rel = new Uint8Array(D);
    P.indep.forEach((dof, k) => { const n = this.dofs.indexOf(dof); wIndep[k] = this.w[n]; rel[k] = this.released.has(P.dofName[n]) ? 1 : 0; });
    // r_d = τ_d − Σ_i R_di b_i
    const r = Float64Array.from(tau);
    for (let i = 0; i < N; i++) for (const k of nz[i]) r[k] -= R[i][k] * b[i];
    // released joints: the tool's own excitations must add no net torque there (otherwise it would
    // happily use e.g. a finger flexor as a wrist flexor and curl the released finger)
    for (let k = 0; k < D; k++) if (rel[k]) r[k] = 0;
    // per dof: muscles acting on it with A_di = R_di g_i
    const byDof: { i: number; a: number }[][] = Array.from({ length: D }, () => []);
    for (let i = 0; i < N; i++) for (const k of nz[i]) byDof[k].push({ i, a: R[i][k] * g[i] });
    // normal equations H a = f with H = Aᵀ W A + λ I (assembled per dof: only muscle pairs that share a dof)
    const H = new Float64Array(N * N);
    const f = new Float64Array(N);
    for (let k = 0; k < D; k++) {
      const w = wIndep[k];
      if (w === 0) continue;
      const L = byDof[k];
      for (let p = 0; p < L.length; p++) {
        const { i, a: ai } = L[p];
        f[i] += w * ai * r[k];
        for (let q = p; q < L.length; q++) {
          const v = w * ai * L[q].a;
          H[i * N + L[q].i] += v;
          if (q !== p) H[L[q].i * N + i] += v;
        }
      }
    }
    for (let i = 0; i < N; i++) H[i * N + i] += this.lambda;
    if (this.anchor) for (let i = 0; i < N; i++) f[i] += this.lambda * this.anchor[i];
    // compressed sparse rows of the Hessian (off-diagonal) for Gauss–Seidel
    const rowPtr = new Int32Array(N + 1), colIdx = new Int32Array(N * N), val = new Float64Array(N * N), diag = new Float64Array(N);
    let nnz = 0;
    for (let i = 0; i < N; i++) {
      rowPtr[i] = nnz;
      const base = i * N;
      for (let j = 0; j < N; j++) {
        const h = H[base + j];
        if (j === i) diag[i] = h;
        else if (h > 1e-14 || h < -1e-14) { colIdx[nnz] = j; val[nnz++] = h; }
      }
    }
    rowPtr[N] = nnz;
    // projected Gauss–Seidel, warm-started from the previous solution
    const a = Float64Array.from(this.desired ?? muscles.hold);
    pgs(rowPtr, colIdx, val, diag, f, a, this.pgsIters, cap);
    this.desired = a;
    muscles.hold.set(a);
    // elastic-tendon muscles track the force the solution asks for (activation/tendon lag feedback)
    for (let i = 0; i < N; i++) muscles.holdGain[i] = muscles.muscles[i].kind === 'compliant' ? -g[i] : NaN;
    // residual (N·m, weighted rms) for diagnostics
    let res = 0;
    for (let k = 0; k < D; k++) { let s2 = -r[k]; for (const { i, a: ai } of byDof[k]) s2 += ai * a[i]; res += wIndep[k] * s2 * s2; }
    this.lastResidual = Math.sqrt(res / D);
    if (this.debugDofs) {
      const qa = d.qfrc_actuator, qap = d.qfrc_applied;
      const actual = new Float64Array(D); for (const dof of this.dofs) project(dof, qa[dof] + qap[dof], actual);
      console.log('[hold] ' + P.indep.map((dof, k) => [P.dofName[this.dofs.indexOf(dof)], k] as [string, number]).filter(([n]) => this.debugDofs!.test(n)).map(([n, k]) => {
        let pred = 0; for (let i = 0; i < N; i++) pred += R[i][k] * (g[i] * a[i] + b[i]);
        return `${n.replace('_flexion_r', '')}: need ${tau[k].toFixed(3)} pred ${pred.toFixed(3)} actual ${actual[k].toFixed(3)}`;
      }).join(' | '));
    }
  }
}
