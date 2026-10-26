/**
 * Support accounting (Stage A, docs/VISION.md §4): what holds and moves the arm.
 *
 * After a physics step, every arm degree of freedom's equation of motion is split into the
 * generalised forces acting ON it (N·m for hinges; + = the joint's positive direction):
 *
 *   inertia = M·q̈ = muscle + motor + passive + tissue + limit + girdleCoupling + thumbCoupling
 *                  + contactKeys + contactOther + friction + external + gravity + velocity
 *                  (+ residual)
 *
 *  muscle       native MuJoCo muscles, elastic-tendon Hill muscles, extensor-hood and lateral-band
 *               muscle tension (the last two are written into qfrc_applied by MuscleSystem.apply)
 *  motor        pose servos (powered joint motors: artificial assistance)
 *  passive      MuJoCo joint springs and dampers (qfrc_spring + qfrc_damper)
 *  tissue       custom passive tissue: finger end-range moments, juncturae bands, the soft
 *               DIP–PIP coupling (oblique retinacular ligament, an equality constraint)
 *  limit        joint/tendon limit reactions (end stops)
 *  girdleCoupling  equality-constraint reactions of the shoulder-girdle rhythm (MoBL: clavicle
 *               and scapula follow humeral elevation; a kinematic boundary assumption)
 *  thumbCoupling   reaction of the prescribed thumb CMC opposition rotation (cmc_rotation =
 *               −0.3·cmc_flexion; a kinematic assumption, not a muscle or tissue model)
 *  contactKeys  contacts between the arm and piano keys; contactOther: all other contacts
 *  friction     dof/tendon friction loss
 *  external     user-applied body forces (xfrc_applied) and any qfrc_applied not attributed above
 *  gravity      generalised gravity force; velocity: Coriolis/centrifugal forces
 *
 * The balance uses MuJoCo's forward dynamics of the step (the stored q̈ belongs to the stored
 * forces; the implicit integrator's damping correction enters only the velocity update). The
 * categories reproduce MuJoCo's force arrays exactly; the residual equals the constraint solver's
 * stationarity gradient (M·q̈ − f_smooth − Jᵀf at the solver's final iterate): ~1e-12 N·m
 * normally, up to ~1e-3 N·m at contact onsets, where the solver reported 1–2 Newton iterations
 * (its exact stopping condition is not recorded here). Reported, never hidden. The trunk is fixed
 * and the shoulder girdle is coupled to humeral elevation: the support the trunk provides is NOT
 * accounted here (disclosed boundary condition).
 *
 * Provenance: after mj_step the force arrays describe the dynamics evaluated at the START of that
 * step (time t − dt), while qpos/time have already advanced. Each sample therefore carries its
 * evaluation time, and the motor on/off flags captured right after that step (commands may change
 * servo gains between steps). A sample is stale (null snapshot) after a reset or teleport until the
 * next step completes.
 *
 * Observation only: it reads simulation data and writes only its own buffers.
 */
import type { SimCore } from './sim-core';
import type { Arm } from './arm';
import type { MuscleSystem } from './muscles';
import type { MJ } from './mujoco-loader';

export const SUPPORT_CATEGORIES = ['muscle', 'motor', 'passive', 'tissue', 'limit', 'girdleCoupling', 'thumbCoupling', 'contactKeys', 'contactOther', 'friction', 'external', 'gravity', 'velocity'] as const;
export type SupportCategory = (typeof SUPPORT_CATEGORIES)[number];

export interface SupportSample {
  /** per category, per dof (length nv) */
  by: Record<SupportCategory, Float64Array>;
  inertia: Float64Array;
  residual: Float64Array;
  /** motor (servo) mechanical power per pose joint (W, + = motor does positive work) */
  motorPower: Float64Array;
  /** whether each pose joint's servo was enabled (gain > 0) during the evaluated step */
  motorOn: Uint8Array;
  /** simulation time at which these forces were evaluated (start of the completed step) */
  evalTime: number;
  /** false if the state changed outside a step since the last completed step (stale arrays) */
  valid: boolean;
}

