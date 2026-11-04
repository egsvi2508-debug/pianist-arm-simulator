/**
 * Worker commands for the arm scene: control mode (muscles + hold-posture tool, or pose servos),
 * per-muscle excitations, posture targets, mesh export and per-frame muscle state for rendering.
 */
import { WorkerCommands } from './worker-commands';
import { Arm } from './arm';
import { fiveFingerPosture } from './postures';
import { MuscleSystem, type HillSpecJson } from './muscles';
import { HoldPosture } from './posture';
import { Technique, type PresetName, PRESET_INFO, supportCsv } from './technique';
import { FEATURED_SUPPORT_JOINTS } from './support';
import type { PianoEvent } from './piano-action';
import type { SimCore } from './sim-core';

export interface MeshGeomInfo {
  name: string; body: number; pos: number[]; quat: number[];
  vert: Float32Array; face: Uint32Array; rgba: number[]; group: number;
}

export interface MuscleMeta {
  name: string; region: string; kind: 'native' | 'compliant'; F0: number;
  /** fraction of the path (from the origin) drawn as muscle belly at rest */
  belly: number;
}

export type ControlMode = 'muscles' | 'servos';

export class ArmCommands extends WorkerCommands {
  arm: Arm;
  muscles: MuscleSystem | null = null;
  hold: HoldPosture | null = null;
  technique: Technique | null = null;
  mode: ControlMode = 'servos';
  restPosture: Record<string, number> = {};
  /** posture target shared by the servos and the hold-posture tool */
  target: Record<string, number> = {};

  constructor(core: SimCore, hill?: HillSpecJson[]) {
    super(core);
    this.arm = new Arm(core);
    if (hill) {
      this.muscles = new MuscleSystem(core, hill);
      this.hold = new HoldPosture(core, this.arm, this.muscles);
      this.technique = new Technique(core, this.arm, this.muscles, this.hold, (t, fn) => this.at(t, fn));
    }
  }

  afterInit() {
    // default: the five-finger position on C–G (computed by IK on this model), held by the muscles
    this.restPosture = fiveFingerPosture(this.arm).q;
    this.target = { ...this.restPosture };
    this.arm.teleport(this.restPosture);
    this.arm.setTargets(this.restPosture);
    if (this.muscles) this.setMode('muscles'); else this.arm.setServos(true);
    this.core.settle(0.3);
  }
  afterReset() {
    super.afterReset();
    this.muscles?.clearManual();
    this.hold?.setReleased([]);
    this.target = { ...this.restPosture };
    this.arm.teleport(this.restPosture);
    this.arm.setTargets(this.restPosture);
    this.setMode(this.mode);
  }

  setMode(mode: ControlMode) {
    this.mode = mode;
    if (mode === 'muscles' && this.hold) {
      this.arm.setServos(false);
      this.hold.setTarget(this.target);
      this.hold.prime();
    } else {
      if (this.hold) this.hold.active = false;
      this.arm.setTargets(this.target);
      this.arm.setServos(true);
    }
  }

  private setTarget(q: Record<string, number>) {
    Object.assign(this.target, q);
    this.arm.setTargets(q);
    if (this.hold?.active) this.hold.target = { ...this.target };
  }

  recordEvents(ev: PianoEvent[]) {
    super.recordEvents(ev);
    this.technique?.noteStrikes(ev);
  }

  readyExtra() {
    const { model: m, mj } = this.core;
    const meshes: MeshGeomInfo[] = [];
    const MESH = mj.mjtGeom.mjGEOM_MESH.value;
    for (let g = 0; g < m.ngeom; g++) {
      if (m.geom_type[g] !== MESH) continue;
      const name = mj.mj_id2name(m, mj.mjtObj.mjOBJ_GEOM.value, g) ?? '';
      if (name.startsWith('keyblack_')) continue;
      const mid = m.geom_dataid[g];
      const va = m.mesh_vertadr[mid], vn = m.mesh_vertnum[mid], fa = m.mesh_faceadr[mid], fn = m.mesh_facenum[mid];
      meshes.push({
        name, body: m.geom_bodyid[g],
        pos: Array.from(m.geom_pos.slice(3 * g, 3 * g + 3)), quat: Array.from(m.geom_quat.slice(4 * g, 4 * g + 4)),
        vert: new Float32Array(m.mesh_vert.slice(3 * va, 3 * (va + vn))),
        face: new Uint32Array(m.mesh_face.slice(3 * fa, 3 * (fa + fn))),
        rgba: Array.from(m.geom_rgba.slice(4 * g, 4 * g + 4)), group: m.geom_group[g],
      });
    }
    const muscles: MuscleMeta[] = (this.muscles?.muscles ?? []).map((mu, i) => {
      let belly = 0.85;
      if (mu.hill) belly = Math.min(0.9, Math.max(0.12, (mu.hill.lM * Math.cos(mu.hill.pennation(mu.hill.lM))) / this.muscles!.effLength[i]));
      else if (/^(RI|LU_RB|UI_UB|OP)/.test(mu.name)) belly = 0.6;
      return { name: mu.name, region: mu.region, kind: mu.kind, F0: mu.F0, belly };
    });
    return {
      meshes, muscles,
      joints: this.arm.joints.map((j) => ({ name: j.name, lo: j.lo, hi: j.hi, group: j.group, label: j.label })),
      rest: this.restPosture,
      mode: this.mode,
      presets: Object.entries(PRESET_INFO).map(([id, v]) => ({ id, ...v })),
      // fingertip sites (body id + position in the body frame) for the skin mesh
      sites: ['THtip_r', 'IFtip_r', 'MFtip_r', 'RFtip_r', 'LFtip_r'].map((n) => { const id = this.core.id('site', n); return { name: n, body: m.site_bodyid[id], pos: Array.from(m.site_pos.slice(3 * id, 3 * id + 3)) as number[] }; }),
    };
  }

