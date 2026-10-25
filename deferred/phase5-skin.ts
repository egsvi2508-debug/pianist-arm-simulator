// DEFERRED (Phase 5 skipped at the user's request): unfinished, not type-checked or built — groundwork for the procedural skin.
/**
 * Phase 5: a skin for the simulated skeleton, generated from the skeleton itself (so it always fits
 * the physics exactly).
 *
 *  - The surface is an implicit (signed-distance) field: tapered round cones and ellipsoids along the
 *    segments of the arm, palm, fingers and thumb, blended with a smooth union. Fingers blend into the
 *    palm but not into each other.
 *  - It is polygonised once, in the rest pose, by block-sparse marching cubes (only blocks near the
 *    surface are evaluated); normals come from the field gradient.
 *  - Each vertex is skinned (linear blend, up to 4 bones) to the MuJoCo bodies by its distance to
 *    the bone segments; the forearm blends ulna → radius, so pronation twists the skin.
 *  - Clothing (black shirt with a short right sleeve, trousers, shoes) and nails are separate meshes.
 * Coordinates: the MuJoCo world frame (x → pianist's right, y → toward the keys, z up), the meshes
 * live under the renderer's MuJoCo root.
 */
import * as THREE from 'three';
import { edgeTable, triTable } from 'three/examples/jsm/objects/MarchingCubes.js';

type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: V3) => Math.sqrt(dot(a, a));
const norm = (a: V3): V3 => mul(a, 1 / Math.max(1e-9, len(a)));
const lerp = (a: V3, b: V3, t: number): V3 => add(a, mul(sub(b, a), t));

/** smooth minimum (polynomial), k = blend radius */
const smin = (a: number, b: number, k: number) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };

interface Prim { f: (x: number, y: number, z: number) => number; lo: V3; hi: V3 }

