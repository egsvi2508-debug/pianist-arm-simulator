/**
 * Anatomy-view muscles: every musculotendon unit is drawn along its simulated (wrapped) MuJoCo path
 * as one smooth tube: a fusiform belly from the origin (peak radius ∝ √F0, i.e. ∝ the radius of the
 * physiological cross-section) tapering into a thin tendon that runs to the insertion. The belly
 * length follows the simulated fibre length. Activation brightens and thickens the belly and adds an
 * additive glow shell. All muscles share one dynamic geometry (one draw call + one for the glow).
 */
import * as THREE from 'three';
import type { MuscleMeta } from '../physics/arm-commands';

const RB = 18; // belly rings
const RT = 8; // tendon rings
const RINGS = RB + RT;
const SIDES = 9;

export class MuscleView {
  group = new THREE.Group();
  highlight = -1;
  private geo = new THREE.BufferGeometry();
  private glowGeo = new THREE.BufferGeometry();
  private pos: Float32Array;
  private nrm: Float32Array;
  private col: Float32Array;
  private gpos: Float32Array;
  private gcol: Float32Array;
  private radius: number[];
  private mesh: THREE.Mesh;
  private glow: THREE.Mesh;
  private rest = new THREE.Color(0x7d2a22);
  private hot = new THREE.Color(0xff5a2e);
  private hiCol = new THREE.Color(0xffd34d);
  private tendonCol = new THREE.Color(0xf2efe6);

