/**
 * Application entry: renderer + physics worker + audio + UI + window.sim test API.
 */
import * as THREE from 'three';
import { Renderer, Quality, CAMERA_PRESETS } from './render/renderer';
import { createMaterials } from './render/materials';
import { buildPianoVisual } from './render/piano-model';
import { PianoAudio } from './audio/piano-audio';
import { SimClient } from './sim-client';
import { Panel } from './ui/panel';
import type { FrameMsg } from './physics/protocol';
import type { PianoEvent, StrikeEvent } from './physics/piano-action';
import { noteName } from './shared/keyboard';
import { buildArmVisual, buildBench } from './render/arm-view';
import type { MeshGeomInfo, MuscleMeta } from './physics/arm-commands';
import { buildPosePanel } from './ui/pose-panel';
import { buildMusclePanel } from './ui/muscle-panel';
import { MuscleView } from './render/muscle-view';
import { buildTechniquePanel } from './ui/technique-panel';

const params = new URLSearchParams(location.search);
const canvas = document.getElementById('view') as HTMLCanvasElement;
const loadingMsg = document.getElementById('loading-msg')!;
const loadingBar = document.getElementById('loading-bar')!;
const setLoading = (msg: string, frac: number) => { loadingMsg.textContent = msg; loadingBar.style.width = `${Math.round(frac * 100)}%`; };

const R = new Renderer(canvas);
// photographic finishing done in CSS (costs no GPU time): a soft vignette and a fine film grain
{
  const v = document.createElement('div');
  v.style.cssText = 'position:fixed;inset:0;pointer-events:none;background:radial-gradient(ellipse at 50% 50%, rgba(0,0,0,0) 55%, rgba(0,0,0,0.22) 100%)';
  const g = document.createElement('canvas'); g.width = g.height = 128;
  const gx = g.getContext('2d')!; const im = gx.createImageData(128, 128);
  let sd = 1; for (let i = 0; i < im.data.length; i += 4) { sd = (sd * 16807) % 2147483647; const n = sd % 255; im.data[i] = im.data[i + 1] = im.data[i + 2] = n; im.data[i + 3] = 255; }
  gx.putImageData(im, 0, 0);
  const grain = document.createElement('div');
  grain.style.cssText = `position:fixed;inset:-50%;pointer-events:none;opacity:0.02;mix-blend-mode:overlay;background-image:url(${g.toDataURL()});animation:grain 0.8s steps(4) infinite`;
  const st = document.createElement('style');
  st.textContent = '@keyframes grain{0%{transform:translate(0,0)}25%{transform:translate(-5%,3%)}50%{transform:translate(4%,-4%)}75%{transform:translate(-3%,-2%)}100%{transform:translate(0,0)}}';
  document.head.append(st);
  document.body.insertBefore(grain, document.getElementById('ui'));
  document.body.insertBefore(v, grain);
}
const mats = createMaterials();
R.setFloorMaterial(mats.floor);
const piano = buildPianoVisual(mats);
R.mjRoot.add(piano.group);
R.onCutaway = (on) => piano.setCutaway(on);
R.onActionView = (x) => piano.setActionView(x);
R.onHideCase = (on) => piano.setHideCase(on);
const audio = new PianoAudio();

const sceneName = params.get('scene') ?? 'arm';
async function sceneSpec() {
  if (sceneName === 'piano') return { xmlUrl: '/model/piano_only.xml', files: {} };
  const list = (await (await fetch('/model/arm_scene.files.json')).json()) as string[];
  return { xmlUrl: '/model/arm_scene.xml', files: Object.fromEntries(list.map((f) => [f, `/model/${f}`])), hillUrl: '/model/hill_muscles.json' };
}
const client = new SimClient(await sceneSpec());
client.onProgress = (m, f) => setLoading(m, 0.1 + 0.8 * f);
client.onError = (m) => { console.error(m); setLoading(`Error: ${m.split('\n')[0]}`, 1); };

/** body id → Object3D posed from MuJoCo every frame */
const posed = new Map<number, THREE.Object3D>();
const eventLog: PianoEvent[] = [];
let lastStrike: StrikeEvent | null = null;
let frameCount = 0;
let totalFrames = 0;
let fpsT0 = performance.now(), fps = 0;