/** round cone (capsule with different end radii) between a and b — after I. Quilez */
function roundCone(a: V3, b: V3, r1: number, r2: number): Prim {
  const ba = sub(b, a), l2 = dot(ba, ba), rr = r1 - r2, a2 = l2 - rr * rr, il2 = 1 / l2;
  const f = (x: number, y: number, z: number) => {
    const pa: V3 = [x - a[0], y - a[1], z - a[2]];
    const yy = dot(pa, ba), zz = yy - l2;
    const q: V3 = [pa[0] * l2 - ba[0] * yy, pa[1] * l2 - ba[1] * yy, pa[2] * l2 - ba[2] * yy];
    const x2 = dot(q, q), y2 = yy * yy * l2, z2 = zz * zz * l2;
    const k = Math.sign(rr) * rr * rr * x2;
    if (Math.sign(zz) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - r2;
    if (Math.sign(yy) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - r1;
    return (Math.sqrt(x2 * a2 * il2) + yy * rr) * il2 - r1;
  };
  const r = Math.max(r1, r2);
  return { f, lo: [Math.min(a[0], b[0]) - r, Math.min(a[1], b[1]) - r, Math.min(a[2], b[2]) - r], hi: [Math.max(a[0], b[0]) + r, Math.max(a[1], b[1]) + r, Math.max(a[2], b[2]) + r] };
}
/** axis-aligned ellipsoid (approximate distance) */
function ellipsoid(c: V3, r: V3): Prim {
  const f = (x: number, y: number, z: number) => {
    const px = (x - c[0]) / r[0], py = (y - c[1]) / r[1], pz = (z - c[2]) / r[2];
    const k0 = Math.sqrt(px * px + py * py + pz * pz);
    const qx = px / r[0], qy = py / r[1], qz = pz / r[2];
    const k1 = Math.sqrt(qx * qx + qy * qy + qz * qz);
    return k1 < 1e-9 ? -Math.min(...r) : (k0 * (k0 - 1)) / k1;
  };
  const m = Math.max(...r);
  return { f, lo: [c[0] - m, c[1] - m, c[2] - m], hi: [c[0] + m, c[1] + m, c[2] + m] };
}

/** a field built from groups: each group is a smooth union; groups combine by smooth/plain union */
interface Field { eval: (x: number, y: number, z: number) => number; lo: V3; hi: V3; prims: Prim[] }

/**
 * Block-sparse marching cubes over [lo, hi] with voxel h: blocks of B³ cells are evaluated only if
 * the field at the block centre is within the block's half-diagonal of the surface.
 */
function polygonise(field: Field, h: number): { pos: Float32Array; nrm: Float32Array; idx: Uint32Array } {
  const B = 8;
  const lo = field.lo, hi = field.hi;
  const nx = Math.ceil((hi[0] - lo[0]) / h) + 1, ny = Math.ceil((hi[1] - lo[1]) / h) + 1, nz = Math.ceil((hi[2] - lo[2]) / h) + 1;
  const bx = Math.ceil(nx / B), by = Math.ceil(ny / B), bz = Math.ceil(nz / B);
  const vals = new Map<number, Float32Array>(); // block id → (B+1)³ corner values
  const halfDiag = (B * h * Math.sqrt(3)) / 2 + h;
  for (let k = 0; k < bz; k++) for (let j = 0; j < by; j++) for (let i = 0; i < bx; i++) {
    const cx = lo[0] + (i + 0.5) * B * h, cy = lo[1] + (j + 0.5) * B * h, cz = lo[2] + (k + 0.5) * B * h;
    if (Math.abs(field.eval(cx, cy, cz)) > halfDiag) continue;
    const v = new Float32Array((B + 1) ** 3);
    for (let c = 0; c <= B; c++) for (let b = 0; b <= B; b++) for (let a = 0; a <= B; a++) {
      v[a + (B + 1) * (b + (B + 1) * c)] = field.eval(lo[0] + (i * B + a) * h, lo[1] + (j * B + b) * h, lo[2] + (k * B + c) * h);
    }
    vals.set(i + bx * (j + by * k), v);
  }
  const pos: number[] = [], idx: number[] = [];
  const edgeVert = new Map<string, number>();
  // cube corner offsets and edge endpoints (standard MC numbering, as in three's tables)
  const co = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];
  const ed = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]];
  const cv = new Float32Array(8), vid = new Int32Array(12);
  for (const [bid, v] of vals) {
    const i = bid % bx, j = Math.floor(bid / bx) % by, k = Math.floor(bid / (bx * by));
    for (let c = 0; c < B; c++) for (let b = 0; b < B; b++) for (let a = 0; a < B; a++) {
      let cubeIndex = 0;
      for (let q = 0; q < 8; q++) {
        cv[q] = v[(a + co[q][0]) + (B + 1) * ((b + co[q][1]) + (B + 1) * (c + co[q][2]))];
        if (cv[q] < 0) cubeIndex |= 1 << q;
      }
      const eb = edgeTable[cubeIndex];
      if (!eb) continue;
      const gx = i * B + a, gy = j * B + b, gz = k * B + c;
      for (let e = 0; e < 12; e++) {
        if (!(eb & (1 << e))) continue;
        const [p0, p1] = ed[e];
        const A = co[p0], Bc = co[p1];
        const key = `${gx + A[0]},${gy + A[1]},${gz + A[2]}|${gx + Bc[0]},${gy + Bc[1]},${gz + Bc[2]}`;
        let id = edgeVert.get(key);
        if (id === undefined) {
          const t = cv[p0] / (cv[p0] - cv[p1]);
          pos.push(lo[0] + (gx + A[0] + (Bc[0] - A[0]) * t) * h, lo[1] + (gy + A[1] + (Bc[1] - A[1]) * t) * h, lo[2] + (gz + A[2] + (Bc[2] - A[2]) * t) * h);
          id = pos.length / 3 - 1;
          edgeVert.set(key, id);
        }
        vid[e] = id;
      }
      const base = cubeIndex * 16;
      for (let t = 0; triTable[base + t] !== -1; t += 3) idx.push(vid[triTable[base + t]], vid[triTable[base + t + 2]], vid[triTable[base + t + 1]]);
    }
  }
  // normals from the field gradient
  const P = Float32Array.from(pos), N = new Float32Array(P.length), e = h * 0.5;
  for (let q = 0; q < P.length; q += 3) {
    const x = P[q], y = P[q + 1], z = P[q + 2];
    const gx = field.eval(x + e, y, z) - field.eval(x - e, y, z), gy = field.eval(x, y + e, z) - field.eval(x, y - e, z), gz = field.eval(x, y, z + e) - field.eval(x, y, z - e);
    const l = Math.hypot(gx, gy, gz) || 1;
    N[q] = gx / l; N[q + 1] = gy / l; N[q + 2] = gz / l;
  }
  return { pos: P, nrm: N, idx: Uint32Array.from(idx) };
}