  constructor(public meta: MuscleMeta[]) {
    const nv = meta.length * RINGS * SIDES;
    this.pos = new Float32Array(3 * nv); this.nrm = new Float32Array(3 * nv); this.col = new Float32Array(3 * nv);
    this.gpos = new Float32Array(3 * nv); this.gcol = new Float32Array(3 * nv);
    const idx: number[] = [];
    for (let m = 0; m < meta.length; m++) {
      const base = m * RINGS * SIDES;
      for (let r = 0; r < RINGS - 1; r++) for (let s = 0; s < SIDES; s++) {
        const a = base + r * SIDES + s, b = base + r * SIDES + ((s + 1) % SIDES);
        const c = a + SIDES, d = b + SIDES;
        idx.push(a, c, b, b, c, d);
      }
    }
    const dyn = (arr: Float32Array) => { const at = new THREE.BufferAttribute(arr, 3); at.setUsage(THREE.DynamicDrawUsage); return at; };
    this.geo.setAttribute('position', dyn(this.pos)); this.geo.setAttribute('normal', dyn(this.nrm)); this.geo.setAttribute('color', dyn(this.col));
    this.geo.setIndex(idx);
    this.glowGeo.setAttribute('position', dyn(this.gpos)); this.glowGeo.setAttribute('color', dyn(this.gcol));
    this.glowGeo.setIndex(idx);
    const mat = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.42, metalness: 0, clearcoat: 0.35, clearcoatRoughness: 0.35, sheen: 0.4, sheenColor: new THREE.Color(0xff9a80) });
    const gmat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.6, side: THREE.BackSide });
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.glow = new THREE.Mesh(this.glowGeo, gmat);
    this.mesh.castShadow = true; this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false; this.glow.frustumCulled = false;
    this.glow.renderOrder = 2;
    this.radius = meta.map((mu) => Math.min(0.016, Math.max(0.0022, 0.00052 * Math.sqrt(mu.F0))));
    this.group.add(this.mesh, this.glow);
    this.group.name = 'muscles';
  }

  update(num: Uint8Array, pts: Float32Array, act: Float32Array) {
    const P = this.pos, N = this.nrm, C = this.col, G = this.gpos, GC = this.gcol;
    const c = new THREE.Color(), gc = new THREE.Color();
    const t = new THREE.Vector3(), n = new THREE.Vector3(), b = new THREE.Vector3(), p = new THREE.Vector3(), tPrev = new THREE.Vector3();
    const q = new THREE.Vector3(), q2 = new THREE.Vector3();
    let o = 0;
    for (let m = 0; m < this.meta.length; m++) {
      const cnt = num[m];
      const base = m * RINGS * SIDES;
      // cumulative arc length of the path polyline
      const L: number[] = [0];
      for (let k = 1; k < cnt; k++) {
        const i0 = 3 * (o + k - 1), i1 = 3 * (o + k);
        L.push(L[k - 1] + Math.hypot(pts[i1] - pts[i0], pts[i1 + 1] - pts[i0 + 1], pts[i1 + 2] - pts[i0 + 2]));
      }
      const total = L[cnt - 1] ?? 0;
      if (cnt < 2 || total < 1e-5) { // collapse
        for (let v = 0; v < RINGS * SIDES; v++) for (let k = 0; k < 3; k++) { P[3 * (base + v) + k] = 0; G[3 * (base + v) + k] = 0; GC[3 * (base + v) + k] = 0; }
        o += cnt; continue;
      }
      const at = (s: number, out: THREE.Vector3) => {
        s = Math.min(total, Math.max(0, s));
        let k = 1; while (k < cnt - 1 && L[k] < s) k++;
        const u = (s - L[k - 1]) / Math.max(1e-9, L[k] - L[k - 1]);
        const i0 = 3 * (o + k - 1), i1 = 3 * (o + k);
        return out.set(pts[i0] + (pts[i1] - pts[i0]) * u, pts[i0 + 1] + (pts[i1 + 1] - pts[i0 + 1]) * u, pts[i0 + 2] + (pts[i1 + 2] - pts[i0 + 2]) * u);
      };
      const a = Math.min(1, act[m] ?? 0);
      const bellyLen = total * this.meta[m].belly;
      const rb = this.radius[m] * (1 + 0.2 * a);
      const rt = Math.max(0.0007, this.radius[m] * 0.22);
      const isHi = this.highlight === m;
      c.copy(this.rest).lerp(this.hot, Math.min(1, a * 1.5)); if (isHi) c.copy(this.hiCol);
      gc.copy(this.hot).multiplyScalar(Math.min(1, a * 1.3) * 0.9 + (isHi ? 0.5 : 0));
      const delta = Math.min(0.004, total * 0.02);
      for (let r = 0; r < RINGS; r++) {
        let s: number, rad: number, belly: boolean;
        if (r < RB) {
          const u = r / (RB - 1);
          s = u * bellyLen;
          // fusiform belly: short tendinous origin, broad middle, taper into the tendon
          rad = Math.max(rt, rb * Math.pow(Math.sin(Math.PI * (0.06 + 0.88 * u)), 0.75));
          belly = true;
        } else {
          const u = (r - RB + 1) / RT;
          s = bellyLen + u * (total - bellyLen);
          rad = rt; belly = false;
        }
        at(s, p);
        at(s + delta, q); at(s - delta, q2);
        t.subVectors(q, q2); if (t.lengthSq() < 1e-14) t.copy(tPrev); t.normalize();
        // parallel transport of the ring frame
        if (r === 0) { n.set(0, 0, 1); if (Math.abs(t.z) > 0.9) n.set(1, 0, 0); n.addScaledVector(t, -n.dot(t)).normalize(); }
        else { n.addScaledVector(t, -n.dot(t)); if (n.lengthSq() < 1e-10) n.set(1, 0, 0).addScaledVector(t, -t.x); n.normalize(); }
        b.crossVectors(t, n);
        tPrev.copy(t);
        const col = belly ? c : this.tendonCol;
        for (let si = 0; si < SIDES; si++) {
          const ang = (si / SIDES) * Math.PI * 2, ca = Math.cos(ang), sa = Math.sin(ang);
          const nx = n.x * ca + b.x * sa, ny = n.y * ca + b.y * sa, nz = n.z * ca + b.z * sa;
          const v = 3 * (base + r * SIDES + si);
          P[v] = p.x + nx * rad; P[v + 1] = p.y + ny * rad; P[v + 2] = p.z + nz * rad;
          N[v] = nx; N[v + 1] = ny; N[v + 2] = nz;
          C[v] = col.r; C[v + 1] = col.g; C[v + 2] = col.b;
          const gr = belly ? rad * 1.65 : rad;
          G[v] = p.x + nx * gr; G[v + 1] = p.y + ny * gr; G[v + 2] = p.z + nz * gr;
          GC[v] = belly ? gc.r : 0; GC[v + 1] = belly ? gc.g : 0; GC[v + 2] = belly ? gc.b : 0;
        }
      }
      o += cnt;
    }
    for (const g of [this.geo, this.glowGeo]) for (const k of Object.keys(g.attributes)) (g.attributes[k] as THREE.BufferAttribute).needsUpdate = true;
  }
}
