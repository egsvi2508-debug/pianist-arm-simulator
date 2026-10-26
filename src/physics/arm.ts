/**
 * Arm utilities on top of SimCore:
 *  - pose-mode joint servos (MuJoCo position actuators, switchable at runtime)
 *  - equality-coupled shoulder girdle handling (MyoArm's scapulohumeral rhythm)
 *  - inverse kinematics (damped least squares on the independent joints) used to compute
 *    target postures (e.g. "hand resting on C–G"); a posture TOOL, never a playing controller.
 */
import { POSE_JOINTS } from '../shared/arm-joints';
import type { SimCore } from './sim-core';
import type { MJ } from './mujoco-loader';

export interface PoseJoint { name: string; jid: number; qadr: number; dadr: number; lo: number; hi: number; servo: number; group: string; label: string }
interface Coupling { eq: number; dep: number; indep: number; coef: number[] } // q_dep = Σ coef[i]·q_indep^i (joint ids)

export interface IKTarget {
  kind: 'site' | 'body';
  name: string;
  pos: [number, number, number];
  /** scalar, or per-axis [wx, wy, wz] (0 leaves that axis free) */
  weight?: number | [number, number, number];
}

export class Arm {
  joints: PoseJoint[] = [];
  byName = new Map<string, PoseJoint>();
  couplings: Coupling[] = [];
  servoKp: number[] = [];
  servosOn = true;
  private mj: MJ;

  constructor(public core: SimCore) {
    this.mj = core.mj;
    const m = core.model;
    for (const pj of POSE_JOINTS) {
      const jid = core.id('joint', pj.joint);
      if (jid < 0) continue;
      const servo = core.id('actuator', `servo_${pj.joint}`);
      const j: PoseJoint = {
        name: pj.joint, jid, qadr: m.jnt_qposadr[jid], dadr: m.jnt_dofadr[jid],
        lo: m.jnt_range[2 * jid], hi: m.jnt_range[2 * jid + 1], servo, group: pj.group, label: pj.label,
      };
      this.joints.push(j);
      this.byName.set(pj.joint, j);
      this.servoKp.push(servo >= 0 ? m.actuator_gainprm[10 * servo] : 0);
    }
    // joint equality constraints: q1 = poly(q2)
    const EQ_JOINT = this.mj.mjtEq.mjEQ_JOINT.value;
    for (let e = 0; e < m.neq; e++) {
      if (m.eq_type[e] !== EQ_JOINT) continue;
      // soft couplings (e.g. DIP–PIP) are tendencies enforced by the physics, not kinematic rules
      if ((this.mj.mj_id2name(m, this.mj.mjtObj.mjOBJ_EQUALITY.value, e) ?? '').startsWith('dip_pip')) continue;
      const d = Array.from(m.eq_data.slice(e * this.mj.mjNEQDATA, e * this.mj.mjNEQDATA + 5)) as number[];
      this.couplings.push({ eq: e, dep: m.eq_obj1id[e], indep: m.eq_obj2id[e], coef: d });
    }
  }

  /**
   * Shoulder girdle offsets on top of the scapulohumeral rhythm: `shrug` elevates the clavicle
   * (and carries the scapula up with it), `protraction` swings it forward. Implemented as offsets
   * of the constant term of the clavicle couplings, with the opposite offset on MoBL's phantom
   * "unrot" joints so the scapula keeps its orientation while it translates.
   */
  setGirdle(shrug: number, protraction: number) {
    const m = this.core.model, N = this.mj.mjNEQDATA;
    const set = (eqName: string, v: number) => {
      const c = this.couplings.find((cc) => this.mj.mj_id2name(m, this.mj.mjtObj.mjOBJ_EQUALITY.value, cc.eq) === eqName);
      if (!c) return;
      m.eq_data[c.eq * N] = v; c.coef[0] = v;
    };
    set('sternoclavicular_r3_con_r', shrug); set('unrotscap_r3_con_r', -shrug);
    set('sternoclavicular_r2_con_r', protraction); set('unrotscap_r2_con_r', -protraction);
    this.girdle = { shrug, protraction };
  }
  girdle = { shrug: 0, protraction: 0 };

