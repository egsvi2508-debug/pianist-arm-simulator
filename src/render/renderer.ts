/**
 * Three.js renderer, environment, lights, post-processing and cameras.
 * Quality settings change rendering only — never physics.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';

export type Quality = 'low' | 'medium' | 'high';

export interface CameraPreset {
  pos: [number, number, number]; target: [number, number, number]; fov: number;
  /** hide the key slip / keybed (view from under the keys) */
  cutaway?: boolean;
  /** action view: hide the case and all keys/hammers/dampers right of this x */
  actionX?: number;
  /** first-person view from the pianist's eyes: the head is hidden */
  eyes?: boolean;
  /** hide the piano case (lid, desk, rim…) so the pianist can be studied from the front */
  hideCase?: boolean;
}
/** Camera presets in MuJoCo world coordinates (z up). */
export const CAMERA_PRESETS: Record<string, CameraPreset> = {
  pianist: { pos: [0.02, -0.27, 1.3], target: [0.06, 0.16, 0.78], fov: 62, eyes: true },
  side: { pos: [0.95, -0.12, 0.98], target: [0.12, 0.02, 0.8], fov: 34 },
  hand: { pos: [0.28, -0.16, 0.86], target: [0.02, 0.06, 0.74], fov: 38 },
  under: { pos: [0.12, -0.3, 0.665], target: [0.02, 0.1, 0.73], fov: 38, cutaway: true },
  top: { pos: [0.08, -0.08, 1.45], target: [0.08, 0.06, 0.73], fov: 42 },
  overview: { pos: [3.3, -2.9, 2.0], target: [-0.05, 0.75, 0.75], fov: 30 },
  front: { pos: [0.0, -2.4, 1.25], target: [0.0, 0.4, 0.8], fov: 32 },
  interior: { pos: [1.25, 0.55, 1.62], target: [0.0, 0.75, 0.86], fov: 42 },
  action: { pos: [0.5, 0.2, 0.81], target: [0.15, 0.27, 0.785], fov: 40, actionX: 0.1647 },
  'arm-front': { pos: [0.32, 0.62, 1.02], target: [0.08, -0.25, 0.92], fov: 42, hideCase: true },
  'arm-side': { pos: [1.05, -0.2, 1.0], target: [0.12, -0.17, 0.9], fov: 40 },
  'arm-top': { pos: [0.13, -0.14, 1.95], target: [0.13, -0.12, 0.85], fov: 40 },
};

/** MuJoCo (z-up) → Three.js (y-up): x→x, y→−z, z→y */
export const mjToThree = (p: [number, number, number]) => new THREE.Vector3(p[0], p[2], -p[1]);

export class Renderer {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  /** everything posed in MuJoCo coordinates goes under this group */
  mjRoot = new THREE.Group();
  keyLight: THREE.DirectionalLight;
  quality: Quality = 'medium';
  /** render scale (fraction of the device pixel ratio), adapted at runtime to hold ~60 fps */
  renderScale = 1;
  dynamicResolution = true;
  private frameNo = 0;
  /** drop from medium to low automatically when even the lowest render scale is too slow */
  autoQuality = true;
  onAutoQuality: ((q: Quality) => void) | null = null;
  private slowWindows = 0;
  private frameTimes: number[] = [];
  private lastFrame = performance.now();
  private composer: EffectComposer | null = null;
  private gtao: GTAOPass | null = null;
  private floor: THREE.Mesh | null = null;
  private camAnim: { from: CameraPreset; to: CameraPreset; t0: number; dur: number } | null = null;
  envLoaded: Promise<void>;
  softboxes: THREE.RectAreaLight[] = [];

