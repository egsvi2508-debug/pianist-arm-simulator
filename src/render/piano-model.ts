/**
 * Visual grand piano. All geometry is in the MuJoCo world frame (z up, metres); the caller
 * places it under a group rotated into Three.js' y-up frame. Keys, hammers and dampers are
 * separate objects posed every frame from their MuJoCo bodies.
 */
import * as THREE from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SIM } from '../../config/sim.config';
import { actionGeometry, buildKeys, KeyGeom, keyboardLeftX } from '../shared/keyboard';
import { keyActions } from '../shared/piano-mjcf';
import type { PianoMaterials } from './materials';

const P = SIM.piano;

export interface PianoVisual {
  group: THREE.Group;
  keys: Map<number, THREE.Object3D>;
  hammers: Map<number, THREE.Object3D>;
  dampers: Map<number, THREE.Object3D>;
  keyPickMeshes: THREE.Mesh[];
  /** copies hammer/damper poses into their instanced meshes (call after posing) */
  updateInstances: () => void;
  /** action (cross-section) view: hide the case and every key/hammer/damper right of maxX; null restores */
  setActionView: (maxX: number | null) => void;
  /** hide case, interior, strings, hammers and dampers (keys stay) — front study view of the pianist */
  setHideCase: (on: boolean) => void;
  /** hide the key slip / keybed (view from under the keys) */
  setCutaway: (on: boolean) => void;
  caseGroup: THREE.Group;
}

/** Outer outline of the case (x, y), from the front-left corner round the tail to the front-right. */
const OUTLINE: [number, number][] = [
  [-0.74, 0.16], [-0.74, 1.0], [-0.74, 1.75], [-0.727, 1.88], [-0.685, 1.97], [-0.61, 2.025], [-0.505, 2.05], [-0.40, 2.04],
  [-0.30, 2.0], [-0.205, 1.93], [-0.09, 1.8], [0.04, 1.62], [0.17, 1.41], [0.3, 1.19], [0.42, 0.99], [0.54, 0.79],
  [0.64, 0.61], [0.705, 0.45], [0.733, 0.31], [0.74, 0.16],
];

function denseOutline(pts: [number, number][], n = 260): THREE.Vector2[] {
  const curve = new THREE.SplineCurve(pts.map(([x, y]) => new THREE.Vector2(x, y)));
  return curve.getSpacedPoints(n);
}
/** Offsets an open polyline (closed implicitly by the front edge) inward by d. */
function offsetPolyline(pts: THREE.Vector2[], d: number): THREE.Vector2[] {
  const out: THREE.Vector2[] = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    const t = new THREE.Vector2().subVectors(b, a).normalize();
    const nrm = new THREE.Vector2(t.y, -t.x); // right-hand normal = inward for this clockwise outline
    out.push(new THREE.Vector2(pts[i].x + nrm.x * d, pts[i].y + nrm.y * d));
  }
  out[0].y = pts[0].y; out[out.length - 1].y = pts[pts.length - 1].y;
  return out;
}
function shapeFrom(pts: THREE.Vector2[]): THREE.Shape {
  const s = new THREE.Shape();
  s.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) s.lineTo(pts[i].x, pts[i].y);
  s.closePath();
  return s;
}
function inner(shape: THREE.Vector2[]): THREE.Path {
  const p = new THREE.Path();
  p.moveTo(shape[0].x, shape[0].y);
  for (let i = 1; i < shape.length; i++) p.lineTo(shape[i].x, shape[i].y);
  p.closePath();
  return p;
}
/** Max interior y at a given x (for string lengths). */
function interiorYAt(inn: THREE.Vector2[], x: number): number {
  let best = 0.5;
  for (let i = 1; i < inn.length; i++) {
    const a = inn[i - 1], b = inn[i];
    if ((a.x - x) * (b.x - x) <= 0 && a.x !== b.x) {
      const t = (x - a.x) / (b.x - a.x);
      best = Math.max(best, a.y + t * (b.y - a.y));
    }
  }
  return best;
}

function box(sx: number, sy: number, sz: number, mat: THREE.Material, x: number, y: number, z: number): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mat);
  m.position.set(x, y, z);
  m.castShadow = m.receiveShadow = true;
  return m;
}
function roundedBox(sx: number, sy: number, sz: number, r: number, mat: THREE.Material): THREE.Mesh {
  const s = new THREE.Shape();
  const hx = sx / 2 - r, hy = sy / 2 - r;
  s.moveTo(-hx, -sy / 2); s.lineTo(hx, -sy / 2); s.quadraticCurveTo(sx / 2, -sy / 2, sx / 2, -hy);
  s.lineTo(sx / 2, hy); s.quadraticCurveTo(sx / 2, sy / 2, hx, sy / 2); s.lineTo(-hx, sy / 2);
  s.quadraticCurveTo(-sx / 2, sy / 2, -sx / 2, hy); s.lineTo(-sx / 2, -hy); s.quadraticCurveTo(-sx / 2, -sy / 2, -hx, -sy / 2);
  const g = new THREE.ExtrudeGeometry(s, { depth: sz - 2 * r, bevelEnabled: true, bevelThickness: r, bevelSize: r * 0.9, bevelSegments: 3, curveSegments: 4 });
  g.translate(0, 0, -(sz - 2 * r) / 2);
  const m = new THREE.Mesh(g, mat);
  m.castShadow = m.receiveShadow = true;
  return m;
}

