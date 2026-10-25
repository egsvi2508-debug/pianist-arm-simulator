/**
 * Phase 3 muscle panel: one excitation slider per muscle (grouped by region), live activation and
 * force readouts, the hold-posture tool, and a few functional "try this" presets.
 */
import { Panel, el } from './panel';
import type { SimClient } from '../sim-client';
import type { MuscleMeta } from '../physics/arm-commands';
import type { MuscleView } from '../render/muscle-view';

const LABELS: Record<string, string> = {
  DELT1: 'deltoid (anterior)', DELT2: 'deltoid (middle)', DELT3: 'deltoid (posterior)', SUPSP: 'supraspinatus', INFSP: 'infraspinatus',
  SUBSC: 'subscapularis', TMIN: 'teres minor', TMAJ: 'teres major', PECM1: 'pectoralis major (clav.)', PECM2: 'pectoralis major (stern.)',
  PECM3: 'pectoralis major (ribs)', LAT1: 'latissimus dorsi (thor.)', LAT2: 'latissimus dorsi (lumb.)', LAT3: 'latissimus dorsi (iliac)',
  CORB: 'coracobrachialis', TRIlong: 'triceps (long)', TRIlat: 'triceps (lateral)', TRImed: 'triceps (medial)', ANC: 'anconeus',
  SUP: 'supinator', BIClong: 'biceps (long)', BICshort: 'biceps (short)', BRA: 'brachialis', BRD: 'brachioradialis',
  ECRL: 'ext. carpi radialis longus', ECRB: 'ext. carpi radialis brevis', ECU: 'ext. carpi ulnaris', FCR: 'flex. carpi radialis',
  FCU: 'flex. carpi ulnaris', PL: 'palmaris longus', PT: 'pronator teres', PQ: 'pronator quadratus',
  EIP: 'ext. indicis', EDM: 'ext. digiti minimi', EPL: 'ext. pollicis longus', EPB: 'ext. pollicis brevis', FPL: 'flex. pollicis longus',
  APL: 'abd. pollicis longus', OP: 'opponens pollicis',
};
export function muscleLabel(n: string): string {
  if (LABELS[n]) return LABELS[n];
  let m = /^(FDS|FDP|EDC)(\d)$/.exec(n);
  if (m) return `${{ FDS: 'flex. dig. superficialis', FDP: 'flex. dig. profundus', EDC: 'ext. digitorum' }[m[1]]} ${m[2]}`;
  m = /^(RI|LU_RB|UI_UB)(\d)$/.exec(n);
  if (m) return `${{ RI: 'radial interosseous', LU_RB: 'lumbrical', UI_UB: 'ulnar interosseous' }[m[1]]} ${m[2]}`;
  return n;
}

