/** Phase 2 pose mode: a slider per independent joint (driving joint position servos), presets, readouts. */
import { Panel } from './panel';
import type { SimClient } from '../sim-client';

interface J { name: string; lo: number; hi: number; group: string; label: string }
const deg = (r: number) => `${((r * 180) / Math.PI).toFixed(0)}°`;

export function buildPosePanel(client: SimClient, joints: J[], rest: Record<string, number>) {
  const panel = new Panel('Pose mode (joint servos)', 'left');
  panel.root.style.top = 'auto'; panel.root.style.bottom = '12px'; panel.root.style.maxHeight = '52vh';
  const ctl = panel.section('Servos & presets');
  let on = true;
  const target: Record<string, number> = { ...rest };
  const sliders = new Map<string, ReturnType<ReturnType<Panel['section']>['slider']>>();
  const send = () => client.cmd('setTargets', target);
  const apply = (q: Record<string, number>, teleport = false) => {
    Object.assign(target, q);
    for (const [k, v] of Object.entries(q)) sliders.get(k)?.set(v);
    if (teleport) client.cmd('teleport', { ...target }); else send();
  };
  const servoBtn = ctl.buttons([{ label: 'servos ON', onClick: () => { on = !on; client.cmd('servos', on); servoBtn.buttons[0].textContent = on ? 'servos ON' : 'servos OFF (limp arm)'; servoBtn.buttons[0].classList.toggle('on', !on); } }]);
  const lim = (n: string, hi: boolean) => { const j = joints.find((x) => x.name === n)!; return hi ? j.hi : j.lo; };
  const fingers = (f: (d: number) => Record<string, number>) => Object.assign({}, ...[2, 3, 4, 5].map(f));
  const pipName = (d: number) => (d === 4 ? 'pm4_flexion' : `pm${d}_flexion_r`), dipName = (d: number) => (d === 3 ? 'md3_flexion' : `md${d}_flexion_r`);
  ctl.buttons([
    { label: 'C–G position', onClick: () => apply(rest) },
    { label: 'full pronation', onClick: () => apply({ ...rest, pro_sup_r: lim('pro_sup_r', true) }) },
    { label: 'full supination', onClick: () => apply({ ...rest, pro_sup_r: lim('pro_sup_r', false) }) },
    { label: 'fist', onClick: () => apply({ ...rest, ...fingers((d) => ({ [`mcp${d}_flexion_r`]: 1.5, [pipName(d)]: 1.75, [dipName(d)]: 1.1, [`mcp${d}_abduction_r`]: 0 })), cmc_flexion: 0.5, mp_flexion_r: 0.5, ip_flexion_r: 0.6 }) },
    { label: 'spread hand', onClick: () => apply({ ...rest, ...fingers((d) => ({ [`mcp${d}_flexion_r`]: 0, [pipName(d)]: 0.05, [dipName(d)]: 0.05, [`mcp${d}_abduction_r`]: d === 2 ? 0.35 : d === 3 ? 0.05 : d === 4 ? -0.25 : -0.4 })), cmc_abduction: lim('cmc_abduction', false), cmc_flexion: -0.5, mp_flexion_r: 0, ip_flexion_r: 0 }) },
    { label: 'neutral (anatomical)', onClick: () => apply(Object.fromEntries(joints.map((j) => [j.name, Math.min(j.hi, Math.max(j.lo, 0))]))) },
  ]);
  ctl.note('Sliders set servo targets; joint limits are enforced by the physics (soft limits). "Servos OFF" lets the arm fall under gravity (passive muscle and joint properties only).');
  const gir = panel.section('Shoulder girdle');
  const girdle = { shrug: 0, protraction: 0 };
  gir.slider('shrug (clavicle elevation)', -0.05, 0.25, 0.005, 0, (v) => { girdle.shrug = v; client.cmd('girdle', girdle.shrug, girdle.protraction); }, deg);
  gir.slider('protraction (shoulder forward)', -0.2, 0.3, 0.005, 0, (v) => { girdle.protraction = v; client.cmd('girdle', girdle.shrug, girdle.protraction); }, deg);
  gir.note('Added on top of the scapulohumeral rhythm (the clavicle/scapula already follow humeral elevation). A raised shoulder is a classic tension habit.');
  const groups: [string, string][] = [['shoulder', 'Shoulder'], ['elbow', 'Elbow & forearm'], ['wrist', 'Wrist'], ['thumb', 'Thumb'], ['finger', 'Fingers']];
  for (const [g, title] of groups) {
    const sec = panel.section(title, g === 'finger' || g === 'thumb');
    for (const j of joints.filter((x) => x.group === g)) {
      const sl = sec.slider(j.label.replace(/^shoulder: /, ''), j.lo - 0.15, j.hi + 0.15, 0.005, rest[j.name] ?? 0, (v) => { target[j.name] = v; send(); }, deg);
      sliders.set(j.name, sl);
    }
  }
  // live joint angle readout
  const ro = panel.section('Measured joint angles', true);
  const kv = ro.kv();
  setInterval(() => {
    const a = (client.latest?.extra?.angles ?? {}) as Record<string, number>;
    kv.set(joints.slice(0, 7).map((j) => [j.label.replace(/^shoulder: /, ''), deg(a[j.name] ?? 0)]));
  }, 300);
  (window as unknown as { __pose: unknown }).__pose = { apply, target, joints, rest };
  return panel;
}
