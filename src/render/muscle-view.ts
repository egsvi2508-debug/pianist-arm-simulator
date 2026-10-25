/**
 * Anatomy-view muscles: every musculotendon unit is drawn along its simulated (wrapped) MuJoCo path:
 * a fusiform belly from the origin (peak radius ∝ √F0, i.e. ∝ the radius of the physiological
 * cross-section; length = the simulated fibre length) that tapers into a thin tendon running to the
 * insertion. Activation brightens and thickens the belly and lights an additive glow shell.
 *
 * GPU-shaped: each muscle is a chain of tapered segments; per segment only its two end points, two
 * radii, colour and glow are uploaded (≈ 60 kB per frame for all 63 muscles), and the vertex shader
 * builds the tube. Two instanced draw calls (tubes + glow) share the same instance buffers.
 */
import * as THREE from 'three';
import type { MuscleMeta } from '../physics/arm-commands';

const BELLY_SEG = 9; // segments along the belly
const MAX_TENDON_SEG = 14; // tendon follows the path polyline (sites and wrap points)
const PER_MUSCLE = BELLY_SEG + MAX_TENDON_SEG;

const tubeVertex = /* glsl */ `
  attribute vec3 aStart;
  attribute vec3 aEnd;
  attribute vec2 aRad;
  attribute float aGlow;
  uniform float uGlowScale;
  varying float vGlow;
`;
const tubeBegin = (glow: boolean) => /* glsl */ `
  vec3 axis = aEnd - aStart;
  float len = length(axis);
  vec3 tdir = len > 1e-7 ? axis / len : vec3(0.0, 1.0, 0.0);
  vec3 helper = abs(tdir.z) < 0.95 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
  vec3 nA = normalize(cross(helper, tdir));
  vec3 bA = cross(nA, tdir); // (nA, tdir, bA) right-handed like the base cylinder (x, y, z)
  float rr = mix(aRad.x, aRad.y, position.y) * ${glow ? 'uGlowScale * step(0.001, aGlow)' : '1.0'};
  vec3 transformed = aStart + axis * position.y + (nA * position.x + bA * position.z) * rr;
  vGlow = aGlow;
`;

export class MuscleView {
  group = new THREE.Group();
  highlight = -1;
  private geo: THREE.InstancedBufferGeometry;
  private start: Float32Array;
  private end: Float32Array;
  private rad: Float32Array;
  private glowA: Float32Array;
  private col: Float32Array;
  private attrs: THREE.InstancedBufferAttribute[];
  private mesh: THREE.Mesh;
  private glow: THREE.Mesh;
  private radius: number[];
  private rest = new THREE.Color(0x7d2a22);
  private hot = new THREE.Color(0xff5a2e);
  private hiCol = new THREE.Color(0xffd34d);
  private tendonCol = new THREE.Color(0xcfc6b2);

  constructor(public meta: MuscleMeta[]) {
    const base = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true);
    base.translate(0, 0.5, 0); // y ∈ [0, 1] along the segment
    const n = meta.length * PER_MUSCLE;
    this.geo = new THREE.InstancedBufferGeometry();
    this.geo.index = base.index;
    this.geo.setAttribute('position', base.getAttribute('position'));
    this.geo.setAttribute('normal', base.getAttribute('normal'));
    this.start = new Float32Array(3 * n); this.end = new Float32Array(3 * n);
    this.rad = new Float32Array(2 * n); this.glowA = new Float32Array(n); this.col = new Float32Array(3 * n);
    const mk = (arr: Float32Array, size: number, name: string) => {
      const a = new THREE.InstancedBufferAttribute(arr, size); a.setUsage(THREE.DynamicDrawUsage);
      this.geo.setAttribute(name, a); return a;
    };
    this.attrs = [mk(this.start, 3, 'aStart'), mk(this.end, 3, 'aEnd'), mk(this.rad, 2, 'aRad'), mk(this.glowA, 1, 'aGlow'), mk(this.col, 3, 'aCol')];
    this.geo.instanceCount = 0;

