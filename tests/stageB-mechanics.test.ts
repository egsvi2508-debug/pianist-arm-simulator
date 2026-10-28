import { auditGeometry, loopWork, type GeometryEvaluator } from '../src/physics/mechanics-audit';
import { Suite } from './harness';
import { measureMechanics } from '../tools/audit-mechanics';

export async function run(): Promise<boolean> {
  const s = new Suite('Stage B — mechanics audit mathematics (not human validation)');
  const consistent: GeometryEvaluator = ([x, y]) => ({ length: 0.3 + 0.01 * Math.sin(x) * y, row: [0.01 * Math.cos(x) * y, 0.01 * Math.sin(x)] });
  const a = auditGeometry(consistent, [0.5, 0.8]);
  s.range('consistent geometry: numerical derivative matches row', Math.max(...a.axes.map(x => Math.abs(x.mismatch))), 0, 1e-10, 'm/rad');
  s.range('consistent geometry: mixed partials commute', Math.abs(a.curl[0].value), 0, 1e-10);
  s.range('consistent geometry: loop has zero work', Math.abs(loopWork(consistent, [0.5, 0.8], 0, 1)), 0, 1e-9, 'J/N');
  // Current hood-like defect: IP arm scaled by MCP angle without the corresponding
  // MCP term in dL/dq. This fixture deliberately has a known nonzero curl.
  const broken: GeometryEvaluator = ([x, y]) => ({ length: 0.3 + 0.01 * Math.sin(x) * y, row: [0, 0.01 * Math.sin(x)] });
  const b = auditGeometry(broken, [0.5, 0.8]);
  s.range('missing cross term is detected', Math.abs(b.axes[0].mismatch), 0.007, 0.0071);
  s.range('nonintegrable row: correct curl magnitude', b.curl[0].value, 0.0087, 0.0089);
  const w = loopWork(broken, [0.5, 0.8], 0, 1);
  const exact = -0.001 * (Math.sin(0.6) - Math.sin(0.5));
  s.range('loop work has correct sign and magnitude', Math.abs(w - exact), 0, 1e-12, 'J/N');
  // Added intrinsic DIP torque without any matching tendon excursion.
  const band: GeometryEvaluator = ([x, y]) => ({ length: 0.3 + 0.01 * x, row: [0.01, 0.0011] });
  s.range('unmodelled lateral-band excursion is detected', auditGeometry(band, [0.5, 0.4]).axes[1].mismatch, 0.001099, 0.001101);
  const q = [0.5, 0.8]; auditGeometry(consistent, q); loopWork(consistent, q, 0, 1);
  s.check('caller coordinates unchanged', q.join(','), '0.5,0.8', q.join(',') === '0.5,0.8');
  for (const h of [0, -1, NaN]) {
    let caught = false; try { auditGeometry(consistent, q, h); } catch { caught = true; }
    s.check(`reject invalid derivative step ${h}`, caught, 'true', caught);
  }
  const model = await measureMechanics();
  const flexor = model.muscle_geometry.filter(x => x.muscle === 'FDP2');
  s.check('live reference flexor sampled at three postures', flexor.length, '3', flexor.length === 3);
  s.range('unmodified flexor geometry agrees on real model', Math.max(...flexor.flatMap(x => x.axes.map(a => Math.abs(a.mismatch)))), 0, 1e-7, 'm/rad');
  s.check('real model audit covers extensor and intrinsic paths', model.muscle_geometry.some(x => x.muscle === 'EDC2') && model.muscle_geometry.some(x => x.muscle === 'LU_RB2'), 'true', model.muscle_geometry.some(x => x.muscle === 'EDC2') && model.muscle_geometry.some(x => x.muscle === 'LU_RB2'));
  s.check('all real model audit samples finite', model.muscle_geometry.length, 'finite derivatives and curls', model.muscle_geometry.every(x => x.axes.every(a => Object.values(a).every(Number.isFinite)) && x.curl.every(c => Number.isFinite(c.value))));
  s.range('finite differences converge at sampled postures', Math.max(...model.muscle_geometry.flatMap(x => x.axes.map(a => Math.abs(a.convergence)))), 0, 1e-7, 'm/rad');
  const extensors = model.muscle_geometry.filter(x => /^(EDC[2-5]|EIP|EDM)$/.test(x.muscle));
  s.check('all six extensor paths checked at three postures', extensors.length, '18', extensors.length === 18);
  s.range('extensor force rows match length derivatives', Math.max(...extensors.flatMap(x => x.axes.map(a => Math.abs(a.mismatch)))), 0, 1e-8, 'm/rad');
  s.range('extensor mixed partials commute', Math.max(...extensors.flatMap(x => x.curl.map(c => Math.abs(c.value)))), 0, 1e-8, 'm/rad²');
  s.range('extensor closed-loop work vanishes', Math.abs(extensors.find(x => x.loop_work_J_per_N !== undefined)!.loop_work_J_per_N!), 0, 1e-10, 'J/N');
  return s.print();
}