  /** Enables/disables all pose servos (position actuators): kp and kv are zeroed when off. */
  /** multiplier of every servo's stiffness (the technique presets stiffen the posture) */
  servoGainScale = 1;
  /** per-group override of that multiplier (e.g. finger joints left compliant) */
  servoGroupScale: Record<string, number> = {};
  private gain(i: number) { const j = this.joints[i]; return this.servoKp[i] * (this.servoGroupScale[j.group] ?? this.servoGainScale); }

  setServos(on: boolean) {
    const m = this.core.model;
    this.joints.forEach((j, i) => {
      if (j.servo < 0) return;
      const kp = on ? this.gain(i) : 0;
      m.actuator_gainprm[10 * j.servo] = kp;
      m.actuator_biasprm[10 * j.servo + 1] = -kp;
      m.actuator_biasprm[10 * j.servo + 2] = on ? -kp * 0.06 : 0;
    });
    this.servosOn = on;
  }

  /** Turns the servos of the named joints on or off (others unchanged). */
  setServoFor(names: Iterable<string>, on: boolean) {
    const m = this.core.model, set = new Set(names);
    this.joints.forEach((j, i) => {
      if (j.servo < 0 || !set.has(j.name)) return;
      const kp = on ? this.gain(i) : 0;
      m.actuator_gainprm[10 * j.servo] = kp;
      m.actuator_biasprm[10 * j.servo + 1] = -kp;
      m.actuator_biasprm[10 * j.servo + 2] = on ? -kp * 0.06 : 0;
    });
  }

  setTarget(name: string, value: number) {
    const j = this.byName.get(name);
    if (j && j.servo >= 0) this.core.data.ctrl[j.servo] = value;
  }
  setTargets(q: Record<string, number>) { for (const [k, v] of Object.entries(q)) this.setTarget(k, v); }

  /** Current angles of the independent joints. */
  angles(): Record<string, number> {
    const out: Record<string, number> = {};
    const qpos = this.core.data.qpos;
    for (const j of this.joints) out[j.name] = qpos[j.qadr];
    return out;
  }

  /** Writes a posture straight into qpos (dependent girdle joints included) and zeroes velocities. */
  teleport(q: Record<string, number>) {
    const { data, model } = this.core;
    for (const [k, v] of Object.entries(q)) { const j = this.byName.get(k); if (j) data.qpos[j.qadr] = v; }
    this.applyCouplings(data.qpos);
    for (let i = 0; i < model.nv; i++) data.qvel[i] = 0;
    this.mj.mj_forward(model, data);
    this.core.touch();
  }

  applyCouplings(qpos: Float64Array) {
    const m = this.core.model;
    for (const c of this.couplings) {
      const x = qpos[m.jnt_qposadr[c.indep]];
      qpos[m.jnt_qposadr[c.dep]] = c.coef[0] + c.coef[1] * x + c.coef[2] * x * x + c.coef[3] * x ** 3 + c.coef[4] * x ** 4;
    }
  }

