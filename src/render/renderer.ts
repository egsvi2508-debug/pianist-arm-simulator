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

export type Quality = 'low' | 'medium' | 'high';

export interface CameraPreset { pos: [number, number, number]; target: [number, number, number]; fov: number; cutaway?: boolean }
/** Camera presets in MuJoCo world coordinates (z up). */
export const CAMERA_PRESETS: Record<string, CameraPreset> = {
  pianist: { pos: [0.02, -0.52, 1.27], target: [0.06, 0.12, 0.74], fov: 55 },
  side: { pos: [1.15, -0.25, 1.0], target: [0.05, -0.15, 0.85], fov: 40 },
  hand: { pos: [0.28, -0.16, 0.86], target: [0.02, 0.06, 0.74], fov: 38 },
  under: { pos: [0.12, -0.3, 0.665], target: [0.02, 0.1, 0.73], fov: 38, cutaway: true },
  top: { pos: [0.05, 0.05, 1.75], target: [0.05, 0.1, 0.72], fov: 45 },
  overview: { pos: [2.4, -1.9, 1.75], target: [0.0, 0.6, 0.8], fov: 40 },
  front: { pos: [0.0, -1.6, 1.1], target: [0.0, 0.2, 0.85], fov: 40 },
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
  private frameTimes: number[] = [];
  private lastFrame = performance.now();
  private composer: EffectComposer | null = null;
  private gtao: GTAOPass | null = null;
  private floor: THREE.Mesh | null = null;
  private camAnim: { from: CameraPreset; to: CameraPreset; t0: number; dur: number } | null = null;
  envLoaded: Promise<void>;

  constructor(public canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: false });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 1.0;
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
    sc.left = -1.0; sc.right = 1.0; sc.top = 1.0; sc.bottom = -1.0; sc.near = 1.5; sc.far = 7;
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
    const hdr = await new HDRLoader().loadAsync(this.quality === 'low' ? '/env/music_hall_01_1k.hdr' : '/env/music_hall_01_2k.hdr');
    hdr.mapping = THREE.EquirectangularReflectionMapping;
    const env = pmrem.fromEquirectangular(hdr).texture;
    this.scene.environment = env;
    this.scene.environmentIntensity = 0.5;
    // background: a pre-blurred LDR copy of the same panorama (a plain texture lookup is far
    // cheaper than sampling the blurred HDR per pixel)
    const bg = await new THREE.TextureLoader().loadAsync('/env/music_hall_01_bg.jpg');
    bg.mapping = THREE.EquirectangularReflectionMapping;
    bg.colorSpace = THREE.SRGBColorSpace;
    this.scene.background = bg;
    this.scene.backgroundIntensity = 0.75;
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
    grad.addColorStop(0, '#fff'); grad.addColorStop(0.65, '#fff'); grad.addColorStop(1, '#000');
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
    this.renderer.shadowMap.type = q === 'low' ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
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
    this.frameTimes.push(now - this.lastFrame);
    this.lastFrame = now;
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
    const w = this.canvas.clientWidth || window.innerWidth, h = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.composer) { this.composer.setPixelRatio(this.renderer.getPixelRatio()); this.composer.setSize(w, h); }
  }

  /** called with true when a cutaway preset (view from under the keys) is selected */
  onCutaway: (on: boolean) => void = () => {};

  applyPreset(name: string, durationMs = 700) {
    const p = CAMERA_PRESETS[name];
    if (!p) return;
    this.onCutaway(!!p.cutaway);
    const from: CameraPreset = {
      pos: threeToMj(this.camera.position), target: threeToMj(this.controls.target), fov: this.camera.fov,
    };
    if (durationMs <= 0) { this.setCamera(p); this.camAnim = null; return; }
    this.camAnim = { from, to: p, t0: performance.now(), dur: durationMs };
  }

  private setCamera(p: CameraPreset) {
    this.camera.position.copy(mjToThree(p.pos));
    this.controls.target.copy(mjToThree(p.target));
    this.camera.fov = p.fov;
    this.camera.updateProjectionMatrix();
    this.controls.update();
  }

  render() {
    if (this.camAnim) {
      const a = this.camAnim;
      let u = Math.min(1, (performance.now() - a.t0) / a.dur);
      u = u * u * (3 - 2 * u);
      const lerp3 = (x: number[], y: number[]) => x.map((v, i) => v + (y[i] - v) * u) as [number, number, number];
      this.setCamera({ pos: lerp3(a.from.pos, a.to.pos), target: lerp3(a.from.target, a.to.target), fov: a.from.fov + (a.to.fov - a.from.fov) * u });
      if (u >= 1) this.camAnim = null;
    } else {
      this.controls.update();
    }
    if (this.composer) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
    this.adaptResolution();
  }
}

export const threeToMj = (v: THREE.Vector3): [number, number, number] => [v.x, -v.z, v.y];