  constructor(public canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: false });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.AgXToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.01, 60);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 0.08;
    this.controls.maxDistance = 12;
    this.mjRoot.rotation.x = -Math.PI / 2;
    this.scene.add(this.mjRoot);

    // key light: warm stage light from above, front-left; shadows focused on keyboard + arm
    this.keyLight = new THREE.DirectionalLight(0xfff6ec, 2.6);
    this.keyLight.position.copy(mjToThree([-1.4, -1.6, 3.2]));
    this.keyLight.target.position.copy(mjToThree([0.1, 0.0, 0.8]));
    this.keyLight.castShadow = true;
    const sc = this.keyLight.shadow.camera;
    // frustum covers the whole piano and the pianist so no shadow is cut off
    sc.left = -1.6; sc.right = 1.6; sc.top = 1.7; sc.bottom = -1.7; sc.near = 1.0; sc.far = 8;
    this.keyLight.shadow.bias = -0.0002;
    this.keyLight.shadow.normalBias = 0.002;
    this.keyLight.shadow.radius = 3;
    this.scene.add(this.keyLight, this.keyLight.target);
    this.envLoaded = this.loadEnvironment();
    this.addFloor();
    this.setQuality('medium');
    this.applyPreset('pianist', 0);
    window.addEventListener('resize', () => this.resize());
    this.resize();
  }

  private async loadEnvironment() {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const loader = new HDRLoader().setDataType(THREE.FloatType);
    const hdr = await loader.loadAsync(this.quality === 'low' ? '/env/music_hall_01_1k.hdr' : '/env/music_hall_01_2k.hdr');
    whiteBalance(hdr.image.data as Float32Array, 0.3);
    paintStripLights(hdr.image.data as Float32Array, hdr.image.width, hdr.image.height, -Math.PI * 0.5);
    hdr.needsUpdate = true;
    hdr.mapping = THREE.EquirectangularReflectionMapping;
    const env = pmrem.fromEquirectangular(hdr).texture;
    this.scene.environment = env;
    this.scene.environmentIntensity = 0.55;
    // background: a pre-blurred, white-balanced LDR copy of the same panorama (a plain texture
    // lookup is far cheaper than sampling the blurred HDR per pixel)
    const bg = await new THREE.TextureLoader().loadAsync('/env/music_hall_01_bg.jpg');
    bg.mapping = THREE.EquirectangularReflectionMapping;
    bg.colorSpace = THREE.SRGBColorSpace;
    this.scene.background = bg;
    this.scene.backgroundIntensity = 0.7;
    hdr.dispose();
    // rotate so the hall's organ/stage end is behind the piano
    this.scene.backgroundRotation.set(0, Math.PI * 0.5, 0);
    this.scene.environmentRotation.set(0, Math.PI * 0.5, 0);
    pmrem.dispose();
  }

  private addFloor() {
    // stage floor: parquet disc that fades out into the blurred hall background
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const g = c.getContext('2d')!;
    const grad = g.createRadialGradient(128, 128, 30, 128, 128, 128);
    grad.addColorStop(0, '#fff'); grad.addColorStop(0.55, '#fff'); grad.addColorStop(1, '#000');
    g.fillStyle = grad; g.fillRect(0, 0, 256, 256);
    const alpha = new THREE.CanvasTexture(c);
    const geo = new THREE.CircleGeometry(7, 96);
    this.floor = new THREE.Mesh(geo, new THREE.MeshStandardMaterial());
    this.floor.receiveShadow = true;
    this.floor.position.z = 0;
    this.floor.userData.alphaMap = alpha;
    this.mjRoot.add(this.floor);
  }

  setFloorMaterial(m: THREE.MeshStandardMaterial) {
    if (!this.floor) return;
    m.alphaMap = this.floor.userData.alphaMap;
    m.transparent = true;
    m.depthWrite = true;
    this.floor.material = m;
  }

  setQuality(q: Quality) {
    this.quality = q;
    this.renderScale = q === 'high' ? 1 : q === 'medium' ? 0.85 : 0.7;
    this.applyPixelRatio();
    const size = q === 'high' ? 4096 : q === 'medium' ? 2048 : 1024;
    this.keyLight.shadow.mapSize.set(size, size);
    this.keyLight.shadow.map?.dispose();
    this.keyLight.shadow.map = null as unknown as THREE.WebGLRenderTarget;
    this.renderer.shadowMap.type = THREE.PCFShadowMap; // with shadow.radius → soft-edged PCF
    this.keyLight.shadow.radius = q === 'low' ? 2 : 4;
    this.keyLight.shadow.blurSamples = q === 'high' ? 16 : 8;
    this.buildComposer();
    this.resize();
  }

  private baseDpr() { return Math.min(window.devicePixelRatio || 1, this.quality === 'high' ? 1.5 : 1); }
  private applyPixelRatio() {
    this.renderer.setPixelRatio(this.baseDpr() * this.renderScale);
    this.resize();
  }
  /** Adapts the render scale to keep the frame time near 16.7 ms (low/medium only). */
  private adaptResolution() {
    const now = performance.now();
    // only intervals between back-to-back drawn frames measure the frame cost (on-demand rendering)
    const consecutive = this.renderedLastRaf;
    this.renderedLastRaf = true;
    const dtF = now - this.lastFrame;
    this.lastFrame = now;
    if (!consecutive || dtF > 100) return;
    this.frameTimes.push(dtF);
    if (this.frameTimes.length < 30) return;
    const sorted = [...this.frameTimes].sort((a, b) => a - b);
    const med = sorted[15];
    this.frameTimes = [];
    if (!this.dynamicResolution || this.quality === 'high') return;
    const lo = this.quality === 'medium' ? 0.6 : 0.5, hi = this.quality === 'medium' ? 1 : 0.8;
    let s = this.renderScale;
    if (med > 19) s = Math.max(lo, s * 0.9);
    else if (med < 15.5) s = Math.min(hi, s * 1.05);
    if (Math.abs(s - this.renderScale) > 0.01) { this.renderScale = s; this.applyPixelRatio(); }
    // still slow at the lowest render scale → step down one quality level (once per level)
    if (this.autoQuality && this.quality === 'medium' && s <= lo + 1e-6 && med > 24) {
      if (++this.slowWindows >= 3) { this.slowWindows = 0; this.setQuality('low'); this.onAutoQuality?.('low'); }
    } else this.slowWindows = 0;
  }

  private buildComposer() {
    this.composer?.dispose();
    this.composer = null;
    this.gtao = null;
    // low & medium render straight to the canvas (hardware MSAA); high adds GTAO + SMAA
    if (this.quality !== 'high') return;
    const w = this.canvas.clientWidth || 1280, h = this.canvas.clientHeight || 720;
    const composer = new EffectComposer(this.renderer, new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: 0 }));
    composer.addPass(new RenderPass(this.scene, this.camera));
    if (this.quality === 'high') {
      // ambient occlusion only on high: GTAO re-renders the scene for normals, too costly for iGPUs
      const f = 1;
      const gtao = new GTAOPass(this.scene, this.camera, Math.round(w * f), Math.round(h * f));
      gtao.updateGtaoMaterial({ radius: 0.06, distanceExponent: 1.5, thickness: 1.2, scale: 1.0, samples: this.quality === 'high' ? 16 : 8 });
      gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: this.quality === 'high' ? 16 : 8 });
      gtao.blendIntensity = 0.85;
      composer.addPass(gtao);
      this.gtao = gtao;
    }
    composer.addPass(new OutputPass());
    composer.addPass(new SMAAPass());
    this.composer = composer;
  }

  resize() {
    this.dirty = true;
    const w = this.canvas.clientWidth || window.innerWidth, h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.composer) { this.composer.setPixelRatio(this.renderer.getPixelRatio()); this.composer.setSize(w, h); }
  }

  /** called with true when a cutaway preset (view from under the keys) is selected */
  onCutaway: (on: boolean) => void = () => {};
  onActionView: (maxX: number | null) => void = () => {};
  onEyes: (on: boolean) => void = () => {};
  onHideCase: (on: boolean) => void = () => {};

  applyPreset(name: string, durationMs = 700) {
    const p = CAMERA_PRESETS[name];
    if (!p) return;
    this.onCutaway(!!p.cutaway);
    this.onHideCase(!!p.hideCase); // before the action view, which hides its own subset
    this.onActionView(p.actionX ?? null);
    this.onEyes(!!p.eyes);
    // neutral, dim surround for the technical action view
    this.scene.backgroundIntensity = p.actionX !== undefined ? 0.12 : 0.7;
    if (this.floor) this.floor.visible = p.actionX === undefined;
    const from: CameraPreset = {
      pos: threeToMj(this.camera.position), target: threeToMj(this.controls.target), fov: this.camera.fov,
    };
    if (durationMs <= 0) { this.setCamera(p); this.camAnim = null; return; }
    this.camAnim = { from, to: p, t0: performance.now(), dur: durationMs };
  }

  private setCamera(p: CameraPreset) {
    this.dirty = true;
    this.camera.position.copy(mjToThree(p.pos));
    this.controls.target.copy(mjToThree(p.target));
    this.camera.fov = p.fov;
    this.camera.updateProjectionMatrix();
    this.controls.update();
  }

  /** something in the scene changed: draw on the next animation frame */
  invalidate() { this.dirty = true; }
  private dirty = true;
  private renderedLastRaf = false;
  /**
   * Called every animation frame: advances camera animation/damping and draws only if something
   * changed (new physics state, camera, UI). Returns whether a frame was drawn.
   */
  frame(minIntervalMs = 0): boolean {
    const moved = this.camAnim !== null || this.controls.update();
    if (moved) this.dirty = true;
    const now = performance.now();
    if (!this.dirty || now - this.lastRender < minIntervalMs - 1) { this.renderedLastRaf = false; return false; }
    this.dirty = false;
    this.lastRender = now;
    this.render();
    return true;
  }
  private lastRender = 0;

  render() {
    if (this.camAnim) {
      const a = this.camAnim;
      let u = Math.min(1, (performance.now() - a.t0) / a.dur);
      u = u * u * (3 - 2 * u);
      const lerp3 = (x: number[], y: number[]) => x.map((v, i) => v + (y[i] - v) * u) as [number, number, number];
      this.setCamera({ pos: lerp3(a.from.pos, a.to.pos), target: lerp3(a.from.target, a.to.target), fov: a.from.fov + (a.to.fov - a.from.fov) * u });
      if (u >= 1) this.camAnim = null;
    }
    // the shadow map is the most expensive pass on integrated GPUs: refresh it every frame on high,
    // every 2nd frame on medium and every 3rd on low (moving shadows at 20–30 Hz look the same)
    const every = this.quality === 'high' ? 1 : this.quality === 'medium' ? 2 : 3;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = this.frameNo++ % every === 0;
    if (this.composer) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
    this.adaptResolution();
  }
}