export class SupportLedger {
  readonly nv: number;
  private sample: SupportSample;
  private mulBuf: { GetView(): Float64Array; delete(): void };
  private ftBuf: { GetView(): Float64Array; delete(): void };
  private actKind: Int8Array; // 0 none, 1 muscle, 2 motor
  private keyBody: Uint8Array;
  private eqKind: Int8Array; // per equality: 1 girdle coupling, 2 tissue (DIP–PIP), 3 thumb coupling
  /** captured right after each step: which step, its evaluation time, the servo flags it used */
  private last = { stepCount: -1, epoch: -1, evalTime: NaN, motorOn: new Uint8Array(0) };
  private hinge: { dof: number; jid: number; body: number; slide: boolean }[] = [];
  private mj: MJ;

  constructor(public core: SimCore, public arm: Arm, public muscles: MuscleSystem) {
    const { model: m, mj } = core;
    this.mj = mj;
    this.nv = m.nv;
    const z = () => new Float64Array(m.nv);
    this.sample = {
      by: Object.fromEntries(SUPPORT_CATEGORIES.map((c) => [c, z()])) as Record<SupportCategory, Float64Array>,
      inertia: z(), residual: z(),
      motorPower: new Float64Array(arm.joints.length), motorOn: new Uint8Array(arm.joints.length),
      evalTime: NaN, valid: false,
    };
    this.last.motorOn = new Uint8Array(arm.joints.length);
    this.mulBuf = new mj.DoubleBuffer(m.nv);
    this.ftBuf = new mj.DoubleBuffer(m.nv);
    this.actKind = new Int8Array(m.nu);
    for (const mu of muscles.muscles) this.actKind[mu.act] = 1;
    for (const j of arm.joints) if (j.servo >= 0) this.actKind[j.servo] = 2;
    this.keyBody = new Uint8Array(m.nbody);
    for (let b = 0; b < m.nbody; b++) {
      const nm = mj.mj_id2name(m, mj.mjtObj.mjOBJ_BODY.value, b) ?? '';
      if (/^(key|hammer|damper)_\d+$/.test(nm)) this.keyBody[b] = 1;
    }
    this.eqKind = new Int8Array(m.neq);
    for (let e = 0; e < m.neq; e++) {
      const nm = mj.mj_id2name(m, mj.mjtObj.mjOBJ_EQUALITY.value, e) ?? '';
      // every equality must be classified explicitly (an unknown one would be mislabelled)
      if (nm.startsWith('dip_pip')) this.eqKind[e] = 2;
      else if (nm === 'thumb_opposition_rotation') this.eqKind[e] = 3;
      else if (/_con_r$/.test(nm)) this.eqKind[e] = 1;
      else throw new Error(`support accounting: unclassified equality constraint '${nm}'`);
    }
    // capture the step's provenance (registered before any recorder so it runs first)
    core.postStep.push(() => {
      const g = core.model.actuator_gainprm;
      this.last.stepCount = core.stepCount; this.last.epoch = core.epoch; this.last.evalTime = core.data.time - core.dt;
      arm.joints.forEach((j, k) => { this.last.motorOn[k] = j.servo >= 0 && g[10 * j.servo] > 0 ? 1 : 0; });
    });
    const HINGE = mj.mjtJoint.mjJNT_HINGE.value, SLIDE = mj.mjtJoint.mjJNT_SLIDE.value;
    for (let j = 0; j < m.njnt; j++) {
      const t = m.jnt_type[j];
      if (t !== HINGE && t !== SLIDE) continue;
      this.hinge.push({ dof: m.jnt_dofadr[j], jid: j, body: m.jnt_bodyid[j], slide: t === SLIDE });
    }
  }