let muscleView: MuscleView | null = null;
let pendingMuscles: { num: Uint8Array; pts: Float32Array; act: Float32Array } | null = null;
const perf = { applyMs: 0, renderMs: 0, n: 0, frames: 0 };
let lastFrameT = -1;
function applyFrame(f: FrameMsg) {
  const tA = performance.now();
  perf.frames++;
  const mx = f.extra as { paths?: { num: Uint8Array; pts: Float32Array }; act?: Float32Array } | undefined;
  if (mx?.paths && mx.act) pendingMuscles = { num: mx.paths.num, pts: mx.paths.pts, act: mx.act }; // drawn once per rendered frame
  for (const [id, o] of posed) {
    o.position.set(f.xpos[3 * id], f.xpos[3 * id + 1], f.xpos[3 * id + 2]);
    o.quaternion.set(f.xquat[4 * id + 1], f.xquat[4 * id + 2], f.xquat[4 * id + 3], f.xquat[4 * id]);
  }
  piano.updateInstances();
  if (f.t !== lastFrameT) { lastFrameT = f.t; R.invalidate(); }
  for (const e of f.events) {
    eventLog.push(e);
    if (e.type === 'strike') { audio.noteOn(e.midi, e.hammerVel); lastStrike = e; }
    else if (e.type === 'damp') audio.noteOff(e.midi);
  }
  if (eventLog.length > 4000) eventLog.splice(0, 1000);
  perf.applyMs += performance.now() - tA;
}

// ------------------------------------------------------------------ UI
const left = new Panel('Simulation', 'left');
const sPlay = left.section('Playback');
const speedBtns = sPlay.buttons([
  { label: '1×', id: '1', onClick: () => client.send({ type: 'speed', value: 1 }) },
  { label: '0.25×', id: '0.25', onClick: () => client.send({ type: 'speed', value: 0.25 }) },
  { label: '0.1×', id: '0.1', onClick: () => client.send({ type: 'speed', value: 0.1 }) },
], true);
speedBtns.select('1');
let paused = false;
const pauseBtns = sPlay.buttons([
  { label: '⏸ Pause', onClick: () => setPaused(!paused) },
  { label: '⏭ Step 1 ms', onClick: () => { setPaused(true); client.send({ type: 'step', n: 1 }); } },
  { label: '↺ Reset', onClick: () => client.send({ type: 'reset' }) },
]);
function setPaused(p: boolean) {
  paused = p;
  client.send({ type: 'pause', value: p });
  pauseBtns.buttons[0].textContent = p ? '▶ Play' : '⏸ Pause';
  pauseBtns.buttons[0].classList.toggle('on', p);
}
const sView = left.section('Camera');
const camBtns = sView.buttons(Object.keys(CAMERA_PRESETS).map((k) => ({ label: k, id: k, onClick: () => R.applyPreset(k) })), true);
camBtns.select('pianist');
const sQ = left.section('Quality');
const qBtns = sQ.buttons((['low', 'medium', 'high'] as Quality[]).map((q) => ({ label: q, id: q, onClick: () => { R.autoQuality = false; R.setQuality(q); } })), true);
R.onAutoQuality = (q) => qBtns.select(q);
// frame rate: 'auto' drops to 30 fps while the physics is behind real time (more power for the physics)
const fpsBtns = sQ.buttons([
  { label: 'fps auto', id: 'auto', onClick: () => { fpsCap = null; } },
  { label: '60 fps', id: '60', onClick: () => { fpsCap = '60'; } },
], true);
fpsBtns.select(params.get('fps') === '60' ? '60' : 'auto');
const sSound = left.section('Sound');
const soundBtns = sSound.buttons([{ label: '🔊 Enable sound', onClick: () => enableSound() }]);
const soundNote = sSound.note('Salamander Grand Piano V3 samples (A. Holm, CC-BY 3.0). Sound starts only when a simulated hammer hits its string.');
async function enableSound() {
  soundBtns.buttons[0].textContent = 'loading samples…';
  audio.onProgress = (f) => { soundBtns.buttons[0].textContent = f < 1 ? `loading ${Math.round(f * 100)}%` : '🔊 Sound on'; };
  await audio.enable();
  soundBtns.buttons[0].classList.add('on');
  soundBtns.buttons[0].textContent = '🔊 Sound on';
  void soundNote;
}
const sPress = left.section('Press a key (virtual finger)');
let pressForce = 6;
let pressMode: 'hold' | 'tap' = 'hold';
sPress.slider('force', 0.5, 40, 0.5, pressForce, (v) => (pressForce = v), (v) => `${v.toFixed(1)} N`);
sPress.buttons([
  { label: 'hold while mouse down', id: 'hold', onClick: () => (pressMode = 'hold') },
  { label: 'tap 300 ms', id: 'tap', onClick: () => (pressMode = 'tap') },
], true).select('hold');
sPress.note('Click a key: a constant force (with fingertip damping) pushes it at the playing point. ≈0.49 N = 50 g (the down-weight). Shift-click = test mass in grams equal to force×102.');

