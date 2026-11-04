/**
 * SimCore — owns one MuJoCo model + data and advances it with a fixed timestep.
 * Pure TypeScript: runs in Node (tests) and in the Web Worker (app). No wall-clock or
 * randomness inside: identical inputs → identical outputs.
 */
import { getMujoco, MJ } from './mujoco-loader';
import { PianoAction, PianoEvent } from './piano-action';

export interface SimCoreOptions {
  xml: string;
  /** extra files (e.g. meshes) written next to the model in MuJoCo's virtual filesystem */
  files?: Record<string, Uint8Array>;
  wasmUrl?: string;
}

let fsCounter = 0;

export class SimCore {
  mj!: MJ;
  model!: MJ;
  data!: MJ;
  piano!: PianoAction;
  dt = 0.001;
  stepCount = 0;
  /** incremented whenever the state is changed outside a step (reset, teleport): observers use it
   *  to know that the stored forces no longer belong to a completed step */
  epoch = 0;
  touch() { this.epoch++; }
  /** hooks run before each mj_step (controllers, presets, muscles) */
  preStep: ((core: SimCore) => void)[] = [];
  postStep: ((core: SimCore) => void)[] = [];

  /** Owned scratch resources, released before the model itself. */
  onDispose: (() => void)[] = [];

  static async create(opts: SimCoreOptions): Promise<SimCore> {
    const core = new SimCore();
    const mj = await getMujoco(opts.wasmUrl);
    core.mj = mj;
    const dir = `/sim${fsCounter++}`;
    mj.FS.mkdir(dir);
    for (const [name, bytes] of Object.entries(opts.files ?? {})) {
      const parts = name.split('/');
      let p = dir;
      for (const d of parts.slice(0, -1)) { p += '/' + d; try { mj.FS.mkdir(p); } catch { /* exists */ } }
      mj.FS.writeFile(`${dir}/${name}`, bytes);
    }
    mj.FS.writeFile(`${dir}/model.xml`, opts.xml);
    core.model = mj.MjModel.from_xml_path(`${dir}/model.xml`);
    core.data = new mj.MjData(core.model);
    core.dt = core.model.opt.timestep;
    core.piano = new PianoAction(mj, core.model);
    mj.mj_forward(core.model, core.data);
    return core;
  }

  get time(): number { return this.data.time; }

  step(n = 1) {
    const { mj, model, data } = this;
    for (let i = 0; i < n; i++) {
      for (const h of this.preStep) h(this);
      this.piano.applyForces(data);
      mj.mj_step(model, data);
      this.stepCount++;
      this.piano.update(data, data.time);
      for (const h of this.postStep) h(this);
    }
  }

  drainEvents(): PianoEvent[] {
    const e = this.piano.events;
    this.piano.events = [];
    return e;
  }

  /** Frees the WASM model and data (tests create many simulations in one process). */
  dispose() {
    for (const release of this.onDispose.splice(0)) release();
    this.preStep.length = 0;
    this.data.delete();
    this.model.delete();
  }

  reset() {
    this.mj.mj_resetData(this.model, this.data);
    this.piano.resetState();
    this.mj.mj_forward(this.model, this.data);
    this.stepCount = 0;
    this.epoch++;
  }

  /** Lets the model settle at rest (keys onto their rails, hammers onto the jacks). */
  settle(seconds = 0.3) {
    this.step(Math.round(seconds / this.dt));
    this.drainEvents();
  }

  id(type: 'body' | 'joint' | 'tendon' | 'geom' | 'actuator' | 'site', name: string): number {
    const T = { body: 'mjOBJ_BODY', joint: 'mjOBJ_JOINT', tendon: 'mjOBJ_TENDON', geom: 'mjOBJ_GEOM', actuator: 'mjOBJ_ACTUATOR', site: 'mjOBJ_SITE' }[type];
    return this.mj.mj_name2id(this.model, this.mj.mjtObj[T].value, name);
  }

  hasNaN(): boolean {
    const q = this.data.qpos, v = this.data.qvel;
    for (let i = 0; i < q.length; i++) if (!Number.isFinite(q[i])) return true;
    for (let i = 0; i < v.length; i++) if (!Number.isFinite(v[i])) return true;
    return false;
  }
}