  /** Tendon path points of every muscle (MuJoCo wrap points: sites and wrap tangent points). */
  private musclePaths(): { num: Uint8Array; pts: Float32Array } | null {
    const ms = this.muscles;
    if (!ms) return null;
    const { data: d } = this.core;
    const num = new Uint8Array(ms.muscles.length);
    let total = 0;
    const wn = d.ten_wrapnum, wa = d.ten_wrapadr, wo = d.wrap_obj, wx = d.wrap_xpos; // read each view once
    ms.muscles.forEach((mu, i) => { num[i] = wn[mu.tendon]; total += num[i]; });
    const pts = new Float32Array(3 * total);
    let o = 0;
    ms.muscles.forEach((mu, i) => {
      const adr = wa[mu.tendon];
      for (let k = 0; k < num[i]; k++) {
        if (wo[adr + k] === -2) { // pulley: repeat the previous point (keeps the count fixed)
          for (let c = 0; c < 3; c++) pts[o + c] = o >= 3 ? pts[o - 3 + c] : 0;
        } else for (let c = 0; c < 3; c++) pts[o + c] = wx[3 * (adr + k) + c];
        o += 3;
      }
      // restored MoBL path (PT): draw the moving point where MoBL puts it and slide the conditional
      // point onto the straight line as it drops out (the native wrap points keep their count)
      const r = ms.restoration(i);
      if (r?.tail && num[i] >= 3) {
        const { moving, weight } = r.display(d.qpos);
        const xp = d.xpos, xm = d.xmat, b = r.parentBody, e = o - 9, cnd = o - 6, aft = o - 3;
        for (let c = 0; c < 3; c++) pts[e + c] = xp[3 * b + c] + xm[9 * b + 3 * c] * moving[0] + xm[9 * b + 3 * c + 1] * moving[1] + xm[9 * b + 3 * c + 2] * moving[2];
        const u = [0, 1, 2].map((c) => pts[aft + c] - pts[e + c]), v = [0, 1, 2].map((c) => pts[cnd + c] - pts[e + c]);
        const t = Math.min(1, Math.max(0, (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / Math.max(1e-12, u[0] * u[0] + u[1] * u[1] + u[2] * u[2])));
        for (let c = 0; c < 3; c++) pts[cnd + c] = weight * pts[cnd + c] + (1 - weight) * (pts[e + c] + t * u[c]);
      }
    });
    return { num, pts };
  }

  frameExtra() {
    const base = { ...super.frameExtra(), angles: this.arm.angles(), servos: this.arm.servosOn, mode: this.mode };
    if (!this.muscles) return base;
    const act = Float32Array.from(this.muscles.activations());
    const force = Float32Array.from(this.muscles.forces());
    const T = this.technique;
    const tech = T ? { running: T.running, last: T.last ? { name: T.last.name, readouts: T.last.readouts, n: T.last.rows.length } : null, pad: T.padForces() } : null;
    // live support accounting of the featured joints (what holds the arm right now)
    const support = T ? T.ledger.snapshot(FEATURED_SUPPORT_JOINTS) : null;
    return { ...base, act, force, paths: this.musclePaths(), holdResidual: this.hold?.lastResidual ?? 0, tech, support };
  }

  /**
   * Joints the hold tool releases while muscles are excited by hand, so the hand-driven muscle's
   * action is visible instead of being cancelled by the posture tool. Shoulder muscles release
   * nothing (the tool co-contracts against them, as postural tone does).
   */
  private updateRelease() {
    const ms = this.muscles, hold = this.hold;
    if (!ms || !hold) return;
    const rel = new Set<string>();
    const fingerJ = (dg: number) => [`mcp${dg}_flexion_r`, `mcp${dg}_abduction_r`, dg === 4 ? 'pm4_flexion' : `pm${dg}_flexion_r`, dg === 3 ? 'md3_flexion' : `md${dg}_flexion_r`];
    ms.muscles.forEach((mu, i) => {
      if (ms.manual[i] <= 0.02) return;
      const dgm = /([2-5])$/.exec(mu.name);
      switch (mu.region) {
        case 'elbow': rel.add('elbow_flexion_r'); rel.add('pro_sup_r'); break;
        case 'forearm rotation': rel.add('pro_sup_r'); break;
        case 'wrist': rel.add('flexion_r'); rel.add('deviation_r'); break;
        case 'thumb': for (const j of ['cmc_flexion', 'cmc_abduction', 'mp_flexion_r', 'ip_flexion_r']) rel.add(j); break;
        case 'extrinsic finger': case 'intrinsic hand': {
          const dg = mu.name === 'EIP' ? 2 : mu.name === 'EDM' ? 5 : dgm ? Number(dgm[1]) : 0;
          if (dg) fingerJ(dg).forEach((j) => rel.add(j));
          break;
        }
      }
    });
    hold.setReleased(rel);
  }

  protected extended(name: string, args: unknown[]): unknown {
    const ms = this.muscles;
    switch (name) {
      case 'setTargets': this.setTarget(args[0] as Record<string, number>); return true;
      case 'servos': this.setMode((args[0] as boolean) ? 'servos' : 'muscles'); return true;
      case 'mode': this.setMode(args[0] as ControlMode); return this.mode;
      case 'limp': // everything off: no servos, no posture tool (manual excitations still apply)
        if (this.hold) this.hold.active = false;
        this.arm.setServos(false); return true;
      case 'teleport': {
        const q = args[0] as Record<string, number>;
        this.arm.teleport(q); Object.assign(this.target, q); this.arm.setTargets(q);
        if (this.mode === 'muscles') this.setMode('muscles');
        return true;
      }
      case 'angles': return this.arm.angles();
      case 'girdle': this.arm.setGirdle(args[0] as number, args[1] as number); return true;
      case 'rest': return this.restPosture;
      case 'excite': ms?.setManual(args[0] as string, args[1] as number); this.updateRelease(); return true;
      case 'excitations': {
        const rec = args[0] as Record<string, number>;
        for (const [k, v] of Object.entries(rec)) ms?.setManual(k, v);
        this.updateRelease();
        return true;
      }
      case 'clearExcitations': ms?.clearManual(); this.updateRelease(); return true;
      case 'holdFreeze': if (this.hold) this.hold.frozen = args[0] as boolean; return true;
      case 'benchParts': {
        // per-part cost of a physics step (ms), measured in place (state advances normally)
        const c = this.core, n = (args[0] as number) ?? 1000;
        const T: Record<string, number> = { mj_step: 0, preStep: 0, piano: 0, total: 0 };
        const t00 = performance.now();
        for (let i = 0; i < n; i++) {
          let t = performance.now();
          for (const h of c.preStep) h(c);
          T.preStep += performance.now() - t; t = performance.now();
          c.piano.applyForces(c.data);
          c.mj.mj_step(c.model, c.data);
          T.mj_step += performance.now() - t; t = performance.now();
          c.piano.update(c.data, c.data.time);
          for (const h of c.postStep) h(c);
          T.piano += performance.now() - t;
        }
        T.total = performance.now() - t00;
        let ft = performance.now(); for (let i = 0; i < 20; i++) this.frameExtra(); T.frameExtraEach = (performance.now() - ft) / 20 * n;
        for (const k of Object.keys(T)) T[k] /= n;
        return T;
      }
      case 'preset': {
        const T = this.technique;
        if (!T) return false;
        const name = args[0] as PresetName;
        if (!(name in PRESET_INFO)) throw new Error(`unknown preset ${name}`);
        const prev = this.mode;
        T.onFinish = () => { this.setMode(prev); };
        // presets: the joints not involved are held by the servos (see technique.ts)
        T.start(name, (q) => { this.target = { ...q }; this.arm.teleport(q); this.arm.setTargets(q); this.setMode('servos'); });
        return true;
      }
      case 'presetData': {
        const r = this.technique?.last;
        return r ? { name: r.name, columns: r.columns, rows: r.rows, strikes: r.strikes, readouts: r.readouts, supportSummary: r.supportSummary ?? [] } : null;
      }
      case 'presetCSV': return this.technique?.csv() ?? '';
      case 'presetSupportCSV': return supportCsv(this.technique?.last ?? null, this.core.dt);
      case 'muscleState': {
        if (!ms) return null;
        const f = ms.forces(), a = ms.activations();
        return ms.muscles.map((mu, i) => ({ name: mu.name, region: mu.region, u: ms.excitation[i], manual: ms.manual[i], hold: ms.hold[i], act: a[i], force: f[i], F0: mu.F0 }));
      }
      default: throw new Error(`unknown worker command ${name}`);
    }
  }
}