const right = new Panel('Readouts', 'right');
const sStats = right.section('Simulation');
const statsKV = sStats.kv();
const sStrike = right.section('Last hammer strike');
const strikeKV = sStrike.kv();
const sKeys = right.section('Keys moving');
const keysKV = sKeys.kv();

function updateReadouts() {
  const f = client.latest;
  if (!f) return;
  statsKV.set([
    ['sim time', `${f.t.toFixed(3)} s`],
    ['speed', f.stats.paused ? 'paused' : `${f.stats.speed}×`],
    ['physics step', `${f.stats.stepMs.toFixed(3)} ms (dt ${(client.info?.dt ?? 0) * 1000} ms)`],
    ['keeping up', `${Math.round(Math.min(1, f.stats.realtime) * 100)} %`],
    ['render', `${fps.toFixed(0)} fps · ${R.quality}${physicsPriority ? ' · physics priority' : ''}`],
  ]);
  if (lastStrike) strikeKV.set([
    ['key', noteName(lastStrike.midi)],
    ['hammer velocity', `${lastStrike.hammerVel.toFixed(2)} m/s`],
    ['key velocity', `${lastStrike.keyVel.toFixed(3)} m/s`],
    ['at', `${lastStrike.t.toFixed(3)} s`],
  ]);
  const dips = (f.extra?.dips ?? {}) as Record<string, number>;
  const ent = Object.entries(dips).slice(0, 6).map(([m, d]) => [noteName(Number(m)), `${(d * 1000).toFixed(2)} mm`] as [string, string]);
  keysKV.set(ent.length ? ent : [['—', '']]);
}

// ------------------------------------------------------------------ key pressing with the mouse
const ray = new THREE.Raycaster();
let heldKey: number | null = null;
canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  const r = canvas.getBoundingClientRect();
  ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), R.camera);
  const hit = ray.intersectObjects(piano.keyPickMeshes, false)[0];
  if (!hit) return;
  const midi = hit.object.userData.midi as number;
  R.controls.enabled = false;
  const force = e.shiftKey ? (pressForce * 102 / 1000) * 9.81 : pressForce;
  if (pressMode === 'tap') { client.cmd('press', midi, force, 300); }
  else { heldKey = midi; client.send({ type: 'keyForce', midi, force }); }
});
window.addEventListener('pointerup', () => {
  R.controls.enabled = true;
  if (heldKey !== null) { client.send({ type: 'keyForce', midi: heldKey, force: 0 }); heldKey = null; }
});
window.addEventListener('keydown', (e) => {
  if (e.key === ' ') { setPaused(!paused); e.preventDefault(); }
  if (e.key === '1') { client.send({ type: 'speed', value: 1 }); speedBtns.select('1'); }
  if (e.key === '2') { client.send({ type: 'speed', value: 0.25 }); speedBtns.select('0.25'); }
  if (e.key === '3') { client.send({ type: 'speed', value: 0.1 }); speedBtns.select('0.1'); }
});

// ------------------------------------------------------------------ boot
client.onFrame = applyFrame;
client.ready.then(async (info) => {
  const extra = info.extra as { presets?: { id: string; label: string; text: string }[]; meshes?: MeshGeomInfo[]; muscles?: MuscleMeta[]; joints?: { name: string; lo: number; hi: number; group: string; label: string }[]; rest?: Record<string, number> };
  if (extra?.meshes) {
    const armV = buildArmVisual(extra.meshes, info.bodies);
    R.mjRoot.add(armV.group);
    for (const [id, o] of armV.bodies) posed.set(id, o);
    const benchId = info.bodies.indexOf('bench');
    const benchY = benchId >= 0 && client.latest ? client.latest.xpos[3 * benchId + 1] : -0.33;
    R.mjRoot.add(buildBench(benchY, mats));
    (window as unknown as { __armVisual: unknown }).__armVisual = armV;
    const headParts: THREE.Object3D[] = [];
    armV.group.traverse((o) => { if (/skull|jaw|cervical/.test(o.name)) headParts.push(o); });
    R.onEyes = (on) => headParts.forEach((o) => { o.visible = !on; });
    R.onEyes(R.camera.fov === CAMERA_PRESETS.pianist.fov);
    if (extra.joints && extra.rest) buildPosePanel(client, extra.joints, extra.rest);
    if (extra.muscles?.length) {
      muscleView = new MuscleView(extra.muscles);
      R.mjRoot.add(muscleView.group);
      buildMusclePanel(client, extra.muscles, muscleView);
    }
    if (extra.presets?.length) {
      const tp = buildTechniquePanel(client, extra.presets);
      tp.root.classList.add('collapsed');
    }
  }
  info.keys.forEach((k) => {
    const ko = piano.keys.get(k.midi); if (ko && k.key >= 0) posed.set(k.key, ko);
    const ho = piano.hammers.get(k.midi); if (ho && k.hammer >= 0) posed.set(k.hammer, ho);
    const dO = piano.dampers.get(k.midi); if (dO && k.damper >= 0) posed.set(k.damper, dO);
  });
  setLoading('Loading lighting…', 0.95);
  await R.envLoaded;
  const q = (params.get('quality') as Quality) ?? (navigator.hardwareConcurrency >= 8 ? 'medium' : 'low');
  R.setQuality(q); qBtns.select(q);
  if (params.get('quality')) R.autoQuality = false;
  const view = params.get('view') ?? 'pianist';
  R.applyPreset(view, 0); camBtns.select(view);
  if (params.get('paused') === '1') setPaused(true);
  if (params.get('ui') === '0') document.getElementById('ui')!.style.display = 'none';
  document.getElementById('loading')!.classList.add('hide');
  (window as unknown as { __ready: boolean }).__ready = true;
});