/** spatial culling: evaluate only primitives whose bounds contain the point (+margin) */
function makeEval(groups: { prims: Prim[]; k: number }[], combine: (vals: number[]) => number, margin: number): Field {
  const prims = groups.flatMap((g) => g.prims);
  const lo: V3 = [Infinity, Infinity, Infinity], hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (const p of prims) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], p.lo[a] - margin); hi[a] = Math.max(hi[a], p.hi[a] + margin); }
  const FAR = 1;
  const evalGroup = (g: { prims: Prim[]; k: number }, x: number, y: number, z: number) => {
    let d = FAR;
    for (const p of g.prims) {
      // cheap bound: distance to the primitive's box (lower bound of the true distance)
      const dx = Math.max(p.lo[0] - x, 0, x - p.hi[0]), dy = Math.max(p.lo[1] - y, 0, y - p.hi[1]), dz = Math.max(p.lo[2] - z, 0, z - p.hi[2]);
      const bd = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (bd > d + g.k) continue;
      d = d === FAR ? p.f(x, y, z) : smin(d, p.f(x, y, z), g.k);
    }
    return d;
  };
  return { eval: (x, y, z) => combine(groups.map((g) => evalGroup(g, x, y, z))), lo, hi, prims };
}

export interface SkinSite { name: string; body: number; pos: number[] }
export interface SkinBuild { group: THREE.Group; skin: THREE.SkinnedMesh; clothes: THREE.SkinnedMesh; nails: THREE.Mesh[]; stats: string }

/**
 * @param bodies body names; @param xpos/xquat rest-pose frames (MuJoCo, wxyz); @param posed body id →
 * Object3D posed from MuJoCo each frame (used as the bones); @param sites fingertip sites.
 */