// ---------------------------------------------------------------- keys
function whiteKeyGeometry(k: KeyGeom): { top: THREE.BufferGeometry; stick: THREE.BufferGeometry } {
  const [px, yBal] = [k.pivot[0], k.pivot[1]];
  const h = P.keyStickHeight.v;
  const hd = k.head!, tl = k.tail;
  const bev = 0.0006;
  const s = new THREE.Shape();
  const X = (x: number) => x - px, Y = (y: number) => y - yBal;
  // L/T-shaped keytop outline, inset by the bevel
  s.moveTo(X(hd.x0 + bev), Y(hd.y0 + bev));
  s.lineTo(X(hd.x1 - bev), Y(hd.y0 + bev));
  s.lineTo(X(hd.x1 - bev), Y(hd.y1));
  s.lineTo(X(tl.x1 - bev), Y(hd.y1));
  s.lineTo(X(tl.x1 - bev), Y(tl.y1 + 0.004));
  s.lineTo(X(tl.x0 + bev), Y(tl.y1 + 0.004));
  s.lineTo(X(tl.x0 + bev), Y(hd.y1));
  s.lineTo(X(hd.x0 + bev), Y(hd.y1));
  s.closePath();
  const t = P.keyTopThickness.v;
  const top = new THREE.ExtrudeGeometry(s, { depth: t - 2 * bev, bevelEnabled: true, bevelThickness: bev, bevelSize: bev, bevelSegments: 2, curveSegments: 1 });
  top.translate(0, 0, h - t + bev);
  // front skirt of the keytop (the visible front face), slightly rounded
  const skirtH = P.whiteHeadFrontHeight.v - t;
  const skirt = new THREE.BoxGeometry(hd.x1 - hd.x0 - 2 * bev, 0.0022, skirtH);
  skirt.translate(X((hd.x0 + hd.x1) / 2), Y(0.0013), h - t - skirtH / 2 - 0.0002);
  const topG = mergeGeometries([top.index ? top.toNonIndexed() : top, skirt.toNonIndexed()])!;
  // wooden key stick under the keytop (visible from below and between keys)
  const stickW = Math.min(tl.x1 - tl.x0, hd.x1 - hd.x0) - 0.0006;
  const len = P.balanceRailToKeyEnd.v + yBal - 0.0025;
  const stick = new THREE.BoxGeometry(stickW, len, h - t - 0.0005);
  stick.translate(X((tl.x0 + tl.x1) / 2), Y(0.0025) + len / 2, (h - t) / 2 - 0.0002);
  const front = new THREE.BoxGeometry(hd.x1 - hd.x0 - 0.0008, hd.y1 - 0.0025, h - t - 0.0005 - skirtH);
  front.translate(X((hd.x0 + hd.x1) / 2), Y(0.0025) + (hd.y1 - 0.0025) / 2, (h - t - skirtH) / 2);
  return { top: topG, stick: mergeGeometries([stick.toNonIndexed(), front.toNonIndexed()])! };
}

function blackKeyGeometry(k: KeyGeom): { top: THREE.BufferGeometry; stick: THREE.BufferGeometry } {
  const [px, yBal] = [k.pivot[0], k.pivot[1]];
  const h = P.keyStickHeight.v;
  const tl = k.tail;
  const hb = (tl.x1 - tl.x0) / 2, ht = P.blackTopWidth.v / 2;
  const H = P.blackHeightAboveWhite.v + 0.002;
  const r = 0.0012;
  // cross-section (x, z) trapezoid with rounded top corners, extruded along y
  const s = new THREE.Shape();
  s.moveTo(-hb, 0); s.lineTo(hb, 0); s.lineTo(ht + r * 0.3, H - r);
  s.quadraticCurveTo(ht, H, ht - r, H); s.lineTo(-ht + r, H); s.quadraticCurveTo(-ht, H, -ht - r * 0.3, H - r); s.closePath();
  const L = tl.y1 - tl.y0;
  const g = new THREE.ExtrudeGeometry(s, { depth: L, steps: 48, bevelEnabled: false, curveSegments: 4 });
  // shape (x,z) extruded along +Z_e → rotate so Z_e runs along −y, then place
  g.rotateX(Math.PI / 2);
  g.translate(0, tl.y1 - yBal, h - 0.002);
  // sloped front: lower the top towards the front edge
  const pos = g.attributes.position as THREE.BufferAttribute;
  const y0 = tl.y0 - yBal, bevelLen = P.blackFrontBevel.v;
  const z0 = h - 0.002;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i), z = pos.getZ(i);
    const u = Math.min(1, Math.max(0, (y - y0) / bevelLen));
    const ztop = z0 + H * (0.55 + 0.45 * Math.sin((u * Math.PI) / 2));
    if (z > z0 + 1e-5) pos.setZ(i, z0 + (z - z0) * ((ztop - z0) / H));
  }
  g.computeVertexNormals();
  void px;
  const stickLen = P.balanceRailToKeyEnd.v + yBal - (tl.y0 + 0.005);
  const stick = new THREE.BoxGeometry(2 * hb - 0.001, stickLen, h - 0.003);
  stick.translate(0, tl.y0 + 0.005 - yBal + stickLen / 2, (h - 0.003) / 2);
  return { top: g, stick };
}

/** Bakes a little ambient occlusion into the vertex colours of the key sides near the bottom (the gaps between keys). */
function darkenSides(g: THREE.BufferGeometry, k: KeyGeom) {
  const pos = g.attributes.position, nrm = g.attributes.normal, col = g.attributes.color;
  const zTop = P.keyStickHeight.v + (k.black ? P.blackHeightAboveWhite.v : 0);
  for (let i = 0; i < pos.count; i++) {
    const side = Math.abs(nrm.getX(i)) > 0.6;
    if (!side) continue;
    const depth = Math.max(0, Math.min(1, (zTop - pos.getZ(i)) / 0.012));
    const f = 1 - 0.55 * depth;
    col.setXYZ(i, col.getX(i) * f, col.getY(i) * f, col.getZ(i) * f);
  }
}