const renderOff = params.get('render') === '0';
// Rendering is on demand (new physics state, camera motion, UI input). While the physics cannot keep
// up with real time, frames are capped at 30 fps unless the user is interacting: on a laptop the
// renderer and the physics worker share one power budget, and the physics is what matters.
let fpsCap = params.get('fps');
let lastInput = 0;
for (const ev of ['pointerdown', 'pointermove', 'wheel', 'keydown', 'click', 'input'] as const) {
  window.addEventListener(ev, (e) => { if (ev !== 'pointermove' || (e as PointerEvent).buttons) lastInput = performance.now(); R.invalidate(); }, { passive: true, capture: true });
}
let physicsPriority = false;
function loop() {
  requestAnimationFrame(loop);
  if (renderOff) return; // ?render=0: diagnostic, physics only
  const st = client.latest?.stats;
  const now0 = performance.now();
  physicsPriority = fpsCap !== '60' && (fpsCap === '30' || (!!st && !st.paused && st.realtime < 0.9 && now0 - lastInput > 400));
  const tR = performance.now();
  if (muscleView && pendingMuscles) { muscleView.update(pendingMuscles.num, pendingMuscles.pts, pendingMuscles.act); pendingMuscles = null; R.invalidate(); }
  if (!R.frame(physicsPriority ? 33.3 : 0)) return;
  perf.renderMs += performance.now() - tR; perf.n++;
  frameCount++;
  totalFrames++;
}
setInterval(() => { const now = performance.now(); fps = (frameCount * 1000) / (now - fpsT0); frameCount = 0; fpsT0 = now; updateReadouts(); }, 500);
loop();

// ------------------------------------------------------------------ test API (used by scripts/shots.ts)
const api = {
  ready: () => (window as unknown as { __ready?: boolean }).__ready === true,
  view: (name: string) => { R.applyPreset(name, 0); camBtns.select(name); },
  quality: (q: Quality) => { R.setQuality(q); qBtns.select(q); },
  pause: (p: boolean) => setPaused(p),
  speed: (v: number) => client.send({ type: 'speed', value: v }),
  press: (midi: number, force: number, ms: number) => client.cmd('press', midi, force, ms),
  keyForce: (midi: number, force: number) => client.send({ type: 'keyForce', midi, force }),
  seek: (t: number) => client.cmd('seek', t),
  time: () => client.cmd<number>('time'),
  keyState: (midis: number[]) => client.cmd('keyState', midis),
  events: () => client.cmd('events'),
  reset: () => client.send({ type: 'reset' }),
  frames: () => totalFrames,
  /** main-thread cost per rendered frame / per physics frame message (ms), since the last call */
  perf: () => { const r = { renderCpuMs: perf.renderMs / Math.max(1, perf.n), applyFrameMs: perf.applyMs / Math.max(1, perf.frames), frameMsgs: perf.frames, renders: perf.n }; perf.applyMs = perf.renderMs = 0; perf.n = perf.frames = 0; return r; },
  stats: () => client.latest?.stats,
  cmd: (name: string, ...args: unknown[]) => client.cmd(name, ...args),
  scene: sceneName,
  three: { R, piano, get muscles() { return muscleView; } },
};
(window as unknown as { sim: typeof api }).sim = api;
