/**
 * Phase 4 technique panel: the four presets, a live chart (fingertip–key force per finger and key
 * dip), technique readouts after each run and CSV export of the full 2 ms recording. Stage A adds
 * the support display: what holds and moves each featured joint right now (muscles, motors,
 * passive tissue, key contact, gravity …), with the motors' share shown as artificial assistance.
 */
import { Panel, el } from './panel';
import type { SimClient } from '../sim-client';

interface PresetMeta { id: string; label: string; text: string }
interface TechFrame { running: string | null; last: { name: string; readouts: [string, string][]; n: number } | null; pad: number[] }
interface SupportFrame { joints: string[]; categories: string[]; values: number[][]; motorOn: number[]; motorPower: number[]; evalTime: number }

/** support categories as a pianist would name them, and their colours */
const SUPPORT_VIEW: { key: string; label: string; color: string }[] = [
  { key: 'muscle', label: 'muscles', color: '#e05a5a' },
  { key: 'motor', label: 'motors (artificial assistance)', color: '#ffd23f' },
  { key: 'passive', label: 'joint springs & damping', color: '#8fa3b8' },
  { key: 'tissue', label: 'tissue (end range, tendon bands, DIP–PIP link)', color: '#c58cf0' },
  { key: 'limit', label: 'end stops', color: '#6b7a8c' },
  { key: 'girdleCoupling', label: 'shoulder-girdle coupling (assumed)', color: '#4c5a6a' },
  { key: 'thumbCoupling', label: 'thumb opposition coupling (assumed)', color: '#7a6a4c' },
  { key: 'contactKeys', label: 'keys pushing back', color: '#62c27a' },
  { key: 'contactOther', label: 'other contact', color: '#3f8a52' },
  { key: 'friction', label: 'friction', color: '#9c7b5a' },
  { key: 'external', label: 'external', color: '#ffffff' },
  { key: 'gravity', label: 'gravity', color: '#5aa7e0' },
  { key: 'velocity', label: 'motion (velocity effects)', color: '#a0a0a0' },
  { key: 'residual', label: 'residual (solver convergence)', color: '#ff00ff' },
];
const SUPPORT_JOINT_LABEL: Record<string, string> = {
  shoulder_elv_r: 'shoulder elev.', elv_angle_r: 'shoulder plane', shoulder_rot_r: 'shoulder rot.', elbow_flexion_r: 'elbow',
  pro_sup_r: 'forearm rot.', flexion_r: 'wrist flex.', deviation_r: 'wrist dev.', mcp2_flexion_r: 'index MCP', pm2_flexion_r: 'index PIP',
  mcp3_flexion_r: 'middle MCP', pm3_flexion_r: 'middle PIP', cmc_flexion: 'thumb CMC',
};

const FINGER_COLORS = ['#e4a84a', '#5aa7e0', '#e05a5a', '#62c27a', '#b483e0'];
const FINGER_NAMES = ['thumb', 'index', 'middle', 'ring', 'little'];

