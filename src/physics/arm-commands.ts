/** Worker commands for the arm scene (pose servos, posture tools, mesh export for rendering). */
import { WorkerCommands } from './worker-commands';
import { Arm } from './arm';
import { fiveFingerPosture } from './postures';
import type { SimCore } from './sim-core';

export interface MeshGeomInfo {
  name: string; body: number; pos: number[]; quat: number[];
  vert: Float32Array; face: Uint32Array; rgba: number[]; group: number;
}

export class ArmCommands extends WorkerCommands {
  arm: Arm;
  restPosture: Record<string, number> = {};
  constructor(core: SimCore) {
    super(core);
    this.arm = new Arm(core);
  }

  afterInit() {
    // default: pose servos hold the five-finger position on C–G (computed by IK on this model)
    this.restPosture = fiveFingerPosture(this.arm).q;
    this.arm.teleport(this.restPosture);
    this.arm.setTargets(this.restPosture);
    this.arm.setServos(true);
    this.core.settle(0.3);
  }
  afterReset() {
    super.afterReset();
    this.arm.teleport(this.restPosture);
    this.arm.setTargets(this.restPosture);
    this.arm.setServos(this.arm.servosOn);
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
    return {
      meshes,
      joints: this.arm.joints.map((j) => ({ name: j.name, lo: j.lo, hi: j.hi, group: j.group, label: j.label })),
      rest: this.restPosture,
    };
  }

  frameExtra() {
    return { ...super.frameExtra(), angles: this.arm.angles(), servos: this.arm.servosOn };
  }

  protected extended(name: string, args: unknown[]): unknown {
    switch (name) {
      case 'setTargets': this.arm.setTargets(args[0] as Record<string, number>); return true;
      case 'servos': this.arm.setServos(args[0] as boolean); return true;
      case 'teleport': this.arm.teleport(args[0] as Record<string, number>); this.arm.setTargets(args[0] as Record<string, number>); return true;
      case 'angles': return this.arm.angles();
      case 'girdle': this.arm.setGirdle(args[0] as number, args[1] as number); return true;
      case 'rest': return this.restPosture;
      default: throw new Error(`unknown worker command ${name}`);
    }
  }
}
