/// <reference lib="webworker" />
/**
 * Physics worker: owns the SimCore, advances it in real time × speed with the fixed timestep,
 * and posts body poses + piano events to the main thread ~60 times per second.
 * Slow motion and pause only change how much simulated time is run per wall-clock second;
 * the physics timestep never changes.
 */
import { SimCore } from './sim-core';
import type { FromWorker, ToWorker, ReadyInfo } from './protocol';
import type { PianoEvent } from './piano-action';
import { WorkerCommands } from './worker-commands';
import { ArmCommands } from './arm-commands';

const ctx = self as unknown as DedicatedWorkerGlobalScope;
let core: SimCore | null = null;
let speed = 1;
let paused = false;
let lastWall = 0;
let simDebt = 0; // simulated seconds owed
let lastPost = 0;
let pendingEvents: PianoEvent[] = [];
let stepMsAvg = 0;
let realtimeAvg = 1;
let commands: WorkerCommands | null = null;

function post(msg: FromWorker, transfer: Transferable[] = []) { ctx.postMessage(msg, transfer); }

async function fetchBytes(url: string): Promise<Uint8Array> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`fetch ${url}: ${r.status}`);
  return new Uint8Array(await r.arrayBuffer());
}

async function init(msg: Extract<ToWorker, { type: 'init' }>) {
  post({ type: 'progress', msg: 'Loading model files…', frac: 0.1 });
  const xml = await (await fetch(msg.scene.xmlUrl)).text();
  const files: Record<string, Uint8Array> = {};
  const entries = Object.entries(msg.scene.files);
  let i = 0;
  await Promise.all(entries.map(async ([path, url]) => {
    files[path] = await fetchBytes(url);
    i++;
    if (i % 8 === 0) post({ type: 'progress', msg: `Loading meshes ${i}/${entries.length}…`, frac: 0.1 + 0.4 * (i / entries.length) });
  }));
  post({ type: 'progress', msg: 'Compiling MuJoCo model…', frac: 0.55 });
  core = await SimCore.create({ xml, files, wasmUrl: msg.wasmUrl });
  const hill = msg.scene.hillUrl ? await (await fetch(msg.scene.hillUrl)).json() : undefined;
  commands = core.id('body', 'humerus_r') >= 0 ? new ArmCommands(core, hill) : new WorkerCommands(core);
  core.settle(0.3);
  post({ type: 'progress', msg: 'Computing the resting posture (inverse kinematics)…', frac: 0.8 });
  commands.afterInit();
  const bodies: string[] = [];
  for (let b = 0; b < core.model.nbody; b++) bodies.push(core.mj.mj_id2name(core.model, core.mj.mjtObj.mjOBJ_BODY.value, b) ?? '');
  const info: ReadyInfo = {
    nbody: core.model.nbody,
    bodies,
    keys: core.piano.keys.map((k) => ({ midi: k.midi, key: core!.id('body', `key_${k.midi}`), hammer: core!.id('body', `hammer_${k.midi}`), damper: core!.id('body', `damper_${k.midi}`) })),
    dt: core.dt,
    extra: commands.readyExtra(),
  };
  post({ type: 'ready', info });
  lastWall = performance.now();
  tick();
}

function sendFrame() {
  if (!core) return;
  const nb = core.model.nbody;
  const xpos = new Float32Array(3 * nb), xquat = new Float32Array(4 * nb);
  const sp = core.data.xpos, sq = core.data.xquat;
  for (let i = 0; i < 3 * nb; i++) xpos[i] = sp[i];
  for (let i = 0; i < 4 * nb; i++) xquat[i] = sq[i];
  const extra = commands?.frameExtra();
  post({
    type: 'frame', t: core.time, xpos, xquat, events: pendingEvents,
    stats: { stepMs: stepMsAvg, realtime: realtimeAvg, speed, paused }, extra,
  }, [xpos.buffer, xquat.buffer]);
  pendingEvents = [];
}

function runSteps(n: number) {
  if (!core || n <= 0) return;
  const t0 = performance.now();
  core.step(n);
  const ms = (performance.now() - t0) / n;
  stepMsAvg = stepMsAvg * 0.9 + ms * 0.1;
  pendingEvents.push(...core.drainEvents());
  commands?.recordEvents(pendingEvents);
}

function tick() {
  if (!core) return;
  const now = performance.now();
  const wall = (now - lastWall) / 1000;
  lastWall = now;
  if (!paused) {
    // Run the owed simulated time, but never block longer than a frame's worth of wall time, so
    // poses still reach the screen at ~60 Hz when the physics cannot keep up (it then runs in
    // smooth slow motion instead of stuttering). The timestep itself never changes.
    simDebt = Math.min(simDebt + wall * speed, 0.1);
    const dt = core.dt;
    const budget = 14; // ms of physics per tick
    const t0 = performance.now();
    let ran = 0;
    while (simDebt >= dt && performance.now() - t0 < budget) {
      const n = Math.min(Math.floor(simDebt / dt), 4);
      runSteps(n); simDebt -= n * dt; ran += n * dt;
    }
    const keeping = wall > 0 ? Math.min(1, ran / (wall * speed)) : 1;
    realtimeAvg = realtimeAvg * 0.9 + 0.1 * keeping;
    if (simDebt > 0.05) simDebt = 0.05; // don't accumulate an ever-growing backlog
  }
  if (now - lastPost > 15 || pendingEvents.length) { sendFrame(); lastPost = now; }
  // yield to incoming messages, then continue at once (setTimeout is clamped to ≥ 4 ms in browsers)
  if (paused || simDebt < (core?.dt ?? 0.001)) setTimeout(tick, 2); else yieldPort.postMessage(0);
}
const yieldChannel = new MessageChannel();
const yieldPort = yieldChannel.port2;
yieldChannel.port1.onmessage = () => tick();

ctx.onmessage = async (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  try {
    switch (m.type) {
      case 'init': await init(m); break;
      case 'speed': speed = m.value; break;
      case 'pause': paused = m.value; simDebt = 0; break;
      case 'step': runSteps(m.n); sendFrame(); break;
      case 'keyForce': { const k = core?.piano.byMidi.get(m.midi); if (k) k.appliedForce = m.force; break; }
      case 'reset': core?.reset(); core?.settle(0.3); commands?.afterReset(); pendingEvents = []; sendFrame(); break;
      case 'cmd': {
        const data = await commands!.run(m.name, m.args, { runSteps, sendFrame });
        post({ type: 'reply', id: m.id, data });
        break;
      }
    }
  } catch (err) {
    post({ type: 'error', message: String((err as Error)?.stack ?? err) });
  }
};