// ---------------------------------------------------------------- hammers & dampers
/** Hammer parts merged by material, in the hammer-body frame (origin at the flange centre). */
function hammerGeometries(rK: number, rH: number, crownAbove: number, crownR: number, hk: number) {
  const ni = (g: THREE.BufferGeometry) => (g.index ? g.toNonIndexed() : g);
  // shape drawn in the hammer's side plane (s = along the shank = y, t = up = z), extruded across x
  const sideExtrude = (sh: THREE.Shape, width: number) => {
    const g = new THREE.ExtrudeGeometry(sh, { depth: width, bevelEnabled: true, bevelThickness: 0.0008, bevelSize: 0.0008, bevelSegments: 2, curveSegments: 14 });
    g.translate(0, 0, -width / 2);
    g.applyMatrix4(new THREE.Matrix4().set(0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1)); // (X,Y,Z) → (y,z,x)
    return ni(g);
  };
  // felt: rounded crown on top, flanks tapering into the moulding
  const top = crownAbove + crownR;
  const felt = new THREE.Shape();
  felt.moveTo(rH - 0.0085, crownAbove - 0.017);
  felt.quadraticCurveTo(rH - 0.009, crownAbove - 0.002, rH - crownR * 0.9, crownAbove + crownR * 0.45);
  felt.quadraticCurveTo(rH, top + 0.0012, rH + crownR * 0.9, crownAbove + crownR * 0.45);
  felt.quadraticCurveTo(rH + 0.009, crownAbove - 0.002, rH + 0.0085, crownAbove - 0.017);
  felt.closePath();
  const moulding = new THREE.Shape();
  moulding.moveTo(rH - 0.0075, crownAbove - 0.017);
  moulding.lineTo(rH + 0.0075, crownAbove - 0.017);
  moulding.lineTo(rH + 0.006, -0.006);
  moulding.quadraticCurveTo(rH, -0.009, rH - 0.0065, -0.004);
  moulding.closePath();
  const shank = new THREE.CylinderGeometry(0.0026, 0.0028, rH - 0.004, 10); // axis along y = along the shank
  shank.translate(0, (rH - 0.004) / 2, 0);
  const flange = new THREE.BoxGeometry(0.009, 0.014, 0.016);
  flange.translate(0, -0.003, -0.002);
  const knuckle = new THREE.CylinderGeometry(0.0055, 0.0055, 0.011, 14);
  knuckle.rotateZ(Math.PI / 2); knuckle.translate(0, rK, -hk);
  return {
    wood: mergeGeometries([ni(shank), sideExtrude(moulding, 0.0105), ni(flange)])!,
    felt: sideExtrude(felt, 0.0115),
    knuckle: ni(knuckle),
  };
}

/** Bakes an object's world transform into a copy of each mesh geometry, grouped by material. */
function mergeStaticByMaterial(root: THREE.Object3D): THREE.Mesh[] {
  root.updateMatrixWorld(true);
  const byMat = new Map<THREE.Material, { geos: THREE.BufferGeometry[]; cast: boolean }>();
  const remove: THREE.Object3D[] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || (m as unknown as THREE.InstancedMesh).isInstancedMesh || m.userData.keep) return;
    const mat = m.material as THREE.Material;
    let g = m.geometry.clone();
    if (g.index) g = g.toNonIndexed();
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    g.applyMatrix4(m.matrixWorld);
    const e = byMat.get(mat) ?? { geos: [], cast: false };
    e.geos.push(g); e.cast = e.cast || m.castShadow;
    byMat.set(mat, e);
    remove.push(m);
  });
  for (const m of remove) m.parent?.remove(m);
  const out: THREE.Mesh[] = [];
  for (const [mat, e] of byMat) {
    const mesh = new THREE.Mesh(mergeGeometries(e.geos)!, mat);
    mesh.castShadow = e.cast; mesh.receiveShadow = true;
    out.push(mesh);
  }
  return out;
}