export function buildTechniquePanel(client: SimClient, presets: PresetMeta[], parent?: HTMLElement) {
  const panel = new Panel('Technique (Phase 4)', 'bottom', parent);
  panel.root.classList.add('technique');
  const sec = panel.section('Presets');
  const info = sec.note('Each preset is a fixed excitation timeline that demonstrates one touch; what happens at the key is the simulation’s answer.');
  const btns = sec.buttons(presets.map((p) => ({ label: p.label, id: p.id, onClick: () => run(p) })), true);
  const chartSec = panel.section('Live chart');
  const canvas = el('canvas', 'chart') as HTMLCanvasElement;
  canvas.width = 640; canvas.height = 170;
  chartSec.add(canvas);
  const legend = el('div', 'legend');
  legend.innerHTML = FINGER_NAMES.map((n, i) => `<span style="color:${FINGER_COLORS[i]}">■ ${n} force</span>`).join(' ') + ' <span style="color:#ccc">— key dip (dashed)</span>';
  chartSec.add(legend);
  const supSec = panel.section('Support — what holds each joint (live)');
  supSec.note('Torques acting on each joint (N·m, signed; bars right = the joint’s positive direction; each row has its own scale, shown at its end). Yellow is the joint motors: artificial assistance, not muscle. The trunk is fixed and the shoulder girdle follows humeral elevation (assumptions).');
  const supCanvas = el('canvas', 'chart') as HTMLCanvasElement;
  supCanvas.width = 640; supCanvas.height = 300;
  supSec.add(supCanvas);
  const supLegend = el('div', 'legend');
  supLegend.innerHTML = SUPPORT_VIEW.map((c) => `<span style="color:${c.color}">■ ${c.label}</span>`).join(' ');
  supSec.add(supLegend);
  const roSec = panel.section('Readouts');
  const kv = roSec.kv();
  const exp = roSec.buttons([{ label: '⬇ export CSV (2 ms samples)', onClick: () => exportCsv() }, { label: '⬇ support CSV', onClick: () => exportCsv('support') }]);
  exp.buttons[0].disabled = true; exp.buttons[1].disabled = true;

  // live samples: [t, f1..f5, dip of the deepest key]
  let live: number[][] = [];
  let t0 = 0, runningName: string | null = null, lastSeenKey = '';
  const ctx = canvas.getContext('2d')!;

  function run(p: PresetMeta) {
    info.textContent = p.text;
    live = []; t0 = client.latest?.t ?? 0; runningName = p.id;
    exp.buttons[0].disabled = true; exp.buttons[1].disabled = true;
    kv.set([['running', p.label]]);
    client.cmd('preset', p.id);
  }

  function draw(rows: number[][], dipScale = 10) {
    const W = canvas.width, H = canvas.height, pad = 28;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fillRect(0, 0, W, H);
    if (!rows.length) return;
    const tMax = Math.max(1.5, rows[rows.length - 1][0]);
    let fMax = 5;
    for (const r of rows) for (let i = 1; i <= 5; i++) fMax = Math.max(fMax, r[i]);
    fMax = Math.ceil(fMax / 5) * 5;
    const X = (t: number) => pad + ((W - pad - 6) * t) / tMax;
    const Y = (f: number) => H - 16 - ((H - 26) * f) / fMax;
    ctx.strokeStyle = 'rgba(255,255,255,0.15)'; ctx.fillStyle = '#9aa'; ctx.font = '10px system-ui'; ctx.lineWidth = 1;
    for (let f = 0; f <= fMax; f += fMax / 5) { ctx.beginPath(); ctx.moveTo(pad, Y(f)); ctx.lineTo(W - 6, Y(f)); ctx.stroke(); ctx.fillText(`${f.toFixed(0)} N`, 2, Y(f) + 3); }
    for (let t = 0; t <= tMax; t += 0.5) ctx.fillText(`${t.toFixed(1)} s`, X(t) - 8, H - 3);
    for (let i = 1; i <= 5; i++) {
      ctx.strokeStyle = FINGER_COLORS[i - 1]; ctx.lineWidth = 1.6; ctx.beginPath();
      rows.forEach((r, k) => (k ? ctx.lineTo(X(r[0]), Y(r[i])) : ctx.moveTo(X(r[0]), Y(r[i]))));
      ctx.stroke();
    }
    // key dip (mm, right axis, 0–10 mm)
    ctx.setLineDash([4, 3]); ctx.strokeStyle = '#ddd'; ctx.lineWidth = 1.2; ctx.beginPath();
    rows.forEach((r, k) => { const y = H - 16 - ((H - 26) * Math.min(1, r[6] / dipScale)); if (k) ctx.lineTo(X(r[0]), y); else ctx.moveTo(X(r[0]), y); });
    ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = '#ccc'; ctx.fillText(`${dipScale} mm`, W - 40, 12);
  }

  async function finishRun() {
    const data = await client.cmd<{ columns: string[]; rows: number[][]; readouts: [string, string][] } | null>('presetData');
    if (!data) return;
    const c = (n: string) => data.columns.indexOf(n);
    const fc = ['force_thumb_N', 'force_f2_N', 'force_f3_N', 'force_f4_N', 'force_f5_N'].map(c);
    const dc = data.columns.map((n, i) => (n.startsWith('dip_') ? i : -1)).filter((i) => i >= 0);
    draw(data.rows.map((r) => [r[0], ...fc.map((i) => r[i]), Math.max(...dc.map((i) => r[i]))]));
    kv.set(data.readouts);
    exp.buttons[0].disabled = false; exp.buttons[1].disabled = false;
  }

  async function exportCsv(kind: 'main' | 'support' = 'main') {
    const csv = await client.cmd<string>(kind === 'support' ? 'presetSupportCSV' : 'presetCSV');
    if (!csv) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = `piano-arm-${runningName ?? 'preset'}${kind === 'support' ? '-support' : ''}-${new Date().toISOString().replace(/[:.]/g, '-')}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  const sctx = supCanvas.getContext('2d')!;
  function drawSupport(sf: SupportFrame) {
    // each joint row has its own scale (shoulder torques are ~1000× the finger torques)
    const W = supCanvas.width, H = supCanvas.height, left = 100, right = 58, rowH = (H - 8) / sf.joints.length;
    sctx.clearRect(0, 0, W, H);
    sctx.fillStyle = 'rgba(0,0,0,0.25)'; sctx.fillRect(0, 0, W, H);
    const cat = (k: string) => sf.categories.indexOf(k);
    const x0 = left + (W - left - right) / 2, half = (W - left - right) / 2;
    sctx.strokeStyle = 'rgba(255,255,255,0.25)'; sctx.beginPath(); sctx.moveTo(x0, 2); sctx.lineTo(x0, H - 4); sctx.stroke();
    sctx.font = '10px system-ui';
    sf.joints.forEach((j, r) => {
      const v = sf.values[r]; if (!v?.length) return;
      let vmax = 0.002;
      for (const c of SUPPORT_VIEW) vmax = Math.max(vmax, Math.abs(v[cat(c.key)] ?? 0));
      vmax = Math.pow(2, Math.ceil(Math.log2(vmax)));
      const sx = half / vmax, y = 4 + r * rowH, bh = Math.max(1.5, (rowH - 3) / SUPPORT_VIEW.length);
      sctx.fillStyle = sf.motorOn[r] ? '#ffd23f' : '#ccc';
      sctx.fillText(`${SUPPORT_JOINT_LABEL[j] ?? j}${sf.motorOn[r] ? ' ⚙' : ''}`, 4, y + rowH / 2 + 3);
      sctx.fillStyle = '#9aa';
      sctx.fillText(`±${vmax < 0.1 ? vmax.toFixed(3) : vmax.toFixed(2)}`, W - right + 4, y + rowH / 2 + 3);
      SUPPORT_VIEW.forEach((c, i) => {
        const t = v[cat(c.key)] ?? 0; if (Math.abs(t) < vmax * 0.004) return;
        sctx.fillStyle = c.color;
        const w = t * sx; sctx.fillRect(w >= 0 ? x0 : x0 + w, y + i * bh, Math.abs(w), Math.max(1, bh - 0.5));
      });
      sctx.strokeStyle = 'rgba(255,255,255,0.06)'; sctx.beginPath(); sctx.moveTo(left, y + rowH - 1); sctx.lineTo(W - right, y + rowH - 1); sctx.stroke();
    });
  }

  setInterval(() => {
    const f = client.latest;
    const sfx = f?.extra as { support?: SupportFrame | null } | undefined;
    if (sfx && 'support' in sfx && !panel.root.classList.contains('collapsed')) {
      if (sfx.support) drawSupport(sfx.support);
      else {
        // stale (state changed outside a step): never show the previous values as current
        sctx.clearRect(0, 0, supCanvas.width, supCanvas.height);
        sctx.fillStyle = '#9aa'; sctx.font = '11px system-ui';
        sctx.fillText('waiting for the next physics step…', 12, 20);
      }
    }
    const tech = (f?.extra as { tech?: TechFrame } | undefined)?.tech;
    if (!f || !tech) return;
    if (tech.running) {
      const dips = (f.extra?.dips ?? {}) as Record<string, number>;
      const dip = Math.max(0, ...Object.values(dips)) * 1000;
      live.push([f.t - t0, ...tech.pad, dip]);
      draw(live);
      btns.select(tech.running);
    } else if (tech.last && `${tech.last.name}:${tech.last.n}` !== lastSeenKey) {
      // a run finished (started here or through the test API): draw the full 2 ms recording
      lastSeenKey = `${tech.last.name}:${tech.last.n}`;
      runningName = tech.last.name;
      btns.select(tech.last.name);
      void finishRun();
    }
  }, 50);
  return panel;
}
