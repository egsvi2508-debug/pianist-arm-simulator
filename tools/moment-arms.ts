/**
 * npm run moment-arms — moment arms of the model's muscles by the tendon-excursion method, against
 * An et al. 1983 (fingers) and Murray et al. 1995 (elbow). Writes docs/moment-arms.csv and
 * docs/moment-arms.svg (one panel per joint, model curves vs. the reference band at mid-range).
 */
import fs from 'node:fs';
import { loadArm } from '../tests/phase2-skeleton.test';
import { fingerRefs, ELBOW_REFS, WRIST_REFS, type MomentArmRef } from '../src/shared/moment-arm-refs';
import { sweep } from '../src/physics/moment-arms';

export const BASE: Record<string, number> = { elbow_flexion_r: 1.57, pro_sup_r: 0.6, mcp2_flexion_r: 0.5, mcp3_flexion_r: 0.5, mcp4_flexion_r: 0.5, mcp5_flexion_r: 0.5 };
export const FINGER_DEG = [0, 15, 30, 45, 60, 75, 90];
export const ELBOW_DEG = [10, 30, 50, 70, 90, 110, 130];
export const WRIST_DEG = [-40, -20, 0, 20, 40];

export interface MaRow { ref: MomentArmRef; degs: number[]; mm: number[]; mid: number; ok: boolean; group: 'finger' | 'elbow' | 'wrist' }

export async function measureAll(): Promise<MaRow[]> {
  const { core, arm } = await loadArm();
  const rows: MaRow[] = [];
  for (const ref of [...fingerRefs(), ...WRIST_REFS, ...ELBOW_REFS]) {
    if (core.id('actuator', ref.muscle) < 0) continue;
    const group: MaRow['group'] = ref.joint.startsWith('elbow') ? 'elbow' : /^(flexion_r|deviation_r)$/.test(ref.joint) ? 'wrist' : 'finger';
    const degs = group === 'elbow' ? ELBOW_DEG : group === 'wrist' ? WRIST_DEG : FINGER_DEG;
    const base = { ...BASE };
    if (group === 'elbow') delete base.elbow_flexion_r;
    if (group === 'wrist') base.pro_sup_r = 0; // mid-prone, as measured
    if (ref.joint.startsWith('mcp')) delete base[ref.joint];
    const mm = sweep(core, arm, base, ref.muscle, ref.joint, degs);
    // fingers: mid-range (30–60°); elbow: peak (as reported by Murray et al.); wrist: neutral (0°)
    const mid = group === 'elbow' ? mm.reduce((a, v) => (Math.abs(v) > Math.abs(a) ? v : a), 0) : group === 'wrist' ? mm[2] : (mm[2] + mm[3] + mm[4]) / 3;
    rows.push({ ref, degs, mm, mid, ok: mid >= ref.lo && mid <= ref.hi, group });
  }
  core.dispose();
  return rows;
}