  /**
   * Damped least-squares IK on the independent joints, done on a scratch MjData (does not
   * disturb the running simulation). `reg` pulls joints toward preferred angles (weight per joint).
   */
  solveIK(targets: IKTarget[], seed: Record<string, number>, reg: Record<string, [number, number]> = {}, iters = 300, soft: { a: string; b: string; c: number; w: number }[] = []): { q: Record<string, number>; err: number } {
    const { mj, core } = this;
    const m = core.model;
    const d = new mj.MjData(m);
    const nv = m.nv, n = this.joints.length;
    const q = this.joints.map((j) => Math.min(j.hi, Math.max(j.lo, seed[j.name] ?? 0)));
    const jacp = new mj.DoubleBuffer(3 * nv);
    let err = 0;
    const colOf = new Map<number, number>(); // dof → pose column
    this.joints.forEach((j, i) => colOf.set(j.dadr, i));
    for (let it = 0; it < iters; it++) {
      const dqp = d.qpos;
      this.joints.forEach((j, i) => { dqp[j.qadr] = q[i]; });
      this.applyCouplings(d.qpos);
      mj.mj_kinematics(m, d);
      mj.mj_comPos(m, d);
      const rows: number[][] = [], e: number[] = [];
      err = 0;
      for (const t of targets) {
        const wv = t.weight ?? 1;
        const W3 = typeof wv === 'number' ? [wv, wv, wv] : wv;
        let p: number[];
        if (t.kind === 'site') {
          const id = mj.mj_name2id(m, mj.mjtObj.mjOBJ_SITE.value, t.name);
          mj.mj_jacSite(m, d, jacp, null, id);
          p = [d.site_xpos[3 * id], d.site_xpos[3 * id + 1], d.site_xpos[3 * id + 2]];
        } else {
          const id = mj.mj_name2id(m, mj.mjtObj.mjOBJ_BODY.value, t.name);
          mj.mj_jacBody(m, d, jacp, null, id);
          p = [d.xpos[3 * id], d.xpos[3 * id + 1], d.xpos[3 * id + 2]];
        }
        const J = jacp.GetView() as Float64Array;
        for (let r = 0; r < 3; r++) {
          const w = W3[r];
          if (w === 0) continue;
          const row = new Array(n).fill(0);
          for (let k = 0; k < nv; k++) {
            const v = J[r * nv + k];
            if (v === 0) continue;
            const col = colOf.get(k);
            if (col !== undefined) row[col] += v;
            else {
              // dependent (coupled) dof: chain rule into its independent joint
              const jid = m.dof_jntid[k];
              const c = this.couplings.find((cc) => cc.dep === jid);
              if (c) {
                const ji = this.joints.findIndex((jj) => jj.jid === c.indep);
                const x = q[ji];
                const dq = c.coef[1] + 2 * c.coef[2] * x + 3 * c.coef[3] * x * x + 4 * c.coef[4] * x ** 3;
                if (ji >= 0) row[ji] += v * dq;
              }
            }
          }
          rows.push(row.map((x) => x * w));
          const de = (t.pos[r] - p[r]) * w;
          e.push(de);
          err += w > 0 ? (t.pos[r] - p[r]) ** 2 : 0;
        }
      }
      // normal equations with damping + regularisation
      const A = Array.from({ length: n }, () => new Array(n).fill(0));
      const b = new Array(n).fill(0);
      for (let r = 0; r < rows.length; r++) for (let i = 0; i < n; i++) {
        if (rows[r][i] === 0) continue;
        b[i] += rows[r][i] * e[r];
        for (let k = 0; k < n; k++) A[i][k] += rows[r][i] * rows[r][k];
      }
      const lambda = 1e-4;
      this.joints.forEach((j, i) => {
        A[i][i] += lambda;
        const rg = reg[j.name];
        if (rg) { A[i][i] += rg[1]; b[i] += rg[1] * (rg[0] - q[i]); }
      });
      // soft linear couplings q_a ≈ c·q_b (e.g. DIP–PIP)
      for (const sc of soft) {
        const ia = this.joints.findIndex((j) => j.name === sc.a), ib = this.joints.findIndex((j) => j.name === sc.b);
        if (ia < 0 || ib < 0) continue;
        const r = q[ia] - sc.c * q[ib];
        A[ia][ia] += sc.w; A[ia][ib] -= sc.w * sc.c; A[ib][ia] -= sc.w * sc.c; A[ib][ib] += sc.w * sc.c * sc.c;
        b[ia] -= sc.w * r; b[ib] += sc.w * sc.c * r;
      }
      const dq = solveSym(A, b);
      let step = 0;
      for (let i = 0; i < n; i++) {
        const nq = Math.min(this.joints[i].hi, Math.max(this.joints[i].lo, q[i] + 0.6 * dq[i]));
        step = Math.max(step, Math.abs(nq - q[i]));
        q[i] = nq;
      }
      if (step < 1e-6) break;
    }
    jacp.delete();
    d.delete();
    const out: Record<string, number> = {};
    this.joints.forEach((j, i) => { out[j.name] = q[i]; });
    return { q: out, err: Math.sqrt(err / Math.max(1, targets.length)) };
  }
}

/** Gaussian elimination with partial pivoting for small dense systems. */
function solveSym(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    const piv = M[c][c] || 1e-12;
    for (let r = c + 1; r < n; r++) {
      const f = M[r][c] / piv;
      if (f === 0) continue;
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r][n];
    for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k];
    x[r] = s / (M[r][r] || 1e-12);
  }
  return x;
}
