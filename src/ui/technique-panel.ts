/**
 * Phase 4 technique panel: the four presets, a live chart (fingertip–key force per finger and key
 * dip), technique readouts after each run and CSV export of the full 2 ms recording.
 */
import { Panel, el } from './panel';
import type { SimClient } from '../sim-client';

interface PresetMeta { id: string; label: string; text: string }
interface TechFrame { running: string | null; last: { name: string; readouts: [string, string][]; n: number } | null; pad: number[] }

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
  const roSec = panel.section('Readouts');
  const kv = roSec.kv();
  const exp = roSec.buttons([{ label: '⬇ export CSV (2 ms samples)', onClick: () => exportCsv() }]);
  exp.buttons[0].disabled = true;

  // live samples: [t, f1..f5, dip of the deepest key]
  let live: number[][] = [];
  let t0 = 0, runningName: string | null = null, lastSeenKey = '';
  const ctx = canvas.getContext('2d')!;

  function run(p: PresetMeta) {
    info.textContent = p.text;
    live = []; t0 = client.latest?.t ?? 0; runningName = p.id;
    exp.buttons[0].disabled = true;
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
    exp.buttons[0].disabled = false;
  }

  async function exportCsv() {
    const csv = await client.cmd<string>('presetCSV');
    if (!csv) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = `piano-arm-${runningName ?? 'preset'}-${new Date().toISOString().replace(/[:.]/g, '-')}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  setInterval(() => {
    const f = client.latest;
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