function svg(rows: MaRow[]): string {
  const joints = [...new Set(rows.map((r) => r.ref.joint))];
  const cols = 5, pw = 300, ph = 210, pad = 44;
  const W = cols * pw, H = Math.ceil(joints.length / cols) * ph + 40;
  const pal = ['#d1495b', '#00798c', '#edae49', '#30638e', '#7b2cbf', '#2a9d8f', '#e76f51'];
  let out = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" font-family="Helvetica,Arial,sans-serif" font-size="10"><rect width="100%" height="100%" fill="#fff"/>`;
  out += `<text x="10" y="18" font-size="13" font-weight="bold">Model moment arms (lines; tendon-excursion method) vs literature (shaded bands): fingers An et al. 1983 (index, scaled; partly used for calibration), wrist PMC5793998 (independent; TE+MRI ± 2 SD, neutral), elbow Murray et al. 1995 (peak). + = flexion / radial dev.</text>`;
  joints.forEach((j, ji) => {
    const x0 = (ji % cols) * pw + pad, y0 = Math.floor(ji / cols) * ph + 40;
    const w = pw - pad - 10, h = ph - 50;
    const rs = rows.filter((r) => r.ref.joint === j);
    const vals = rs.flatMap((r) => [...r.mm, r.ref.lo, r.ref.hi]);
    const lo = Math.min(0, ...vals) - 1, hi = Math.max(0, ...vals) + 1;
    const degs = rs[0].degs;
    const X = (d: number) => x0 + ((d - degs[0]) / (degs[degs.length - 1] - degs[0])) * w;
    const Y = (v: number) => y0 + h - ((v - lo) / (hi - lo)) * h;
    out += `<rect x="${x0}" y="${y0}" width="${w}" height="${h}" fill="none" stroke="#999"/>`;
    out += `<line x1="${x0}" x2="${x0 + w}" y1="${Y(0)}" y2="${Y(0)}" stroke="#ccc"/>`;
    out += `<text x="${x0}" y="${y0 - 6}" font-weight="bold">${j}</text>`;
    out += `<text x="${x0 - 30}" y="${Y(hi) + 8}">${hi.toFixed(0)}</text><text x="${x0 - 30}" y="${Y(lo)}">${lo.toFixed(0)}</text>`;
    out += `<text x="${x0}" y="${y0 + h + 12}">${degs[0]}°</text><text x="${x0 + w - 18}" y="${y0 + h + 12}">${degs[degs.length - 1]}°</text>`;
    const midX = j.startsWith('elbow') ? [X(70), X(110)] : /^(flexion_r|deviation_r)$/.test(j) ? [X(-6), X(6)] : [X(30), X(60)];
    rs.forEach((r, k) => {
      const c = pal[k % pal.length];
      out += `<rect x="${midX[0] + k * 2}" y="${Y(r.ref.hi)}" width="${midX[1] - midX[0]}" height="${Math.max(1, Y(r.ref.lo) - Y(r.ref.hi))}" fill="${c}" opacity="0.13"/>`;
      out += `<polyline fill="none" stroke="${c}" stroke-width="1.8" points="${r.degs.map((d, i) => `${X(d).toFixed(1)},${Y(r.mm[i]).toFixed(1)}`).join(' ')}"/>`;
      out += `<text x="${x0 + w + 2 - 60}" y="${y0 + 11 + k * 11}" fill="${c}">${r.ok ? '' : '✗ '}${r.ref.muscle}</text>`;
    });
  });
  return out + '</svg>';
}

if (process.argv[1]?.endsWith('moment-arms.ts')) {
  const rows = await measureAll();
  fs.mkdirSync('docs', { recursive: true });
  const csv = ['group,muscle,joint,' + 'deg_values_mm,mid_mm,ref_lo,ref_hi,within,source'];
  for (const r of rows) csv.push(`${r.group},${r.ref.muscle},${r.ref.joint},"${r.degs.map((d, i) => `${d}:${r.mm[i].toFixed(2)}`).join(' ')}",${r.mid.toFixed(2)},${r.ref.lo.toFixed(1)},${r.ref.hi.toFixed(1)},${r.ok},"${r.ref.src}"`);
  fs.writeFileSync('docs/moment-arms.csv', csv.join('\n') + '\n');
  fs.writeFileSync('docs/moment-arms.svg', svg(rows));
  const bad = rows.filter((r) => !r.ok);
  for (const g of ['finger', 'wrist', 'elbow'] as const) { const rs = rows.filter((r) => r.group === g); console.log(`  ${g}: ${rs.filter((r) => r.ok).length}/${rs.length} within`); }
  console.log(`moment arms: ${rows.length - bad.length}/${rows.length} within the literature ranges; outside: ${bad.map((r) => `${r.ref.muscle}@${r.ref.joint} ${r.mid.toFixed(1)} [${r.ref.lo.toFixed(1)}, ${r.ref.hi.toFixed(1)}]`).join('; ')}`);
  console.log('wrote docs/moment-arms.csv, docs/moment-arms.svg');
}
