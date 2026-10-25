/**
 * Skeleton rendering for the arm scene: every MuJoCo mesh geom (bones of the arm, shoulder
 * girdle, thorax, spine, skull) is drawn from the model's own mesh data and posed from its body.
 * Also the piano bench (visual).
 */
import * as THREE from 'three';
import type { MeshGeomInfo } from '../physics/arm-commands';
import { SIM } from '../../config/sim.config';

export interface ArmVisual {
  group: THREE.Group;
  /** body id → object posed from MuJoCo */
  bodies: Map<number, THREE.Object3D>;
  boneMaterial: THREE.MeshPhysicalMaterial;
}

const ARM_CASTERS = /^(humerus_r|ulna_r|radius_r|lunate_r|scaphoid_r|pisiform_r|triquetrum_r|capitate_r|trapezium_r|trapezoid_r|hamate_r|firstmc_r|secondmc_r|thirdmc_r|fourthmc_r|fifthmc_r|proximal_thumb_r|distal_thumb_r|\dproxph_r|midph\d_r|distph\d_r)$/;

export function buildArmVisual(meshes: MeshGeomInfo[], bodyNames: string[]): ArmVisual {
  const group = new THREE.Group();
  const bodies = new Map<number, THREE.Object3D>();
  const boneMaterial = new THREE.MeshPhysicalMaterial({
    color: 0xe8dcc6, roughness: 0.55, metalness: 0, clearcoat: 0.15, clearcoatRoughness: 0.5,
    sheen: 0.3, sheenColor: new THREE.Color(0xfff2dc),
  });
  for (const m of meshes) {
    let o = bodies.get(m.body);
    if (!o) { o = new THREE.Group(); o.name = bodyNames[m.body] ?? `body${m.body}`; bodies.set(m.body, o); group.add(o); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(m.vert, 3));
    g.setIndex(new THREE.BufferAttribute(m.face, 1));
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, boneMaterial);
    mesh.position.set(m.pos[0], m.pos[1], m.pos[2]);
    mesh.quaternion.set(m.quat[1], m.quat[2], m.quat[3], m.quat[0]);
    // only the arm itself casts shadows (onto the keys, the bench and the body): the thorax, spine and
    // skull would just double their (heavy) draw cost in the shadow pass
    mesh.castShadow = ARM_CASTERS.test(o.name);
    mesh.receiveShadow = true;
    mesh.name = m.name;
    o.add(mesh);
  }
  return { group, bodies, boneMaterial };
}

/** A concert bench: padded top, lacquered frame, four legs; positioned under the pianist. */
export function buildBench(centerY: number, mats: { bench: THREE.Material; benchTop: THREE.Material }): THREE.Group {
  const g = new THREE.Group();
  const H = SIM.pianist.benchHeight.v;
  const W = 0.6, D = 0.34;
  const top = new THREE.Mesh(new THREE.BoxGeometry(W, D, 0.06, 4, 4, 1), mats.benchTop);
  top.position.set(0, 0, H - 0.03);
  const pos = top.geometry.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) { // soften the cushion edges
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    if (z > 0) pos.setZ(i, z - 0.012 * (Math.abs(x) / (W / 2)) ** 6 - 0.012 * (Math.abs(y) / (D / 2)) ** 6);
  }
  top.geometry.computeVertexNormals();
  const frame = new THREE.Mesh(new THREE.BoxGeometry(W + 0.02, D + 0.02, 0.05), mats.bench);
  frame.position.set(0, 0, H - 0.085);
  g.add(top, frame);
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.016, H - 0.11, 12), mats.bench);
    leg.rotation.x = Math.PI / 2;
    leg.position.set(sx * (W / 2 - 0.04), sy * (D / 2 - 0.04), (H - 0.11) / 2);
    g.add(leg);
  }
  g.traverse((o) => { (o as THREE.Mesh).castShadow = (o as THREE.Mesh).receiveShadow = true; });
  g.position.y = centerY;
  return g;
}