  /** Splits the last step's equation of motion. Call right after a step (postStep or frame time). */
  compute(): SupportSample {
    const { model: m, data: d } = this.core;
    const mj = this.mj, nv = this.nv, S = this.sample, B = S.by;
    for (const c of SUPPORT_CATEGORIES) B[c].fill(0);
    // actuators: per-actuator moment × force (sparse moment matrix)
    const af = d.actuator_force, ra = d.moment_rowadr, rn = d.moment_rownnz, ci = d.moment_colind, am = d.actuator_moment;
    for (let a = 0; a < m.nu; a++) {
      const k = this.actKind[a];
      if (!k) continue;
      const tgt = k === 1 ? B.muscle : B.motor, f = af[a];
      if (f === 0) continue;
      for (let q = ra[a], e = ra[a] + rn[a]; q < e; q++) tgt[ci[q]] += am[q] * f;
    }
    // passive MuJoCo forces
    const sp = d.qfrc_spring, dm = d.qfrc_damper;
    for (let i = 0; i < nv; i++) B.passive[i] = sp[i] + dm[i];
    // applied: attributed by MuscleSystem where written; the rest is external
    const app = d.qfrc_applied, am2 = this.muscles.appliedBy.muscle, at2 = this.muscles.appliedBy.tissue;
    for (let i = 0; i < nv; i++) {
      B.muscle[i] += am2[i];
      B.tissue[i] += at2[i];
      B.external[i] += app[i] - am2[i] - at2[i];
    }
    // external body forces (xfrc_applied)
    const xf = d.xfrc_applied;
    let anyX = false;
    for (let b = 0; b < m.nbody && !anyX; b++) for (let k = 0; k < 6; k++) if (xf[6 * b + k] !== 0) { anyX = true; break; }
    if (anyX) {
      const buf = this.ftBuf.GetView(); buf.fill(0);
      const xi = d.xipos;
      for (let b = 1; b < m.nbody; b++) {
        const o = 6 * b;
        if (!xf[o] && !xf[o + 1] && !xf[o + 2] && !xf[o + 3] && !xf[o + 4] && !xf[o + 5]) continue;
        mj.mj_applyFT(m, d, [xf[o], xf[o + 1], xf[o + 2]], [xf[o + 3], xf[o + 4], xf[o + 5]], [xi[3 * b], xi[3 * b + 1], xi[3 * b + 2]], b, this.ftBuf);
      }
      const v = this.ftBuf.GetView();
      for (let i = 0; i < nv; i++) B.external[i] += v[i];
    }
    // constraints: J^T f per efc row, by type
    const T = mj.mjtConstraint;
    const EQ = T.mjCNSTR_EQUALITY.value, FD = T.mjCNSTR_FRICTION_DOF.value, FT = T.mjCNSTR_FRICTION_TENDON.value;
    const LJ = T.mjCNSTR_LIMIT_JOINT.value, LT = T.mjCNSTR_LIMIT_TENDON.value;
    const nefc = d.nefc, et = d.efc_type, eid = d.efc_id, ef = d.efc_force;
    const jr = d.efc_J_rowadr, jn = d.efc_J_rownnz, jc = d.efc_J_colind, J = d.efc_J;
    const sparse = m.opt.jacobian !== mj.mjtJacobian.mjJAC_DENSE.value && (m.opt.jacobian === mj.mjtJacobian.mjJAC_SPARSE.value || nv >= 60);
    const con = nefc > 0 ? d.contact : null;
    const gb = m.geom_bodyid;
    for (let r = 0; r < nefc; r++) {
      const f = ef[r];
      if (f === 0) continue;
      const t = et[r];
      let tgt: Float64Array;
      if (t === EQ) { const k = this.eqKind[eid[r]]; tgt = k === 2 ? B.tissue : k === 3 ? B.thumbCoupling : B.girdleCoupling; }
      else if (t === FD || t === FT) tgt = B.friction;
      else if (t === LJ || t === LT) tgt = B.limit;
      else {
        const c = con!.get(eid[r])!;
        tgt = this.keyBody[gb[c.geom1]] || this.keyBody[gb[c.geom2]] ? B.contactKeys : B.contactOther;
        c.delete?.();
      }
      if (sparse) for (let q = jr[r], e = jr[r] + jn[r]; q < e; q++) tgt[jc[q]] += J[q] * f;
      else for (let i = 0, o = r * nv; i < nv; i++) tgt[i] += J[o + i] * f;
    }
    // gravity: for a hinge, τ = axis · ((c_sub − anchor) × M_sub·g); for a slide, axis · M_sub·g
    const g = m.opt.gravity, gx = g[0], gy = g[1], gz = g[2];
    const sc = d.subtree_com, sm = m.body_subtreemass, xa = d.xanchor, xx = d.xaxis;
    for (const h of this.hinge) {
      const M = sm[h.body], fx = M * gx, fy = M * gy, fz = M * gz;
      const ax = xx[3 * h.jid], ay = xx[3 * h.jid + 1], az = xx[3 * h.jid + 2];
      if (h.slide) { B.gravity[h.dof] = ax * fx + ay * fy + az * fz; continue; }
      const rx = sc[3 * h.body] - xa[3 * h.jid], ry = sc[3 * h.body + 1] - xa[3 * h.jid + 1], rz = sc[3 * h.body + 2] - xa[3 * h.jid + 2];
      B.gravity[h.dof] = ax * (ry * fz - rz * fy) + ay * (rz * fx - rx * fz) + az * (rx * fy - ry * fx);
    }
    // velocity (Coriolis/centrifugal) = −(bias − gravity bias); MuJoCo's bias holds −gravity
    const bias = d.qfrc_bias;
    for (let i = 0; i < nv; i++) B.velocity[i] = -(bias[i] + B.gravity[i]);
    // inertia M·q̈ and residual
    mj.mj_mulM(m, d, this.mulBuf, d.qacc);
    const Ma = this.mulBuf.GetView();
    for (let i = 0; i < nv; i++) {
      S.inertia[i] = Ma[i];
      let sum = 0;
      for (const c of SUPPORT_CATEGORIES) sum += B[c][i];
      S.residual[i] = Ma[i] - sum;
    }
    // motors: enable state (as captured after the evaluated step) and mechanical power
    const av = d.actuator_velocity, L = this.last;
    S.valid = L.stepCount === this.core.stepCount && L.epoch === this.core.epoch;
    S.evalTime = L.evalTime;
    this.arm.joints.forEach((j, k) => {
      if (j.servo < 0) { S.motorOn[k] = 0; S.motorPower[k] = 0; return; }
      S.motorOn[k] = L.motorOn[k];
      S.motorPower[k] = af[j.servo] * av[j.servo];
    });
    return S;
  }

