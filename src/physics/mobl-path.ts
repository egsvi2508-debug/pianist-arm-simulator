/** Restored MoBL-ARMS path points (SIM.muscles.pathRestoration).
 * MuJoCo spatial tendons have no moving or conditional path points, so the MyoArm port froze them.
 * The affected segment before → moving → [conditional] → after spans exactly one hinge (parent body
 * holds before/moving, child body holds conditional/after). Its MoBL length minus the native
 * segment length is a scalar function ΔL(q) of that hinge only; the effective musculotendon length
 * is ten_length + ΔL and its gradient is the native tendon row plus dΔL/dq on the hinge dof, so
 * forces stay the gradient of one length (conservative).
 */
import { SIM } from '../../config/sim.config';

type V = [number, number, number];
type Spec = (typeof SIM.muscles.pathRestoration.v)[string];
// minimal structural view of the MuJoCo bindings and model used here
interface Mj { mj_name2id(m: unknown, type: number, name: string): number; mjtObj: Record<string, { value: number }>; mjtWrap: Record<string, { value: number }> }
interface Model {
  site_pos: Float64Array; site_bodyid: Int32Array; body_pos: Float64Array; body_quat: Float64Array; body_parentid: Int32Array;
  qpos0: Float64Array; jnt_pos: Float64Array; jnt_axis: Float64Array; jnt_bodyid: Int32Array; jnt_qposadr: Int32Array; jnt_dofadr: Int32Array;
  body_jntnum: Int32Array; tendon_adr: Int32Array; tendon_num: Int32Array; wrap_type: Int32Array; wrap_objid: Int32Array;
}

const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V) => Math.hypot(a[0], a[1], a[2]);
/** rotates v by the unit quaternion (w, x, y, z) */
function quatRotate(q: number[], v: V): V {
  const u: V = [q[1], q[2], q[3]], t = cross(u, v).map((x) => 2 * x) as V, c = cross(u, t);
  return [v[0] + q[0] * t[0] + c[0], v[1] + q[0] * t[1] + c[1], v[2] + q[0] * t[2] + c[2]];
}
/** Rodrigues rotation of v about the unit axis a by angle q */
function axisRotate(a: V, q: number, v: V): V {
  const c = Math.cos(q), s = Math.sin(q), k = dot(a, v) * (1 - c), x = cross(a, v);
  return [v[0] * c + x[0] * s + a[0] * k, v[1] * c + x[1] * s + a[1] * k, v[2] * c + x[2] * s + a[2] * k];
}
/** length of a − b and its derivative for point velocities da, db */
function seg(a: V, b: V, da: V, db: V): [number, number] {
  const d = sub(a, b), l = norm(d);
  return [l, dot(d, sub(da, db)) / l];
}

export class PathRestoration {
  readonly qadr: number;
  readonly dof: number;
  /** body holding the before/moving sites (display) */
  readonly parentBody: number;
  /** the restored segment ends the tendon path, so its last three wrap points are moving, conditional, after */
  readonly tail: boolean;
  /** switch angle of the conditional point: where its detour is shortest (searched over the last quarter of its MoBL range) */
  readonly switchQ: number;
  private before: V; private frozen: V; private cond: V; private after: V;
  private bodyPos: V; private bodyQuat: number[]; private jntPos: V; private axis: V; private q0: number;

  constructor(mj: Mj, m: Model, private spec: Spec, tendonName: string) {
    const id = (type: string, name: string) => {
      const i = mj.mj_name2id(m, mj.mjtObj[type].value, name);
      if (i < 0) throw new Error(`path restoration: missing ${name}`);
      return i;
    };
    const site = (name: string) => { const s = id('mjOBJ_SITE', name); return { s, body: m.site_bodyid[s], pos: Array.from(m.site_pos.slice(3 * s, 3 * s + 3)) as V }; };
    const b = site(spec.before), mv = site(spec.moving), c = site(spec.conditional), a = site(spec.after);
    const j = id('mjOBJ_JOINT', spec.joint), child = m.jnt_bodyid[j];
    if (b.body !== mv.body || c.body !== child || a.body !== child || m.body_parentid[child] !== b.body || m.body_jntnum[child] !== 1)
      throw new Error(`path restoration ${tendonName}: segment must span exactly the one hinge ${spec.joint}`);
    // the native tendon must run through these four sites consecutively, with no wrapping in between
    const t = id('mjOBJ_TENDON', tendonName), SITE = mj.mjtWrap.mjWRAP_SITE.value;
    const ids = Array.from({ length: m.tendon_num[t] }, (_, k) => m.tendon_adr[t] + k).map((w) => (m.wrap_type[w] === SITE ? m.wrap_objid[w] : -1));
    const k = ids.indexOf(b.s);
    if (k < 0 || ids[k + 1] !== mv.s || ids[k + 2] !== c.s || ids[k + 3] !== a.s)
      throw new Error(`path restoration ${tendonName}: native path is not ${spec.before} → ${spec.moving} → ${spec.conditional} → ${spec.after}`);
    this.tail = k + 3 === ids.length - 1; this.parentBody = b.body;
    this.before = b.pos; this.frozen = mv.pos; this.cond = c.pos; this.after = a.pos;
    this.bodyPos = Array.from(m.body_pos.slice(3 * child, 3 * child + 3)) as V;
    this.bodyQuat = Array.from(m.body_quat.slice(4 * child, 4 * child + 4));
    this.jntPos = Array.from(m.jnt_pos.slice(3 * j, 3 * j + 3)) as V;
    const ax = Array.from(m.jnt_axis.slice(3 * j, 3 * j + 3)) as V, n = norm(ax);
    this.axis = [ax[0] / n, ax[1] / n, ax[2] / n];
    this.qadr = m.jnt_qposadr[j]; this.dof = m.jnt_dofadr[j];
    // MuJoCo rotates a hinge by qpos − qpos0 (the joint's ref); MoBL's tables use the coordinate itself
    this.q0 = m.qpos0[this.qadr];
    // golden-section search of the detour minimum over the last quarter of the MoBL range
    const [lo0, hi0] = spec.conditionalRange;
    let lo = hi0 - (hi0 - lo0) / 4, hi = hi0;
    const g = (Math.sqrt(5) - 1) / 2;
    for (let i = 0; i < 80; i++) {
      const x1 = hi - g * (hi - lo), x2 = lo + g * (hi - lo);
      if (this.detour(x1)[0] < this.detour(x2)[0]) hi = x2; else lo = x1;
    }
    this.switchQ = (lo + hi) / 2;
  }