export const threeToMj = (v: THREE.Vector3): [number, number, number] => [v.x, -v.z, v.y];

/**
 * Neutralises the colour cast of a linear HDR panorama (RGBA float data) in place: channel gains
 * bring the mean colour toward grey, keeping a fraction `keepWarmth` of the original cast — like
 * a camera white balance that still leaves tungsten light slightly warm.
 */
function whiteBalance(data: Float32Array, keepWarmth: number) {
  let r = 0, g = 0, b = 0;
  for (let i = 0; i < data.length; i += 4) { const w = Math.min(10, data[i] + data[i + 1] + data[i + 2]); if (w <= 0) continue; r += Math.min(data[i], 5); g += Math.min(data[i + 1], 5); b += Math.min(data[i + 2], 5); }
  const m = (r + g + b) / 3;
  const gain = [m / r, m / g, m / b].map((x) => Math.pow(x, 1 - keepWarmth));
  for (let i = 0; i < data.length; i += 4) { data[i] *= gain[0]; data[i + 1] *= gain[1]; data[i + 2] *= gain[2]; }
}

/**
 * Paints large rectangular "stage softboxes" into the equirectangular HDR before it is
 * prefiltered, so every glossy surface (above all the lacquer) shows crisp, long highlights.
 * Directions are given in the MuJoCo frame (z up); envRotY is the scene.environmentRotation.y.
 */
