/**
 * Commands the main thread (UI and the window.sim test API) can run inside the worker.
 * Scheduled actions are keyed to SIMULATED time, so they're deterministic regardless of
 * frame rate or playback speed.
 */
import type { SimCore } from './sim-core';
import type { PianoEvent } from './piano-action';

interface Scheduled { t: number; fn: () => void }

export class WorkerCommands {
  log: PianoEvent[] = [];
  private schedule: Scheduled[] = [];
  constructor(public core: SimCore) {
    core.preStep.push(() => this.runSchedule());
  }

  afterInit() { /* extended in later phases */ }
  afterReset() { this.log = []; this.schedule = []; }
  readyExtra(): Record<string, unknown> { return {}; }
  frameExtra(): Record<string, unknown> | undefined {
    const c = this.core;
    // key dips (mm) for readouts
    const dips: Record<number, number> = {};
    const qpos = c.data.qpos;
    for (const k of c.piano.keys) {
      const d = k.act.key.frontLever * Math.sin(qpos[k.qKey]);
      if (d > 0.0003 || k.appliedForce) dips[k.midi] = d;
    }
    return { dips };
  }
  recordEvents(ev: PianoEvent[]) { for (const e of ev) if (!this.log.includes(e)) this.log.push(e); if (this.log.length > 5000) this.log.splice(0, 1000); }

  at(t: number, fn: () => void) { this.schedule.push({ t, fn }); this.schedule.sort((a, b) => a.t - b.t); }
  private runSchedule() {
    const t = this.core.time;
    while (this.schedule.length && this.schedule[0].t <= t + 1e-12) this.schedule.shift()!.fn();
  }

  async run(name: string, args: unknown[], h: { runSteps: (n: number) => void; sendFrame: () => void }): Promise<unknown> {
    const c = this.core;
    switch (name) {
      case 'press': {
        // press(midi, forceN, durationMs) — constant-force press with the virtual test finger
        const [midi, force, ms] = args as [number, number, number];
        const k = c.piano.byMidi.get(midi);
        if (!k) return { ok: false };
        k.appliedForce = force;
        this.at(c.time + ms / 1000, () => { k.appliedForce = 0; });
        return { ok: true };
      }
      case 'seek': {
        // run (fast) until simulated time t
        const [t] = args as [number];
        const n = Math.max(0, Math.round((t - c.time) / c.dt));
        h.runSteps(n);
        h.sendFrame();
        return { t: c.time };
      }
      case 'events': return this.log;
      case 'keyState': {
        const [midis] = args as [number[]];
        return midis.map((m) => {
          const k = c.piano.byMidi.get(m);
          if (!k) return null;
          const A = c.piano.A;
          return {
            midi: m,
            dip: k.act.key.frontLever * Math.sin(c.data.qpos[k.qKey]),
            hammerGap: A.crownTop(k.act.phiStrike) - A.crownTop(c.data.qpos[k.qHam]),
            escaped: k.escaped,
            damper: k.qDamp >= 0 ? c.data.qpos[k.qDamp] : null,
          };
        });
      }
      case 'time': return c.time;
      case 'bench': {
        // raw MuJoCo step vs. full step (hooks + piano + muscles), state restored afterwards
        const { mj, model, data } = c;
        const qpos = Float64Array.from(data.qpos), qvel = Float64Array.from(data.qvel), act = Float64Array.from(data.act);
        const n = (args[0] as number) ?? 500;
        let t0 = performance.now(); for (let i = 0; i < n; i++) mj.mj_step(model, data); const raw = (performance.now() - t0) / n;
        data.qpos.set(qpos); data.qvel.set(qvel); data.act.set(act);
        t0 = performance.now(); c.step(n); const full = (performance.now() - t0) / n;
        t0 = performance.now(); for (let i = 0; i < n; i++) mj.mj_fwdPosition(model, data); const pos = (performance.now() - t0) / n;
        data.qpos.set(qpos); data.qvel.set(qvel); data.act.set(act); mj.mj_forward(model, data);
        return { raw, full, fwdPosition: pos };
      }
      default: return this.extended(name, args, h);
    }
  }

  /** Hook for later phases (arm, muscles, presets). */
  protected extended(name: string, _args: unknown[], _h: unknown): unknown {
    throw new Error(`unknown worker command ${name}`);
  }
}