    const mat = new THREE.MeshPhysicalMaterial({ roughness: 0.42, metalness: 0, clearcoat: 0.35, clearcoatRoughness: 0.35, sheen: 0.4, sheenColor: new THREE.Color(0xff9a80) });
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\n' + tubeVertex + 'attribute vec3 aCol;\nvarying vec3 vCol;')
        .replace('#include <beginnormal_vertex>', /* glsl */ `
          vec3 axisN = aEnd - aStart;
          vec3 tN = length(axisN) > 1e-7 ? normalize(axisN) : vec3(0.0, 1.0, 0.0);
          vec3 hN = abs(tN.z) < 0.95 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
          vec3 nN = normalize(cross(hN, tN));
          vec3 objectNormal = normalize(nN * normal.x + cross(nN, tN) * normal.z);
        `)
        .replace('#include <begin_vertex>', tubeBegin(false) + 'vCol = aCol;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vCol;')
        .replace('vec4 diffuseColor = vec4( diffuse, opacity );', 'vec4 diffuseColor = vec4( vCol, opacity );');
    };
    mat.customProgramCacheKey = () => 'muscle-tube';
    // the shadow pass must build the same tube
    const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    depth.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n' + tubeVertex).replace('#include <begin_vertex>', tubeBegin(false));
    };
    depth.customProgramCacheKey = () => 'muscle-tube-depth';
    const gmat = new THREE.ShaderMaterial({
      uniforms: { uGlowScale: { value: 1.7 }, uHot: { value: this.hot } },
      vertexShader: /* glsl */ `${tubeVertex}
        void main() { ${tubeBegin(true)} gl_Position = projectionMatrix * modelViewMatrix * vec4(transformed, 1.0); }`,
      fragmentShader: /* glsl */ `uniform vec3 uHot; varying float vGlow;
        void main() { if (vGlow < 0.001) discard; gl_FragColor = vec4(uHot * min(1.0, vGlow), 1.0); }`,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.BackSide,
    });
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.customDepthMaterial = depth;
    this.glow = new THREE.Mesh(this.geo, gmat);
    this.mesh.castShadow = true; this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false; this.glow.frustumCulled = false;
    this.glow.renderOrder = 2;
    this.radius = meta.map((mu) => Math.min(0.016, Math.max(0.0022, 0.00052 * Math.sqrt(mu.F0))));
    this.group.add(this.mesh, this.glow);
    this.group.name = 'muscles';
  }

  update(num: Uint8Array, pts: Float32Array, act: Float32Array) {
    const S = this.start, E = this.end, RA = this.rad, G = this.glowA, C = this.col;
    let k = 0, o = 0, anyGlow = false;
    const L = new Float64Array(64);
    const a3 = new Float64Array(3), b3 = new Float64Array(3);
    // point at arc length s along muscle path (cnt points starting at oo); returns the segment index
    const P = (s: number, out: Float64Array, cnt: number, oo: number, total: number) => {
      s = s < 0 ? 0 : s > total ? total : s;
      let j = 1; while (j < cnt - 1 && L[j] < s) j++;
      const u = (s - L[j - 1]) / Math.max(1e-9, L[j] - L[j - 1]);
      const i0 = 3 * (oo + j - 1), i1 = 3 * (oo + j);
      out[0] = pts[i0] + (pts[i1] - pts[i0]) * u; out[1] = pts[i0 + 1] + (pts[i1 + 1] - pts[i0 + 1]) * u; out[2] = pts[i0 + 2] + (pts[i1 + 2] - pts[i0 + 2]) * u;
      return j;
    };
    for (let m = 0; m < this.meta.length; m++) {
      const cnt = Math.min(num[m], 63);
      L[0] = 0;
      for (let j = 1; j < cnt; j++) {
        const i0 = 3 * (o + j - 1), i1 = 3 * (o + j);
        L[j] = L[j - 1] + Math.hypot(pts[i1] - pts[i0], pts[i1 + 1] - pts[i0 + 1], pts[i1 + 2] - pts[i0 + 2]);
      }
      const total = cnt >= 2 ? L[cnt - 1] : 0;
      if (total < 1e-5) { o += num[m]; continue; }
      const a = Math.min(1, act[m] ?? 0);
      const isHi = this.highlight === m;
      const rb = this.radius[m] * (1 + 0.2 * a);
      const rt = Math.max(0.0005, this.radius[m] * 0.14);
      const w = Math.min(1, a * 1.5);
      const cr = isHi ? this.hiCol.r : this.rest.r + (this.hot.r - this.rest.r) * w;
      const cg = isHi ? this.hiCol.g : this.rest.g + (this.hot.g - this.rest.g) * w;
      const cb = isHi ? this.hiCol.b : this.rest.b + (this.hot.b - this.rest.b) * w;
      const glow = a > 0.02 || isHi ? Math.min(1, a * 1.3) * 0.9 + (isHi ? 0.5 : 0) : 0;
      if (glow > 0) anyGlow = true;
      const bellyLen = total * this.meta[m].belly;
      // fusiform belly: short tendinous origin, broad middle, taper into the tendon
      const prof = (u: number) => Math.max(rt, rb * Math.pow(Math.sin(Math.PI * (0.06 + 0.88 * u)), 0.75));
      for (let si = 0; si < BELLY_SEG; si++) {
        const u0 = si / BELLY_SEG, u1 = (si + 1) / BELLY_SEG;
        P(u0 * bellyLen, a3, cnt, o, total); P(u1 * bellyLen, b3, cnt, o, total);
        S[3 * k] = a3[0]; S[3 * k + 1] = a3[1]; S[3 * k + 2] = a3[2];
        E[3 * k] = b3[0]; E[3 * k + 1] = b3[1]; E[3 * k + 2] = b3[2];
        RA[2 * k] = prof(u0); RA[2 * k + 1] = prof(u1);
        C[3 * k] = cr; C[3 * k + 1] = cg; C[3 * k + 2] = cb; G[k] = glow;
        k++;
      }
      // tendon: from the end of the belly along the remaining path polyline
      let jb = P(bellyLen, a3, cnt, o, total);
      for (let segs = 0; segs < MAX_TENDON_SEG; segs++) {
        const isLast = jb >= cnt - 1 || segs === MAX_TENDON_SEG - 1;
        const i1 = 3 * (o + (isLast ? cnt - 1 : jb));
        b3[0] = pts[i1]; b3[1] = pts[i1 + 1]; b3[2] = pts[i1 + 2];
        S[3 * k] = a3[0]; S[3 * k + 1] = a3[1]; S[3 * k + 2] = a3[2];
        E[3 * k] = b3[0]; E[3 * k + 1] = b3[1]; E[3 * k + 2] = b3[2];
        RA[2 * k] = rt; RA[2 * k + 1] = rt;
        C[3 * k] = this.tendonCol.r; C[3 * k + 1] = this.tendonCol.g; C[3 * k + 2] = this.tendonCol.b; G[k] = 0;
        k++;
        if (isLast) break;
        a3[0] = b3[0]; a3[1] = b3[1]; a3[2] = b3[2]; jb++;
      }
      o += num[m];
    }
    this.geo.instanceCount = k;
    for (const at of this.attrs) { at.clearUpdateRanges(); at.addUpdateRange(0, k * at.itemSize); at.needsUpdate = true; }
    this.glow.visible = anyGlow;
  }
}