export function buildPianoVisual(mats: PianoMaterials): PianoVisual {
  const group = new THREE.Group();
  const A = actionGeometry();
  const keys = buildKeys();
  const acts = new Map(keyActions(keys).map((a) => [a.key.midi, a]));
  const keyObjs = new Map<number, THREE.Object3D>();
  const hammers = new Map<number, THREE.Object3D>();
  const dampers = new Map<number, THREE.Object3D>();
  const pick: THREE.Mesh[] = [];
  const H = A.H;
  const xL = keyboardLeftX(), xR = -xL;

  // ---- keys
  for (const k of keys) {
    const o = new THREE.Group();
    o.name = `key_${k.midi}`;
    const geo = k.black ? blackKeyGeometry(k) : whiteKeyGeometry(k);
    // one draw call per key: keytop + stick merged, stick tinted wood via vertex colours
    const colorize = (g: THREE.BufferGeometry, c: THREE.Color) => {
      const n = g.attributes.position.count, arr = new Float32Array(3 * n);
      for (let i = 0; i < n; i++) { arr[3 * i] = c.r; arr[3 * i + 1] = c.g; arr[3 * i + 2] = c.b; }
      g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
      if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(2 * n), 2));
      return g.index ? g.toNonIndexed() : g;
    };
    // capstan + wippen/jack stack on the key at the capstan line, up to the knuckle (hidden by the
    // pinblock in normal views; visible in the action view)
    {
      const dCap = A.yCap - k.pivot[1];
      const zTopRel = A.zF - A.hk - A.rho - A.pivotZ;
      const h0 = P.keyStickHeight.v;
      const stack = mergeGeometries([
        new THREE.CylinderGeometry(0.003, 0.003, 0.008, 8).rotateX(Math.PI / 2).translate(0, dCap, h0 + 0.004),
        new THREE.BoxGeometry(0.009, 0.05, 0.012).translate(0, dCap + 0.004, h0 + 0.014),
        new THREE.BoxGeometry(0.006, 0.008, zTopRel - h0 - 0.02).translate(0, dCap, (zTopRel + h0 + 0.02) / 2),
      ].map((g) => (g.index ? g.toNonIndexed() : g)))!;
      for (const a of Object.keys(stack.attributes)) if (!['position', 'normal', 'uv'].includes(a)) stack.deleteAttribute(a);
      geo.stick = mergeGeometries([geo.stick.index ? geo.stick.toNonIndexed() : geo.stick, stack])!;
    }
    const hash = Math.sin(k.midi * 12.9898) * 43758.5453;
    const tint = 0.975 + 0.035 * (hash - Math.floor(hash));
    const topG = colorize(geo.top, new THREE.Color(tint, tint, tint * 0.995));
    const stickG = colorize(geo.stick, k.black ? new THREE.Color(0.9, 0.75, 0.55).multiplyScalar(6) : new THREE.Color(0.62, 0.5, 0.33));
    darkenSides(topG, k);
    for (const g of [topG, stickG]) for (const a of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(a)) g.deleteAttribute(a);
    const top = new THREE.Mesh(mergeGeometries([topG, stickG])!, k.black ? mats.ebony : mats.ivory);
    top.castShadow = top.receiveShadow = true;
    top.userData.midi = k.midi;
    o.add(top);
    o.position.set(...k.pivot);
    o.userData.midi = k.midi;
    group.add(o);
    keyObjs.set(k.midi, o);
    pick.push(top);
    // hammer (virtual object; drawn through an InstancedMesh)
    const hm = new THREE.Object3D();
    hm.position.set(k.pivot[0], A.yF, A.zF);
    hammers.set(k.midi, hm);
    // damper (virtual object; felt + wooden head drawn instanced, on the strings behind the strike point)
    if (k.damped) {
      const a = acts.get(k.midi)!;
      const d = new THREE.Object3D();
      d.position.set(k.pivot[0], k.pivot[1] + a.tailY, A.stringZ + 0.0012);
      d.userData.offsetY = A.yF + A.rH + 0.12 - (k.pivot[1] + a.tailY);
      dampers.set(k.midi, d);
    }
  }
  const hg = hammerGeometries(A.rK, A.rH, A.crownAbove, A.crownR, A.hk);
  const hamWood = new THREE.InstancedMesh(hg.wood, mats.moulding, keys.length);
  const hamFelt = new THREE.InstancedMesh(hg.felt, mats.hammerFelt, keys.length);
  const hamKnuckle = new THREE.InstancedMesh(hg.knuckle, mats.buckskin, keys.length);
  const dHead = mergeGeometries([
    new THREE.BoxGeometry(0.016, 0.034, 0.026).translate(0, 0, 0.019),
    new THREE.CylinderGeometry(0.0015, 0.0015, 0.06, 6).rotateX(Math.PI / 2).translate(0, 0, 0.06),
  ].map((g) => (g.index ? g.toNonIndexed() : g)))!;
  const dFelt = new THREE.BoxGeometry(0.016, 0.03, 0.006); dFelt.translate(0, 0, 0.003);
  const nd = dampers.size;
  const damperHead = new THREE.InstancedMesh(dHead, mats.damperHead, nd);
  const damperFelt = new THREE.InstancedMesh(dFelt, mats.hammerFelt, nd);
  for (const im of [hamWood, hamFelt, hamKnuckle, damperHead, damperFelt]) { im.frustumCulled = false; im.userData.keep = true; im.castShadow = true; group.add(im); }
  const tmpM = new THREE.Matrix4(), off = new THREE.Matrix4();
  let hiddenAbove: number | null = null;
  const zero = new THREE.Vector3(0, 0, 0);
  const updateInstances = () => {
    let i = 0;
    for (const k of keys) {
      const h = hammers.get(k.midi)!;
      tmpM.compose(h.position, h.quaternion, hiddenAbove !== null && (k.xCenter > hiddenAbove || k.xCenter <= hiddenAbove - 0.0125) ? zero : h.scale);
      hamWood.setMatrixAt(i, tmpM); hamFelt.setMatrixAt(i, tmpM); hamKnuckle.setMatrixAt(i, tmpM); i++;
    }
    let j = 0;
    for (const d of dampers.values()) {
      off.makeTranslation(0, d.userData.offsetY as number, 0);
      tmpM.compose(d.position, d.quaternion, hiddenAbove !== null && (d.position.x > hiddenAbove || d.position.x <= hiddenAbove - 0.0125) ? zero : d.scale).multiply(off);
      damperHead.setMatrixAt(j, tmpM); damperFelt.setMatrixAt(j, tmpM); j++;
    }
    for (const im of [hamWood, hamFelt, hamKnuckle, damperHead, damperFelt]) im.instanceMatrix.needsUpdate = true;
  };
  updateInstances();

  // ---- case
  const outer = denseOutline(OUTLINE);
  const inn = offsetPolyline(outer, 0.045);
  const caseBottom = 0.625, rimTop = 0.995;
  // The rim is a U: side walls + tail, open at the front where the keyboard sits.
  const ribbon = [...outer, ...[...inn].reverse()];
  const rimG = new THREE.ExtrudeGeometry(shapeFrom(ribbon), { depth: rimTop - caseBottom - 0.01, bevelEnabled: true, bevelThickness: 0.005, bevelSize: 0.004, bevelSegments: 3, curveSegments: 1 });
  rimG.translate(0, 0, caseBottom + 0.005);
  const rim = new THREE.Mesh(toCreasedNormals(rimG, Math.PI / 5), mats.lacquer);
  rim.castShadow = rim.receiveShadow = true;
  group.add(rim);
  // belly rail (front wall of the case) stays below the keys
  const belly = box(2 * 0.695, 0.04, H - 0.06 - caseBottom, mats.lacquer, 0, 0.18, caseBottom + (H - 0.06 - caseBottom) / 2);
  belly.userData.cutaway = true;
  group.add(belly);
  // bottom of the case
  const bottom = new THREE.Mesh(new THREE.ShapeGeometry(shapeFrom(outer)), mats.lacquer);
  bottom.position.z = caseBottom; bottom.rotation.x = Math.PI; bottom.scale.y = -1;
  bottom.userData.cutaway = true;
  group.add(bottom);
  // soundboard and plate
  const sbPts = inn.filter((p) => p.y >= 0.5);
  sbPts.unshift(new THREE.Vector2(inn[0].x, 0.5)); sbPts.push(new THREE.Vector2(inn[inn.length - 1].x, 0.5));
  const sb = new THREE.Mesh(new THREE.ShapeGeometry(shapeFrom(sbPts)), mats.spruce);
  sb.position.z = 0.818; sb.receiveShadow = true; sb.userData.interior = true;
  group.add(sb);
  // long bridge on the soundboard under the far ends of the speaking lengths
  {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 40; i++) {
      const u = i / 40, x = 0.66 - 1.2 * u;
      const yEnd = interiorYAt(inn, x) - 0.2;
      pts.push(new THREE.Vector3(x, Math.max(0.55, yEnd), 0.845));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const bridge = new THREE.Mesh(new THREE.TubeGeometry(curve, 80, 0.012, 6, false), mats.wood);
    bridge.scale.z = 1;
    bridge.castShadow = true; bridge.userData.interior = true;
    group.add(bridge);
    // hitch pins along the far end of the strings
    const hp = new THREE.CylinderGeometry(0.0018, 0.0018, 0.014, 6); hp.rotateX(Math.PI / 2);
    const hpins = new THREE.InstancedMesh(hp, mats.steel, keys.length);
    hpins.userData.pins = true;
    const m = new THREE.Matrix4();
    keys.forEach((k, i) => { const yE = Math.max(0.55, interiorYAt(inn, k.xCenter) - 0.09); m.makeTranslation(k.xCenter, yE, A.stringZ + 0.004); hpins.setMatrixAt(i, m); });
    group.add(hpins);
    // capo bar across the treble section
    const capo = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.025, 0.03), mats.plate);
    capo.position.set(0.33, 0.375, A.stringZ + 0.016);
    capo.castShadow = true; capo.userData.interior = true;
    group.add(capo);
  }
  // pinblock (wood, under the plate flange) covers the action between the fallboard and the agraffes
  { const pb = box(1.36, 0.2, 0.03, mats.wood, 0, 0.265, 0.826); pb.userData.interior = true; group.add(pb); }
  const plateOutline = offsetPolyline(outer, 0.05).filter((p) => p.y > 0.2).map((p) => p.clone());
  plateOutline.unshift(new THREE.Vector2(-0.69, 0.17)); plateOutline.push(new THREE.Vector2(0.69, 0.17));
  const plateShape = shapeFrom(plateOutline);
  // characteristic plate openings
  const holes: [number, number, number, number][] = [[-0.45, 1.25, 0.16, 0.45], [-0.12, 1.05, 0.14, 0.38], [0.2, 0.78, 0.12, 0.22], [-0.45, 0.65, 0.14, 0.16], [0.42, 0.55, 0.1, 0.12]];
  for (const [cx, cy, rx, ry] of holes) { const p = new THREE.Path(); p.absellipse(cx, cy, rx, ry, 0, Math.PI * 2, true, 0); plateShape.holes.push(p); }
  const plateG = new THREE.ExtrudeGeometry(plateShape, { depth: 0.014, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.004, bevelSegments: 2, curveSegments: 16 });
  plateG.translate(0, 0, 0.835);
  const plate = new THREE.Mesh(plateG, mats.plate);
  plate.castShadow = plate.receiveShadow = true; plate.userData.interior = true;
  group.add(plate);
  // strings: drawn into a mipmapped alpha texture on two planes (tenor/treble, and the overstrung
  // bass 22 mm higher). Sub-millimetre cylinders alias badly; a texture filters cleanly at any distance.
  {
    const X0 = -0.72, X1 = 0.72, Y0 = 0.34, Y1 = 2.04;
    const TW = 4096, TH = 2048;
    const mk = () => { const c = document.createElement('canvas'); c.width = TW; c.height = TH; const g = c.getContext('2d')!; g.fillStyle = '#000'; g.fillRect(0, 0, TW, TH); g.strokeStyle = '#fff'; g.lineCap = 'round'; return { c, g }; };
    const treble = mk(), bassC = mk();
    const U = (x: number) => ((x - X0) / (X1 - X0)) * TW, V = (y: number) => (1 - (y - Y0) / (Y1 - Y0)) * TH;
    const pxPerM = TW / (X1 - X0);
    for (const k of keys) {
      const n = k.midi < 29 ? 1 : k.midi < 41 ? 2 : 3;
      const bass = k.midi < 41;
      const y0 = 0.36;
      const diam = bass ? 0.0024 + (41 - k.midi) * 0.00012 : 0.00125 - (k.midi - 41) * 0.000003;
      const g = bass ? bassC.g : treble.g;
      g.lineWidth = Math.max(1.2, diam * pxPerM);
      for (let i = 0; i < n; i++) {
        const x0 = k.xCenter + (i - (n - 1) / 2) * 0.0026;
        if (bass) {
          const yaw = 0.2 + 0.1 * (41 - k.midi) / 20;
          const L = Math.max(0.9, interiorYAt(inn, k.xCenter - 0.25) - 0.15 - y0) / Math.cos(yaw);
          g.beginPath(); g.moveTo(U(x0), V(y0)); g.lineTo(U(x0 - Math.sin(yaw) * L), V(y0 + Math.cos(yaw) * L)); g.stroke();
        } else {
          const yEnd = Math.max(0.55, interiorYAt(inn, k.xCenter) - 0.09);
          g.beginPath(); g.moveTo(U(x0), V(y0)); g.lineTo(U(x0), V(yEnd)); g.stroke();
        }
      }
    }
    const plane = (cv: HTMLCanvasElement, mat: THREE.MeshStandardMaterial, z: number) => {
      const t = new THREE.CanvasTexture(cv);
      t.anisotropy = 16; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
      const m = mat.clone();
      m.alphaMap = t; m.transparent = true; m.depthWrite = false; m.side = THREE.DoubleSide;
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(X1 - X0, Y1 - Y0), m);
      mesh.position.set((X0 + X1) / 2, (Y0 + Y1) / 2, z);
      mesh.userData.keep = true;
      mesh.renderOrder = 2;
      group.add(mesh);
    };
    plane(treble.c, mats.steel, A.stringZ + 0.0006);
    plane(bassC.c, mats.copper, A.stringZ + 0.0226);
  }
  // tuning pins row
  {
    const m4 = new THREE.Matrix4();
    const pinG = new THREE.CylinderGeometry(0.0035, 0.0035, 0.02, 8); pinG.rotateX(Math.PI / 2);
    const pins = new THREE.InstancedMesh(pinG, mats.steel, keys.length * 2);
    pins.userData.pins = true;
    let i = 0;
    for (const k of keys) for (let j = 0; j < 2; j++) { m4.makeTranslation(k.xCenter + (j - 0.5) * 0.008, 0.30 + j * 0.018, A.stringZ + 0.012); pins.setMatrixAt(i++, m4); }
    group.add(pins);
  }
  // keybed, key frame, cheek blocks, key slip, nameboard/fallboard
  const keybedZ = A.pivotZ - 0.012;
  const keybed = box(xR * 2 + 2 * P.cheekBlockWidth.v + 0.01, 0.42, 0.03, mats.lacquer, 0, 0.17, keybedZ - 0.015);
  const keyframe = box(xR * 2, 0.42, 0.012, mats.keyWood, 0, 0.19, keybedZ + 0.005);
  keybed.userData.cutaway = keyframe.userData.cutaway = true;
  group.add(keybed, keyframe);
  for (const s of [-1, 1]) {
    const cb = roundedBox(P.cheekBlockWidth.v + 0.012, 0.19, 0.088, 0.012, mats.lacquer);
    cb.position.set(s * (xR + P.cheekBlockWidth.v / 2 + 0.008), 0.073, H - 0.006);
    group.add(cb);
  }
  const slip = roundedBox(xR * 2 + 2 * P.cheekBlockWidth.v + 0.004, 0.02, P.keySlipHeight.v, 0.004, mats.lacquer);
  slip.position.set(0, -0.012, H - 0.004 - P.keySlipHeight.v / 2);
  slip.userData.cutaway = true;
  group.add(slip);
  // red felt strip in front of the keys (front rail punching cloth visible in the gap)
  group.add(box(xR * 2, 0.004, 0.006, mats.felt, 0, -0.0025, H - P.keyStickHeight.v - 0.001));
  // back felt strip under the fallboard and the nameboard
  group.add(box(xR * 2, 0.008, 0.006, mats.felt, 0, P.fallboardFrontY.v - 0.002, H + 0.006));
  const innerW = 2 * 0.697;
  const nameboard = roundedBox(innerW, 0.018, 0.085, 0.004, mats.lacquer);
  nameboard.position.set(0, P.fallboardFrontY.v + 0.009, H + 0.05);
  group.add(nameboard);
  // folded fallboard lying on top behind the nameboard
  // the open fallboard stands almost upright behind the nameboard, leaning back, up to the desk base
  const fbH = rimTop - 0.03 - (H + 0.085);
  const fb = roundedBox(innerW, 0.016, fbH, 0.006, mats.lacquer);
  fb.rotation.x = -0.16;
  fb.position.set(0, P.fallboardFrontY.v + 0.012 + Math.sin(0.16) * fbH / 2, H + 0.085 + Math.cos(0.16) * fbH / 2);
  group.add(fb);
  // music desk on its base board (the base board covers the tuning pins and pinblock, as on a real grand)
  const deskBase = roundedBox(innerW, 0.25, 0.02, 0.006, mats.lacquer);
  deskBase.position.set(0, 0.285, rimTop - 0.012);
  group.add(deskBase);
  const desk = new THREE.Group();
  {
    const w = 0.84, hgt = 0.3;
    const sh = new THREE.Shape();
    sh.moveTo(-w / 2, 0); sh.lineTo(w / 2, 0); sh.lineTo(w / 2, hgt * 0.92);
    sh.quadraticCurveTo(0, hgt * 1.04, -w / 2, hgt * 0.92); sh.closePath();
    for (let i = -3; i <= 3; i++) { // fretwork slots
      if (i === 0) continue;
      const hole = new THREE.Path(); const cx = i * 0.1;
      hole.absellipse(cx, hgt * 0.55, 0.012, 0.075, 0, Math.PI * 2, true, 0);
      sh.holes.push(hole);
    }
    const g = new THREE.ExtrudeGeometry(sh, { depth: 0.016, bevelEnabled: true, bevelThickness: 0.003, bevelSize: 0.003, bevelSegments: 2, curveSegments: 12 });
    g.rotateX(Math.PI / 2); // shape (x, up) → stands in the x–z plane
    g.translate(0, 0.008, 0.012);
    const board = new THREE.Mesh(g, mats.lacquer);
    board.castShadow = true;
    const ledge = roundedBox(0.86, 0.05, 0.016, 0.005, mats.lacquer);
    ledge.position.set(0, -0.022, 0.008);
    const lip = roundedBox(0.86, 0.008, 0.03, 0.003, mats.lacquer);
    lip.position.set(0, -0.045, 0.02);
    desk.add(board, ledge, lip);
  }
  desk.position.set(0, 0.255, rimTop + 0.0);
  desk.rotation.x = 0.24;
  group.add(desk);
  // lid (hinged on the bass side, propped open). The front flap is folded back onto the main lid.
  const lidPts = denseOutline(OUTLINE).map((p) => p.clone());
  lidPts[0].y = lidPts[lidPts.length - 1].y = 0.12;
  const mainPts = lidPts.filter((p) => p.y >= 0.42);
  mainPts.unshift(new THREE.Vector2(-0.745, 0.42)); mainPts.push(new THREE.Vector2(0.745, 0.42));
  const lidG = new THREE.ExtrudeGeometry(shapeFrom(mainPts.map((p) => new THREE.Vector2(p.x * 1.004, p.y))), { depth: 0.019, bevelEnabled: true, bevelThickness: 0.003, bevelSize: 0.003, bevelSegments: 2, curveSegments: 1 });
  lidG.translate(0.745, 0, 0);
  const lid = new THREE.Mesh(lidG, mats.lacquer);
  lid.castShadow = lid.receiveShadow = true;
  const flapG = new THREE.ExtrudeGeometry(shapeFrom([new THREE.Vector2(-0.745, 0.42), new THREE.Vector2(0.745, 0.42), new THREE.Vector2(0.745, 0.72), new THREE.Vector2(-0.745, 0.72)]), { depth: 0.017, bevelEnabled: true, bevelThickness: 0.003, bevelSize: 0.003, bevelSegments: 2, curveSegments: 1 });
  flapG.translate(0.745, 0, 0.024);
  const flap = new THREE.Mesh(flapG, mats.lacquer);
  flap.castShadow = true;
  // hinges
  const lidPivot = new THREE.Group();
  lidPivot.position.set(-0.745, 0, rimTop + 0.002);
  lidPivot.rotation.y = -P.lidPropAngle.v;
  lidPivot.add(lid, flap);
  group.add(lidPivot);
  for (const hy of [0.7, 1.2, 1.7]) group.add(box(0.012, 0.06, 0.012, mats.brass, -0.748, hy, rimTop + 0.004));
  // prop stick: stands in a cup on the rim near the bentside and meets a socket under the lid
  {
    const base = new THREE.Vector3(0.47, 0.82, rimTop + 0.006);
    const lidLocal = new THREE.Vector3(0.55 + 0.745, 0.95, -0.004);
    const lidPt = lidLocal.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), -P.lidPropAngle.v).add(new THREE.Vector3(-0.745, 0, rimTop + 0.002));
    const len = base.distanceTo(lidPt);
    const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.0085, 0.011, len, 12), mats.lacquer);
    stick.position.copy(base).add(lidPt).multiplyScalar(0.5);
    stick.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), lidPt.clone().sub(base).normalize());
    stick.castShadow = true;
    group.add(stick);
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.02, 0.012, 16), mats.brass);
    cup.rotation.x = Math.PI / 2; cup.position.copy(base).setZ(rimTop + 0.004);
    const socket = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.01, 16), mats.brass);
    socket.position.copy(lidPt);
    socket.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(Math.sin(P.lidPropAngle.v), 0, -Math.cos(P.lidPropAngle.v)).negate());
    group.add(cup, socket);
  }
  // legs with brass casters
  const legProfile = [[0.0, 0.0], [0.05, 0.0], [0.062, 0.03], [0.058, 0.07], [0.046, 0.1], [0.044, 0.18], [0.05, 0.36], [0.058, 0.48], [0.075, 0.54], [0.08, caseBottom - 0.02], [0.0, caseBottom - 0.02]].map(([r, z]) => new THREE.Vector2(r, z));
  const legG = new THREE.LatheGeometry(legProfile, 24); legG.rotateX(Math.PI / 2);
  for (const [lx, ly] of [[-0.64, 0.12], [0.64, 0.12], [-0.42, 1.78]]) {
    const leg = new THREE.Mesh(legG, mats.lacquer);
    leg.position.set(lx, ly, 0.035);
    leg.castShadow = true;
    group.add(leg);
    const caster = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.03, 16), mats.brass);
    caster.rotation.z = Math.PI / 2; caster.position.set(lx, ly, 0.022);
    group.add(caster);
  }
  // pedal lyre: two turned posts between a top block and the pedal box, trapeze rods, three
  // brass pedals, and a brace rod back to the case bottom
  {
    const lyre = new THREE.Group();
    const top = roundedBox(0.3, 0.1, 0.05, 0.01, mats.lacquer); top.position.set(0, 0, caseBottom - 0.03); lyre.add(top);
    const boxL = roundedBox(0.34, 0.13, 0.075, 0.012, mats.lacquer); boxL.position.set(0, 0, 0.065); lyre.add(boxL);
    const postProfile = [[0.0, 0], [0.024, 0], [0.024, 0.02], [0.016, 0.06], [0.02, 0.2], [0.014, 0.35], [0.019, 0.42], [0.024, 0.44], [0.0, 0.44]].map(([r, z]) => new THREE.Vector2(r, z));
    const postG = new THREE.LatheGeometry(postProfile, 18); postG.rotateX(Math.PI / 2);
    const postH = caseBottom - 0.06 - 0.1;
    for (const sgn of [-1, 1]) { const p = new THREE.Mesh(postG, mats.lacquer); p.scale.set(1, 1, postH / 0.44); p.position.set(sgn * 0.11, 0, 0.1); p.castShadow = true; lyre.add(p); }
    for (const x of [-0.04, 0, 0.04]) { const r = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.0035, postH, 6), mats.brass); r.rotation.x = Math.PI / 2; r.position.set(x, 0.02, 0.1 + postH / 2); lyre.add(r); }
    for (const sgn of [-1, 0, 1]) {
      const ps = new THREE.Shape();
      ps.moveTo(-0.011, 0.02); ps.lineTo(0.011, 0.02); ps.lineTo(0.019, -0.13); ps.quadraticCurveTo(0, -0.142, -0.019, -0.13); ps.closePath();
      const pg = new THREE.ExtrudeGeometry(ps, { depth: 0.008, bevelEnabled: true, bevelThickness: 0.002, bevelSize: 0.002, bevelSegments: 2, curveSegments: 8 });
      const ped = new THREE.Mesh(pg, mats.brass);
      ped.position.set(sgn * 0.065, -0.05, 0.074); ped.rotation.x = -0.1;
      lyre.add(ped);
    }
    const braceLen = 0.62;
    const brace = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, braceLen, 8), mats.lacquer);
    brace.position.set(0, 0.28, 0.32); brace.rotation.x = -Math.atan2(caseBottom - 0.1, 0.55) + Math.PI / 2;
    lyre.add(brace);
    lyre.position.set(0, 0.3, 0);
    group.add(lyre);
  }
  // plate struts (raised bars) — visible through the open lid
  for (const [x0, y0, x1, y1] of [[-0.55, 0.5, -0.45, 1.8], [-0.25, 0.48, -0.15, 1.6], [0.05, 0.47, 0.12, 1.25], [0.3, 0.46, 0.33, 0.95]]) {
    const len = Math.hypot(x1 - x0, y1 - y0);
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.03, len, 0.03), mats.plate);
    bar.position.set((x0 + x1) / 2, (y0 + y1) / 2, 0.862);
    bar.rotation.z = -Math.atan2(x1 - x0, y1 - y0);
    bar.castShadow = true; bar.userData.interior = true;
    group.add(bar);
  }
  // soft contact shadows on the floor under legs, lyre and case (cheap grounding)
  {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g2 = c.getContext('2d')!;
    const gr = g2.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(0,0,0,0.85)'); gr.addColorStop(0.45, 'rgba(0,0,0,0.45)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g2.fillStyle = gr; g2.fillRect(0, 0, 128, 128);
    const blob = new THREE.CanvasTexture(c);
    const mat = new THREE.MeshBasicMaterial({ map: blob, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, toneMapped: false });
    const spots: [number, number, number, number, number][] = [[-0.64, 0.12, 0.2, 0.2, 0.9], [0.64, 0.12, 0.2, 0.2, 0.9], [-0.42, 1.78, 0.2, 0.2, 0.9], [0, 0.3, 0.42, 0.26, 0.8], [-0.1, 0.9, 1.7, 2.4, 0.35]];
    for (const [x, y, sx, sy, o] of spots) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(sx, sy), mat.clone());
      (m.material as THREE.MeshBasicMaterial).opacity = o;
      m.position.set(x, y, 0.0015);
      m.userData.keep = true;
      m.renderOrder = 1;
      group.add(m);
    }
  }
  // merge everything static (case, plate, legs…) by material: a handful of draw calls instead of dozens
  const caseRoot = new THREE.Group(), interiorRoot = new THREE.Group();
  const keep = new Set<THREE.Object3D>([...keyObjs.values()]);
  for (const c of [...group.children]) if (!keep.has(c) && !(c as THREE.InstancedMesh).isInstancedMesh && !c.userData.cutaway && !c.userData.keep) {
    group.remove(c); (c.userData.interior ? interiorRoot : caseRoot).add(c);
  }
  const caseGroup = new THREE.Group(), interiorGroup = new THREE.Group();
  for (const m of mergeStaticByMaterial(caseRoot)) caseGroup.add(m);
  for (const m of mergeStaticByMaterial(interiorRoot)) interiorGroup.add(m);
  group.add(caseGroup, interiorGroup);
  // the interior (plate, strings, soundboard…) sits under the lid: its shadows only cost a second
  // draw of every string, so it receives shadows but does not cast them; the same for the hammer
  // and damper rows (instanced)
  interiorGroup.traverse((o) => { o.castShadow = false; });
  group.traverse((o) => { if ((o as THREE.InstancedMesh).isInstancedMesh) o.castShadow = false; });
  // parts that the cutaway / action views hide
  const actionHidden: THREE.Object3D[] = [];
  group.traverse((o) => { if (o.userData.keep && (o as THREE.Mesh).isMesh && !(o as THREE.InstancedMesh).isInstancedMesh) actionHidden.push(o); });
  group.traverse((o) => { if ((o as THREE.InstancedMesh).isInstancedMesh && o.userData.pins) actionHidden.push(o); });
  // a single string drawn in the action view (the full string bed is hidden there)
  // short section of the hammer flange rail, shown only in the action view
  const hammerRail = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.022, 0.014), mats.moulding);
  hammerRail.position.set(0, A.yF - 0.004, A.zF - 0.016);
  hammerRail.visible = false;
  group.add(hammerRail);
  const actionString = new THREE.Mesh(new THREE.CylinderGeometry(0.0007, 0.0007, 1.2, 6), mats.steel);
  actionString.position.set(0, 0.36 + 0.6, A.stringZ + 0.0007);
  actionString.visible = false;
  group.add(actionString);
  const cutawayParts: THREE.Object3D[] = [];
  group.traverse((o) => { if (o.userData.cutaway) cutawayParts.push(o); });
  // Visibility is derived from two independent view states: the action cross-section (actionX) and
  // the front study view of the pianist (caseHidden).
  let actionX: number | null = null, caseHidden = false;
  const instanced: THREE.Object3D[] = [];
  group.traverse((o) => { if ((o as THREE.InstancedMesh).isInstancedMesh) instanced.push(o); });
  const updateVisibility = () => {
    const normal = actionX === null && !caseHidden;
    caseGroup.visible = interiorGroup.visible = normal;
    for (const o of cutawayParts) o.visible = actionX === null && !caseHidden ? !cutawayActive : false;
    for (const o of actionHidden) o.visible = normal;
    for (const o of instanced) o.visible = !caseHidden && (actionX === null || !o.userData.pins);
    for (const [m, o] of keyObjs) { const x = keys.find((k) => k.midi === m)!.xCenter; o.visible = actionX === null || (x <= actionX && x > actionX - 0.0125); }
    actionString.visible = hammerRail.visible = actionX !== null;
    if (actionX !== null) { actionString.position.x = actionX - 0.012; hammerRail.position.x = actionX - 0.012; }
    hiddenAbove = actionX;
    updateInstances();
  };
  let cutawayActive = false;
  const setActionView = (maxX: number | null) => { actionX = maxX; updateVisibility(); };
  const setHideCase = (on: boolean) => { caseHidden = on; updateVisibility(); };
  const setCutaway = (on: boolean) => { cutawayActive = on; updateVisibility(); };
  return { group, keys: keyObjs, hammers, dampers, keyPickMeshes: pick, updateInstances, setActionView, setHideCase, setCutaway, caseGroup };
}
