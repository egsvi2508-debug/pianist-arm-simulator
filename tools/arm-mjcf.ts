/**
 * Builds the arm scene MJCF: vendored MyoArm (torso scaffold + right arm, 63 muscles) placed on
 * the bench facing the keyboard, with config overrides (joint ranges, de Leva segment masses,
 * passive joint properties), pose-mode servos, and the keys within reach.
 */
import fs from 'node:fs';
import { DOMParser, XMLSerializer, Element as XElement } from '@xmldom/xmldom';
import { SIM } from '../config/sim.config';
import { pianoMjcf } from '../src/shared/piano-mjcf';
import { POSE_JOINTS } from '../src/shared/arm-joints';
export { POSE_JOINTS };

const PI = SIM.pianist;

const fmt = (x: number) => Number(x.toPrecision(7)).toString();

type V3 = [number, number, number];
function quatMul(a: number[], b: number[]) {
  return [
    a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
    a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
    a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
    a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0],
  ];
}
function rotate(q: number[], v: V3): V3 {
  const p = quatMul(quatMul(q, [0, ...v]), [q[0], -q[1], -q[2], -q[3]]);
  return [p[1], p[2], p[3]];
}

export interface CompiledInertia { mass: number; ipos: number[]; iquat: number[]; inertia: number[] }

/**
 * Two passes: call once without `compiled` (no mass scaling), compile that model in MuJoCo, then
 * call again with the compiled per-body inertias so masses can be scaled to de Leva exactly —
 * several MyoArm bodies have no <inertial> and get their mass from their bone mesh volume.
 */