  /** Compact per-pose-joint snapshot for the UI: [joint, values by category…, inertia, residual]. */
  snapshot(joints: string[]): { joints: string[]; categories: readonly string[]; values: number[][]; motorOn: number[]; motorPower: number[]; evalTime: number } | null {
    const S = this.compute();
    if (!S.valid) return null; // state changed outside a step: wait for the next completed step
    const idx = joints.map((n) => this.arm.joints.findIndex((j) => j.name === n));
    return {
      joints, categories: [...SUPPORT_CATEGORIES, 'inertia', 'residual'],
      values: idx.map((k) => {
        if (k < 0) return [];
        const dof = this.arm.joints[k].dadr;
        return [...SUPPORT_CATEGORIES.map((c) => S.by[c][dof]), S.inertia[dof], S.residual[dof]];
      }),
      motorOn: idx.map((k) => (k >= 0 ? S.motorOn[k] : 0)),
      motorPower: idx.map((k) => (k >= 0 ? S.motorPower[k] : 0)),
      evalTime: S.evalTime,
    };
  }

  dispose() { this.mulBuf.delete(); this.ftBuf.delete(); }
}

/** Joints shown in the support display and recorded per sample (the rest are summarised). */
export const FEATURED_SUPPORT_JOINTS = ['shoulder_elv_r', 'elv_angle_r', 'shoulder_rot_r', 'elbow_flexion_r', 'pro_sup_r', 'flexion_r', 'deviation_r', 'mcp2_flexion_r', 'pm2_flexion_r', 'mcp3_flexion_r', 'pm3_flexion_r', 'cmc_flexion'];