export function buildSkin(bodies: string[], xpos: Float32Array, xquat: Float32Array, posed: Map<number, THREE.Object3D>, sites: SkinSite[]): SkinBuild {
  const id = (n: string) => bodies.indexOf(n);
  const P = (n: string): V3 => { const i = id(n); return [xpos[3 * i], xpos[3 * i + 1], xpos[3 * i + 2]]; };
  const quat = (i: number) => new THREE.Quaternion(xquat[4 * i + 1], xquat[4 * i + 2], xquat[4 * i + 3], xquat[4 * i]);
  const site = (n: string): V3 => {
    const s = sites.find((x) => x.name === n)!;
    const v = new THREE.Vector3(s.pos[0], s.pos[1], s.pos[2]).applyQuaternion(quat(s.body));
    return [xpos[3 * s.body] + v.x, xpos[3 * s.body + 1] + v.y, xpos[3 * s.body + 2] + v.z];
  };
  const shoulder = P('humerus_r'), elbow = P('ulna_r'), wrist = P('lunate_r');
  const mcp = (k: number) => P(`${k}proxph_r`), pip = (k: number) => P(`midph${k}_r`), dip = (k: number) => P(`distph${k}_r`);
  const tipN = ['', 'THtip_r', 'IFtip_r', 'MFtip_r', 'RFtip_r', 'LFtip_r'];
  const tip = (k: number) => site(tipN[k]);
  const across = norm(sub(mcp(2), mcp(5))); // radial direction across the hand
  const handDir = norm(sub(mcp(3), wrist));
  const palmN = norm([across[1] * handDir[2] - across[2] * handDir[1], across[2] * handDir[0] - across[0] * handDir[2], across[0] * handDir[1] - across[1] * handDir[0]]);

  // ---------------------------------------------------------------- skin field
  const armG: Prim[] = [
    roundCone(shoulder, lerp(shoulder, elbow, 0.55), 0.05, 0.043),
    roundCone(lerp(shoulder, elbow, 0.45), elbow, 0.043, 0.037),
    roundCone(add(elbow, mul(across, 0.006)), lerp(elbow, wrist, 0.45), 0.042, 0.033), // flexor/extensor bulk
    roundCone(add(elbow, mul(across, 0.012)), add(wrist, mul(across, 0.012)), 0.03, 0.017),
    roundCone(sub(elbow, mul(across, 0.01)), sub(wrist, mul(across, 0.012)), 0.028, 0.016),
  ];
  const palmG: Prim[] = [
    roundCone(add(wrist, mul(across, 0.008)), mcp(2), 0.018, 0.0115),
    roundCone(wrist, mcp(3), 0.019, 0.0115),
    roundCone(sub(wrist, mul(across, 0.008)), mcp(4), 0.017, 0.011),
    roundCone(sub(wrist, mul(across, 0.015)), mcp(5), 0.016, 0.0105),
    roundCone(mcp(2), mcp(5), 0.011, 0.0105),
    roundCone(P('fifthmc_r'), mcp(5), 0.015, 0.011), // hypothenar
    roundCone(add(wrist, mul(palmN, -0.004)), lerp(wrist, mcp(3), 0.6), 0.02, 0.016),
  ];
  const thumbG: Prim[] = [
    roundCone(P('firstmc_r'), P('proximal_thumb_r'), 0.017, 0.0115), // thenar eminence + 1st metacarpal
    roundCone(P('proximal_thumb_r'), P('distal_thumb_r'), 0.0112, 0.0102),
    roundCone(P('distal_thumb_r'), sub(tip(1), mul(norm(sub(tip(1), P('distal_thumb_r'))), 0.003)), 0.0098, 0.0082),
  ];
  const fingerScale: Record<number, number> = { 2: 1, 3: 1.04, 4: 0.97, 5: 0.86 };
  const fingerG = (k: number): Prim[] => {
    const s = fingerScale[k];
    const t = sub(tip(k), mul(norm(sub(tip(k), dip(k))), 0.004));
    return [
      roundCone(mcp(k), pip(k), 0.0098 * s, 0.0088 * s),
      roundCone(pip(k), dip(k), 0.0086 * s, 0.0078 * s),
      roundCone(dip(k), t, 0.0076 * s, 0.0066 * s),
    ];
  };
  // head and neck (a simple mannequin form)
  const neckBase: V3 = [0, -0.375, 1.11], skull = P('head');
  const headG: Prim[] = [
    roundCone(neckBase, [0, -0.36, 1.22], 0.056, 0.05),
    ellipsoid([skull[0], skull[1] + 0.02, skull[2] + 0.075], [0.074, 0.094, 0.108]),
    ellipsoid([skull[0], skull[1] + 0.055, skull[2] + 0.015], [0.055, 0.06, 0.05]), // jaw
  ];
  const skinField = makeEval(
    [{ prims: armG, k: 0.03 }, { prims: palmG, k: 0.012 }, { prims: thumbG, k: 0.004 }, ...[2, 3, 4, 5].map((k) => ({ prims: fingerG(k), k: 0.003 })), { prims: headG, k: 0.02 }],
    (v) => {
      const arm = smin(v[0], v[1], 0.016);
      const hand = smin(arm, v[2], 0.01);
      let d = hand;
      for (let f = 3; f < 7; f++) d = Math.min(d, smin(hand, v[f], 0.007)); // fingers blend into the palm, not into each other
      return Math.min(d, v[7]);
    }, 0.01);

  // ---------------------------------------------------------------- clothes field
  const shL: V3 = [-shoulder[0], shoulder[1], shoulder[2]];
  const torsoG: Prim[] = [
    ellipsoid([0, -0.385, 0.98], [0.165, 0.112, 0.16]),
    ellipsoid([0, -0.385, 0.78], [0.15, 0.11, 0.17]),
    ellipsoid([0, -0.40, 0.6], [0.17, 0.125, 0.09]),
    roundCone(shL, shoulder, 0.058, 0.058),
    roundCone([0, -0.38, 1.04], neckBase, 0.09, 0.062),
  ];
  const sleeve: Prim[] = [roundCone(shoulder, lerp(shoulder, elbow, 0.42), 0.06, 0.052)];
  const hip = (s: number): V3 => [0.09 * s, -0.36, 0.58], knee = (s: number): V3 => [0.11 * s, 0.05, 0.56], ankle = (s: number): V3 => [0.12 * s, 0.09, 0.09];
  const legsG: Prim[] = [-1, 1].flatMap((s) => [
    roundCone(hip(s), knee(s), 0.085, 0.058),
    roundCone(knee(s), ankle(s), 0.056, 0.04),
  ]);
  const shoesG: Prim[] = [-1, 1].map((s) => ellipsoid([0.12 * s, 0.14, 0.035], [0.045, 0.13, 0.04]));
  const clothesField = makeEval([{ prims: torsoG, k: 0.04 }, { prims: sleeve, k: 0.02 }, { prims: legsG, k: 0.03 }, { prims: shoesG, k: 0.01 }],
    (v) => Math.min(smin(smin(v[0], v[1], 0.03), v[2], 0.04), v[3]), 0.012);

  const t0 = performance.now();
  const skinGeo = polygonise(skinField, 0.0019);
  const clothGeo = polygonise(clothesField, 0.006);
  const tBuild = performance.now() - t0;

  // ---------------------------------------------------------------- skinning
  // bone segments in the rest pose → body
  type Seg = { body: number; a: V3; b: V3 };
  const segs: Seg[] = [];
  const seg = (body: string, a: V3, b: V3) => { const i = id(body); if (i >= 0 && posed.has(i)) segs.push({ body: i, a, b }); };
  seg('humerus_r', shoulder, elbow);
  seg('ulna_r', elbow, lerp(elbow, wrist, 0.45));
  seg('radius_r', lerp(elbow, wrist, 0.35), wrist);
  seg('lunate_r', wrist, lerp(wrist, mcp(3), 0.3));
  for (const [k, mcB] of [[2, 'secondmc_r'], [3, 'thirdmc_r'], [4, 'fourthmc_r'], [5, 'fifthmc_r']] as [number, string][]) {
    seg(mcB, P(mcB), mcp(k));
    seg(`${k}proxph_r`, mcp(k), pip(k));
    seg(`midph${k}_r`, pip(k), dip(k));
    seg(`distph${k}_r`, dip(k), tip(k));
  }
  seg('firstmc_r', P('firstmc_r'), P('proximal_thumb_r'));
  seg('proximal_thumb_r', P('proximal_thumb_r'), P('distal_thumb_r'));
  seg('distal_thumb_r', P('distal_thumb_r'), tip(1));
  const torsoB = ['torso', 'neck', 'head'].find((n) => posed.has(id(n)));
  seg('torso', [0, -0.385, 0.65], [0, -0.38, 1.08]);
  seg('neck', neckBase, [0, -0.36, 1.2]);
  seg('head', [0, -0.34, 1.22], [skull[0], skull[1], skull[2] + 0.1]);
  void torsoB;

  const segDist = (p: V3, s: Seg) => { const ab = sub(s.b, s.a), t = Math.min(1, Math.max(0, dot(sub(p, s.a), ab) / Math.max(1e-12, dot(ab, ab)))); return len(sub(p, add(s.a, mul(ab, t)))); };
  const bones = [...new Set(segs.map((s) => s.body))];
  const boneIndex = new Map(bones.map((b, i) => [b, i]));
  const skinWeights = (geo: { pos: Float32Array }, allowed?: (s: Seg) => boolean) => {
    const n = geo.pos.length / 3;
    const si = new Uint16Array(4 * n), sw = new Float32Array(4 * n);
    for (let v = 0; v < n; v++) {
      const p: V3 = [geo.pos[3 * v], geo.pos[3 * v + 1], geo.pos[3 * v + 2]];
      const best: [number, number][] = [];
      for (const s of segs) {
        if (allowed && !allowed(s)) continue;
        const dd = segDist(p, s);
        best.push([s.body, dd]);
      }
      best.sort((x, y) => x[1] - y[1]);
      // inverse-distance weights over the nearest few segments (one entry per bone)
      const used = new Map<number, number>();
      for (const [b, dd] of best) { if (!used.has(b)) used.set(b, dd); if (used.size === 4) break; }
      const d0 = [...used.values()][0];
      let tot = 0;
      const ws: [number, number][] = [];
      for (const [b, dd] of used) { const w = 1 / Math.pow(Math.max(1e-4, dd - d0 + 0.004), 4); ws.push([b, w]); tot += w; }
      ws.forEach(([b, w], q) => { si[4 * v + q] = boneIndex.get(b)!; sw[4 * v + q] = w / tot; });
    }
    return { si, sw };
  };
  const skinW = skinWeights(skinGeo);
  const armBodies = new Set(['humerus_r'].map(id));
  const clothW = skinWeights(clothGeo, (s) => s.body === id('torso') || armBodies.has(s.body));

  const mkGeo = (g: { pos: Float32Array; nrm: Float32Array; idx: Uint32Array }, w: { si: Uint16Array; sw: Float32Array }) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(g.pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(g.nrm, 3));
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(w.si, 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(w.sw, 4));
    geo.setIndex(new THREE.BufferAttribute(g.idx, 1));
    geo.computeBoundingSphere();
    return geo;
  };
  const skinMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0xd9a68a), roughness: 0.5, metalness: 0,
    sheen: 0.35, sheenColor: new THREE.Color(0xff8a70), sheenRoughness: 0.6,
    clearcoat: 0.12, clearcoatRoughness: 0.55, specularIntensity: 0.45,
  });
  // cheap subsurface look: light wraps around the terminator, tinted red (blood under the skin)
  skinMat.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <lights_fragment_end>', /* glsl */ `
      #include <lights_fragment_end>
      #if NUM_DIR_LIGHTS > 0
        for (int i = 0; i < NUM_DIR_LIGHTS; i++) {
          float wrapNL = dot(geometryNormal, directionalLights[i].direction);
          float sss = smoothstep(-0.35, 0.25, wrapNL) - smoothstep(0.0, 0.6, wrapNL);
          reflectedLight.directDiffuse += directionalLights[i].color * vec3(0.55, 0.12, 0.06) * max(sss, 0.0) * diffuseColor.rgb * 0.6;
        }
      #endif
    `);
  };
  const clothMat = new THREE.MeshPhysicalMaterial({ color: 0x18181b, roughness: 0.85, metalness: 0, sheen: 1, sheenColor: new THREE.Color(0x4a4a55), sheenRoughness: 0.75 });

  const skeleton = new THREE.Skeleton(bones.map((b) => posed.get(b)! as THREE.Bone));
  const skin = new THREE.SkinnedMesh(mkGeo(skinGeo, skinW), skinMat);
  const clothes = new THREE.SkinnedMesh(mkGeo(clothGeo, clothW), clothMat);
  for (const m of [skin, clothes]) { m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; m.name = m === skin ? 'skin' : 'clothes'; }

  // nails: thin rounded plates on the back of each distal phalanx, skinned rigidly via its body
  const nails: THREE.Mesh[] = [];
  const nailMat = new THREE.MeshPhysicalMaterial({ color: 0xf2d4c8, roughness: 0.25, clearcoat: 0.8, clearcoatRoughness: 0.15, metalness: 0 });
  for (const k of [1, 2, 3, 4, 5]) {
    const b = k === 1 ? id('distal_thumb_r') : id(`distph${k}_r`);
    const o = posed.get(b);
    if (!o) continue;
    const base = k === 1 ? P('distal_thumb_r') : dip(k);
    const t = tip(k), dir = norm(sub(t, base));
    const s = k === 1 ? 1.15 : fingerScale[k];
    const geo = new THREE.SphereGeometry(1, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2);
    const nail = new THREE.Mesh(geo, nailMat);
    // place on the dorsal side (opposite to the palm normal, rotated with the finger's own frame)
    const center = add(lerp(base, t, 0.62), mul(palmN, -0.0072 * s));
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(-palmN[0], -palmN[1], -palmN[2]));
    const along = new THREE.Vector3(dir[0], dir[1], dir[2]);
    const m4 = new THREE.Matrix4().compose(new THREE.Vector3(...center), q, new THREE.Vector3(0.0058 * s, 0.0016, 0.0058 * s));
    // stretch along the finger
    const stretch = new THREE.Matrix4().makeScale(1, 1, 1.25);
    void along; void stretch;
    // express in the body frame (so it rides with the distal phalanx)
    const bodyM = new THREE.Matrix4().compose(new THREE.Vector3(xpos[3 * b], xpos[3 * b + 1], xpos[3 * b + 2]), quat(b), new THREE.Vector3(1, 1, 1));
    nail.applyMatrix4(new THREE.Matrix4().copy(bodyM).invert().multiply(m4));
    nail.castShadow = true;
    o.add(nail);
    nails.push(nail);
  }

  const group = new THREE.Group();
  group.name = 'skin-group';
  group.add(skin, clothes);
  return {
    group, skin, clothes, nails,
    stats: `skin ${skinGeo.idx.length / 3} tris, clothes ${clothGeo.idx.length / 3} tris, ${bones.length} bones, built in ${tBuild.toFixed(0)} ms`,
    // bind after the caller has added the group under the MuJoCo root and updated world matrices
    bind: () => { skin.bind(skeleton, skin.matrixWorld); clothes.bind(skeleton, clothes.matrixWorld); },
  } as SkinBuild & { bind: () => void };
}