export function buildMusclePanel(client: SimClient, muscles: MuscleMeta[], view: MuscleView | null) {
  const panel = new Panel('Muscles', 'right');
  panel.root.style.top = 'auto'; panel.root.style.bottom = '12px'; panel.root.style.maxHeight = '56vh';
  const ctl = panel.section('Control');
  const modeBtns = ctl.buttons([
    { label: 'muscles + hold posture', id: 'muscles', onClick: () => client.cmd('mode', 'muscles') },
    { label: 'pose servos', id: 'servos', onClick: () => client.cmd('mode', 'servos') },
    { label: 'limp', id: 'limp', onClick: () => client.cmd('limp') },
  ], true);
  modeBtns.select('muscles');
  ctl.note('Hold posture: a static optimiser finds the muscle excitations that hold the posture targets of the pose sliders against gravity (postural tone). Manual excitations below are added on top. It never plays: it only holds the angles it is given.');
  const sliders: { set: (v: number) => void; setLabel: (t: string) => void }[] = [];
  const manual = new Float32Array(muscles.length);
  const readoutEls: HTMLSpanElement[] = [];
  const sendAll = () => client.cmd('excitations', Object.fromEntries(muscles.map((m, i) => [m.name, manual[i]])));
  const pre = panel.section('Try this', true);
  const set = (rec: Record<string, number>) => {
    manual.fill(0);
    muscles.forEach((m, i) => { manual[i] = rec[m.name] ?? 0; sliders[i]?.set(manual[i]); });
    sendAll();
  };
  pre.buttons([
    { label: 'clear', onClick: () => set({}) },
    { label: 'biceps 20 %', onClick: () => set({ BIClong: 0.2, BICshort: 0.2 }) },
    { label: 'lift finger 4 (EDC4)', onClick: () => set({ EDC4: 0.5 }) },
    { label: 'claw (EDC + FDP)', onClick: () => set({ EDC2: 0.5, EDC3: 0.5, EDC4: 0.5, EDC5: 0.5, EDM: 0.5, FDP2: 0.15, FDP3: 0.15, FDP4: 0.15, FDP5: 0.15 }) },
    { label: 'intrinsic plus (lumbricals)', onClick: () => set({ LU_RB2: 0.6, LU_RB3: 0.6, LU_RB4: 0.6, LU_RB5: 0.6, RI2: 0.3, RI3: 0.3, RI4: 0.3, RI5: 0.3 }) },
    { label: 'wrist co-contraction', onClick: () => set({ ECRL: 0.3, ECRB: 0.3, ECU: 0.3, FCR: 0.3, FCU: 0.3 }) },
    { label: 'raise shoulder tension', onClick: () => set({ DELT1: 0.15, DELT2: 0.2, SUPSP: 0.2, TRIlong: 0.1 }) },
  ]);
  pre.note('Each preset only sets excitations; what the arm does is the simulation’s answer. While a muscle is excited by hand, the hold tool lets go of the joints it moves (shoulder muscles excepted: there the tool co-contracts, like postural tone).');
  const regions = ['shoulder', 'elbow', 'forearm rotation', 'wrist', 'extrinsic finger', 'thumb', 'intrinsic hand'];
  for (const reg of regions) {
    const sec = panel.section(reg[0].toUpperCase() + reg.slice(1), reg !== 'extrinsic finger');
    muscles.forEach((mu, i) => {
      if (mu.region !== reg) return;
      const sl = sec.slider(muscleLabel(mu.name), 0, 1, 0.01, 0, (v) => { manual[i] = v; client.cmd('excite', mu.name, v); }, (v) => `${Math.round(v * 100)}%`);
      sl.row.title = `${mu.name} · F0 ${mu.F0.toFixed(0)} N · ${mu.kind === 'compliant' ? 'Hill model with elastic tendon' : 'MuJoCo Hill muscle (rigid tendon)'}`;
      const ro = el('span', 'mro', '');
      sl.row.append(ro);
      readoutEls[i] = ro;
      sl.row.addEventListener('mouseenter', () => { if (view) view.highlight = i; });
      sl.row.addEventListener('mouseleave', () => { if (view && view.highlight === i) view.highlight = -1; });
      sliders[i] = sl;
    });
  }
  const sum = panel.section('Totals', true);
  const kv = sum.kv();
  setInterval(() => {
    const f = client.latest?.extra as { act?: Float32Array; force?: Float32Array; mode?: string; holdResidual?: number } | undefined;
    if (!f?.act || !f.force) return;
    for (let i = 0; i < muscles.length; i++) {
      const e = readoutEls[i];
      if (!e) continue;
      const t = `${Math.round(f.act[i] * 100)}% · ${f.force[i].toFixed(f.force[i] < 10 ? 1 : 0)} N`;
      if (e.textContent !== t) e.textContent = t;
      e.classList.toggle('hot', f.act[i] > 0.15);
    }
    if (f.mode) modeBtns.select(f.mode);
    let tot = 0, act = 0;
    for (let i = 0; i < muscles.length; i++) { tot += f.force[i]; act += f.act[i]; }
    kv.set([['sum of muscle forces', `${tot.toFixed(0)} N`], ['mean activation', `${((act / muscles.length) * 100).toFixed(1)} %`], ['hold residual', `${(f.holdResidual ?? 0).toFixed(3)} N·m`]]);
  }, 200);
  return panel;
}
