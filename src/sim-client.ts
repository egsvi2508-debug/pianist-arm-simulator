/** Main-thread side of the physics worker. */
import wasmUrl from '@mujoco/mujoco/mujoco.wasm?url';
import type { FrameMsg, FromWorker, ReadyInfo, SceneSpec, ToWorker } from './physics/protocol';

export class SimClient {
  worker: Worker;
  info: ReadyInfo | null = null;
  latest: FrameMsg | null = null;
  onFrame: (f: FrameMsg) => void = () => {};
  onProgress: (msg: string, frac: number) => void = () => {};
  onError: (msg: string) => void = (m) => console.error(m);
  private nextId = 1;
  private pending = new Map<number, (d: unknown) => void>();
  private readyResolve!: (i: ReadyInfo) => void;
  ready: Promise<ReadyInfo>;

  constructor(scene: SceneSpec) {
    this.worker = new Worker(new URL('./physics/worker.ts', import.meta.url), { type: 'module' });
    this.ready = new Promise((r) => (this.readyResolve = r));
    this.worker.onmessage = (e: MessageEvent<FromWorker>) => this.handle(e.data);
    this.worker.onerror = (e) => this.onError(String(e.message));
    this.send({ type: 'init', scene, wasmUrl: new URL(wasmUrl, location.href).href });
  }

  private handle(m: FromWorker) {
    switch (m.type) {
      case 'ready': this.info = m.info; this.readyResolve(m.info); break;
      case 'progress': this.onProgress(m.msg, m.frac); break;
      case 'frame': this.latest = m; this.onFrame(m); break;
      case 'reply': { const r = this.pending.get(m.id); this.pending.delete(m.id); r?.(m.data); break; }
      case 'error': this.onError(m.message); break;
    }
  }

  send(m: ToWorker) { this.worker.postMessage(m); }
  cmd<T = unknown>(name: string, ...args: unknown[]): Promise<T> {
    const id = this.nextId++;
    return new Promise((res) => { this.pending.set(id, res as (d: unknown) => void); this.send({ type: 'cmd', id, name, args }); });
  }
}