export function buildArmScene(compiled?: Map<string, CompiledInertia>): { xml: string; meshes: string[] } {
  const src = fs.readFileSync('vendor/myoarm/myoarm_r.xml', 'utf8');
  const doc = new DOMParser().parseFromString(src, 'text/xml');
  const root = doc.documentElement as unknown as XElement;
  const all = (tag: string) => Array.from(root.getElementsByTagName(tag)) as unknown as XElement[];
  const byName = (tag: string, name: string) => all(tag).find((e) => e.getAttribute('name') === name);

  // ---------------------------------------------------------------- place the pianist
  // Full Body frame: turn 180° about z (face +y, toward the keys), then lean the trunk forward.
  const qz = [0, 0, 0, 1];
  const lean = PI.trunkLean.v;
  const qx = [Math.cos(-lean / 2), Math.sin(-lean / 2), 0, 0];
  const q = quatMul(qx, qz);
  // humerus (glenohumeral) origin relative to the Full Body origin, measured on the vendored model
  const shoulderLocal: V3 = [-0.17, 0.1, 0.474];
  const rs = rotate(q, shoulderLocal);
  const target: V3 = [PI.shoulderX.v, -PI.shoulderBehindKeys.v, PI.shoulderHeight.v];
  const pos: V3 = [target[0] - rs[0], target[1] - rs[1], target[2] - rs[2]];
  const fb = byName('body', 'Full Body')!;
  fb.setAttribute('pos', pos.map(fmt).join(' '));
  fb.setAttribute('quat', q.map(fmt).join(' '));

  // ---------------------------------------------------------------- joint overrides
  const setJ = (name: string, attrs: Record<string, string>) => {
    const j = byName('joint', name);
    if (!j) throw new Error(`joint ${name} not found`);
    for (const [k, v] of Object.entries(attrs)) j.setAttribute(k, v);
  };
  const r2 = (r: [number, number]) => `${fmt(r[0])} ${fmt(r[1])}`;
  setJ('flexion_r', { range: r2(PI.wristFlexionRange.v), damping: fmt(PI.wristDamping.v), armature: fmt(PI.wristArmature.v) });
  setJ('deviation_r', { range: r2(PI.wristDeviationRange.v), damping: fmt(PI.wristDamping.v), armature: fmt(PI.wristArmature.v) });
  setJ('pro_sup_r', { damping: fmt(PI.wristDamping.v * 2), armature: fmt(PI.wristArmature.v) });
  setJ('elbow_flexion_r', { damping: fmt(PI.elbowDamping.v) });
  for (const j of ['elv_angle_r', 'shoulder_elv_r', 'shoulder_rot_r', 'shoulder1_r2_r']) setJ(j, { damping: fmt(PI.shoulderDamping.v) });
  const fingerJ = { damping: fmt(PI.fingerDamping.v), armature: fmt(PI.fingerArmature.v) };
  for (const d of [2, 3, 4, 5]) {
    setJ(`mcp${d}_flexion_r`, { ...fingerJ, range: `${fmt(PI.mcpExtension.v)} 1.5708` });
    setJ(`mcp${d}_abduction_r`, { ...fingerJ, range: r2(PI.mcpAbductionRange.v) });
    setJ(d === 4 ? 'pm4_flexion' : `pm${d}_flexion_r`, { ...fingerJ, range: `0 ${fmt(PI.pipFlexionMax.v)}` });
    setJ(d === 3 ? 'md3_flexion' : `md${d}_flexion_r`, { ...fingerJ, range: `-0.17 ${fmt(PI.dipFlexionMax.v)}` });
  }
  for (const j of ['cmc_flexion', 'cmc_abduction', 'mp_flexion_r', 'ip_flexion_r']) setJ(j, fingerJ);

  // ---------------------------------------------------------------- segment masses (de Leva 1996)
  const M = PI.bodyMass.v;
  const handBodies: string[] = [];
  const lunate = byName('body', 'lunate_r')!;
  const collect = (e: XElement) => { if (e.tagName === 'body') handBodies.push(e.getAttribute('name')!); for (const c of Array.from(e.childNodes)) if ((c as XElement).tagName) collect(c as XElement); };
  collect(lunate);
  if (compiled) {
    const massOf = (names: string[]) => names.reduce((a, n) => a + (compiled.get(n)?.mass ?? 0), 0);
    const setInertial = (name: string, f: number) => {
      const c = compiled.get(name); if (!c) return;
      const b = byName('body', name)!;
      for (const ch of Array.from(b.childNodes)) if ((ch as XElement).tagName === 'inertial') b.removeChild(ch);
      const inn = doc.createElement('inertial');
      inn.setAttribute('pos', c.ipos.map(fmt).join(' '));
      inn.setAttribute('quat', c.iquat.map(fmt).join(' '));
      inn.setAttribute('mass', fmt(c.mass * f));
      inn.setAttribute('diaginertia', c.inertia.map((x) => fmt(Math.max(x * f, 1e-9))).join(' '));
      b.insertBefore(inn, b.firstChild);
    };
    const fU = (PI.upperArmMassFraction.v * M) / massOf(['humerus_r']);
    const fF = (PI.forearmMassFraction.v * M) / massOf(['ulna_r', 'radius_r']);
    const fH = (PI.handMassFraction.v * M) / massOf(handBodies);
    setInertial('humerus_r', fU);
    setInertial('ulna_r', fF); setInertial('radius_r', fF);
    for (const n of handBodies) setInertial(n, fH);
  }

  // ---------------------------------------------------------------- pose-mode servos
  const act = Array.from(root.childNodes).find((n) => (n as XElement).tagName === 'actuator') as XElement;
  const stiff = { shoulder: PI.servoStiffnessShoulder.v, elbow: PI.servoStiffnessElbow.v, wrist: PI.servoStiffnessWrist.v, finger: PI.servoStiffnessFinger.v, thumb: PI.servoStiffnessFinger.v };
  for (const pj of POSE_JOINTS) {
    const j = byName('joint', pj.joint)!;
    const kp = stiff[pj.group];
    const e = doc.createElement('position');
    e.setAttribute('name', `servo_${pj.joint}`);
    e.setAttribute('joint', pj.joint);
    e.setAttribute('kp', fmt(kp));
    e.setAttribute('kv', fmt(kp * 0.06));
    e.setAttribute('ctrlrange', j.getAttribute('range') ?? '-3 3');
    e.setAttribute('ctrllimited', 'true');
    act.appendChild(e);
  }

  // ---------------------------------------------------------------- strip vendor header parts we replace
  for (const tag of ['compiler', 'statistic', 'visual', 'option', 'size']) for (const e of all(tag)) e.parentNode?.removeChild(e);

  // ---------------------------------------------------------------- piano keys within reach + bench
  const piano = pianoMjcf(SIM.piano.armSimulatedLowMidi.v, SIM.piano.armSimulatedHighMidi.v);
  const ser = new XMLSerializer();
  const top = (tag: string) => Array.from(root.childNodes).find((n) => (n as XElement).tagName === tag) as XElement | undefined;
  const inner = (tag: string) => {
    const e = top(tag);
    return e ? Array.from(e.childNodes).map((n) => ser.serializeToString(n)).join('') : '';
  };
  const benchTop = PI.benchHeight.v;
  const bench = `
    <body name="bench" pos="0 ${fmt(pos[1] - 0.05)} 0">
      <geom name="bench_top" type="box" size="0.3 0.17 0.04" pos="0 0 ${fmt(benchTop - 0.04)}" contype="0" conaffinity="0" group="1" rgba="0.05 0.05 0.05 1"/>
    </body>`;
  const meshes = Array.from(new Set(all('mesh').map((m) => m.getAttribute('file')).filter((f): f is string => !!f && f.endsWith('.stl'))));
  const xml = `<mujoco model="arm_scene">
  <!-- GENERATED by tools/build-model.ts from config/sim.config.ts + vendor/myoarm (Apache-2.0) — do not edit -->
  <compiler angle="radian" meshdir="." autolimits="true"/>
  <option timestep="${SIM.physics.timestep.v}" integrator="${SIM.physics.integrator.v}" gravity="0 0 ${-SIM.physics.gravity.v}"/>
  <size memory="256M"/>
  <default>${inner('default')}${piano.defaults}
  </default>
  <asset>${inner('asset')}
    ${piano.asset}
  </asset>
  <worldbody>${inner('worldbody')}${bench}${piano.worldbody}
  </worldbody>
  <contact>${inner('contact')}
  </contact>
  <tendon>${inner('tendon')}
    ${piano.tendon}
  </tendon>
  <equality>${inner('equality')}
  </equality>
  <actuator>${inner('actuator')}
  </actuator>
</mujoco>
`;
  return { xml, meshes };
}