  /** child-body point in the parent frame and its velocity per unit hinge rate */
  private child(p: V, q: number): [V, V] {
    const r = axisRotate(this.axis, q - this.q0, sub(p, this.jntPos));
    const x = quatRotate(this.bodyQuat, [r[0] + this.jntPos[0], r[1] + this.jntPos[1], r[2] + this.jntPos[2]]);
    return [[x[0] + this.bodyPos[0], x[1] + this.bodyPos[1], x[2] + this.bodyPos[2]], quatRotate(this.bodyQuat, cross(this.axis, r))];
  }

  /** MoBL moving point (linear between the tabulated ends, constant outside) and its velocity */
  private moving(q: number): [V, V] {
    const s = this.spec, [q0, q1] = s.movingQ;
    const inside = q > q0 && q < q1, t = Math.min(1, Math.max(0, (q - q0) / (q1 - q0)));
    const lerp = (r: [number, number]) => r[0] + t * (r[1] - r[0]), rate = (r: [number, number]) => (inside ? (r[1] - r[0]) / (q1 - q0) : 0);
    return [[lerp(s.movingX), lerp(s.movingY), lerp(s.movingZ)], [rate(s.movingX), rate(s.movingY), rate(s.movingZ)]];
  }

  /** extra length of the path through the conditional point over the direct path, and its derivative */
  private detour(q: number): [number, number] {
    const [m, dm] = this.moving(q), [c, dc] = this.child(this.cond, q), [a, da] = this.child(this.after, q);
    const mc = seg(m, c, dm, dc), ca = seg(c, a, dc, da), ma = seg(m, a, dm, da);
    return [mc[0] + ca[0] - ma[0], mc[1] + ca[1] - ma[1]];
  }

  /** blend weight of the conditional point (1 = on the path, 0 = dropped) and its derivative */
  private weight(q: number): [number, number] {
    const h = this.spec.blendHalfWidth, s = Math.min(1, Math.max(0, (q - (this.switchQ - h)) / (2 * h)));
    return [1 - s * s * (3 - 2 * s), s > 0 && s < 1 ? -6 * s * (1 - s) / (2 * h) : 0];
  }

  /** For drawing: the moving point in the parent-body frame and the conditional point's blend weight. */
  display(qpos: ArrayLike<number>): { moving: V; weight: number } {
    const q = qpos[this.qadr];
    return { moving: this.moving(q)[0], weight: this.weight(q)[0] };
  }

  /** ΔL = restored MoBL segment length − native (frozen, always-through) segment length, and dΔL/dq */
  delta(qpos: ArrayLike<number>): [number, number] {
    const q = qpos[this.qadr], Z: V = [0, 0, 0];
    const [m, dm] = this.moving(q), [c, dc] = this.child(this.cond, q), [a, da] = this.child(this.after, q);
    // native: before → frozen → conditional → after (before and frozen are fixed in the parent)
    const n1 = seg(this.before, this.frozen, Z, Z), n2 = seg(this.frozen, c, Z, dc), n3 = seg(c, a, dc, da);
    // restored: before → moving, then the direct path plus the blended detour through the conditional point
    const r1 = seg(this.before, m, Z, dm), r2 = seg(m, a, dm, da), [e, de] = this.detour(q);
    const [w, dw] = this.weight(q);
    const L = r1[0] + r2[0] + w * e - (n1[0] + n2[0] + n3[0]);
    const dL = r1[1] + r2[1] + w * de + dw * e - (n1[1] + n2[1] + n3[1]);
    return [L, dL];
  }
}

/** Restorations of the model's tendons keyed by muscle name (the muscle's actuator drives that tendon). */
export function pathRestorations(mj: Mj, m: Model, tendonOf: (muscle: string) => string | undefined): Map<string, PathRestoration> {
  const out = new Map<string, PathRestoration>();
  for (const [muscle, spec] of Object.entries(SIM.muscles.pathRestoration.v)) {
    const tendon = tendonOf(muscle);
    if (!tendon) throw new Error(`path restoration: muscle ${muscle} has no tendon actuator`);
    out.set(muscle, new PathRestoration(mj, m, spec, tendon));
  }
  return out;
}