function paintStripLights(data: Float32Array, W: number, H: number, envRotY: number) {
  const strips: { dir: [number, number, number]; w: number; h: number; L: number; c: [number, number, number] }[] = [
    { dir: [-0.25, -0.55, 0.8], w: 0.42, h: 0.1, L: 18, c: [1.0, 0.97, 0.92] }, // overhead, in front of the pianist
    { dir: [-0.75, -0.45, 0.48], w: 0.12, h: 0.32, L: 12, c: [1.0, 0.96, 0.9] }, // high, behind-left of the pianist
    { dir: [0.9, 0.25, 0.35], w: 0.1, h: 0.36, L: 8, c: [0.9, 0.95, 1.0] }, // tall window card on the right
  ];
  for (const st of strips) {
    const n = Math.hypot(...st.dir);
    // MuJoCo (x, y, z) → Three (x, z, −y), then undo the environment rotation about Y
    let dx = st.dir[0] / n, dy = st.dir[2] / n, dz = -st.dir[1] / n;
    const c = Math.cos(-envRotY), sn = Math.sin(-envRotY);
    [dx, dz] = [c * dx + sn * dz, -sn * dx + c * dz];
    const u0 = Math.atan2(dz, dx) / (2 * Math.PI) + 0.5;
    const v0 = Math.asin(Math.max(-1, Math.min(1, dy))) / Math.PI + 0.5;
    const hw = st.w / 2, hh = st.h / 2;
    for (let y = 0; y < H; y++) {
      const v = 1 - (y + 0.5) / H; // HDR rows are stored top-down
      if (Math.abs(v - v0) > hh) continue;
      for (let x = 0; x < W; x++) {
        let du = (x + 0.5) / W - u0;
        du -= Math.round(du);
        const ex = Math.abs(du) * Math.cos((v0 - 0.5) * Math.PI) / (hw / 2), ey = Math.abs(v - v0) / hh;
        if (ex > 1) continue;
        // soft-edged softbox: flat centre, smooth falloff over the outer 25 %
        const fx = ex < 0.75 ? 1 : 1 - (ex - 0.75) / 0.25, fy = ey < 0.75 ? 1 : 1 - (ey - 0.75) / 0.25;
        const w = Math.max(0, fx * fy) ** 1.5;
        const i = 4 * (y * W + x);
        data[i] = data[i] * (1 - w) + st.L * st.c[0] * w; data[i + 1] = data[i + 1] * (1 - w) + st.L * st.c[1] * w; data[i + 2] = data[i + 2] * (1 - w) + st.L * st.c[2] * w;
      }
    }
  }
}
