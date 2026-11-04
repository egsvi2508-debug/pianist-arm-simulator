import { auditGeometry, loopWork, type GeometryEvaluator } from '../src/physics/mechanics-audit';
import { Suite } from './harness';
import { measureMechanics } from '../tools/audit-mechanics';
import { loadArm } from './phase2-skeleton.test';
import { MuscleSystem } from '../src/physics/muscles';
import { SIM } from '../config/sim.config';
import fs from 'node:fs';
import { assessStageB, type StageBInputs } from '../src/shared/stage-b-readiness';
import { authorArchitectureParameters, AUTHOR_ARCHITECTURE, LIEBER_1990_WRIST, L0_FROM_MEASURED } from '../src/shared/muscle-architecture';

export async function run(): Promise<boolean> {
  const s = new Suite('Stage B — mechanics audit mathematics (not human validation)');
  const ready: StageBInputs = { evidenceCurrent: true, geometryError: 1e-11, springGradientError: 1e-10,
    forearmSamples: [0, 20, 40, 60, 80].map(pronation_deg => ({ pronation_deg, torque_arm_mm_positive_pronation: { PT: 5, BIClong: -8, BICshort: -7 } })),
    unverifiedMuscles: [], completedSensitivityCases: 34, expectedSensitivityCases: 34 };
  s.check('hypothetical complete evidence permits review', assessStageB(ready).status, 'ready-for-review', assessStageB(ready).status === 'ready-for-review');
  const blocked: [string, Partial<StageBInputs>][] = [
    ['stale evidence', { evidenceCurrent: false }],
    ['unverified measurement', { unverifiedMuscles: ['FCR'] }],
    ['missing experiment', { completedSensitivityCases: 33 }],
    ['nonfinite derivative', { geometryError: NaN }],
    ['reversed forearm torque', { forearmSamples: ready.forearmSamples.map(r => ({ ...r, torque_arm_mm_positive_pronation: { PT: -1, BIClong: -8, BICshort: -7 } })) }],
    ['duplicate angle coverage', { forearmSamples: Array(5).fill(ready.forearmSamples[0]) }],
  ];
  for (const [label, change] of blocked) s.check(`gate rejects ${label}`, assessStageB({ ...ready, ...change }).status, 'blocked', assessStageB({ ...ready, ...change }).status === 'blocked');
  const architecture = authorArchitectureParameters();
  // FDP2 measured 61.4 mm at 2.2 µm sarcomere length → Hill L0 at Holzbaur's 2.7 µm optimum
  s.range('measured mm convert to metres at the 2.7/2.2 µm sarcomere convention', architecture.FDP2[0], 0.0614 * L0_FROM_MEASURED - 1e-9, 0.0614 * L0_FROM_MEASURED + 1e-9, 'm');
  s.range('measured degrees convert to radians', architecture.FDP2[1], 0.12566370, 0.12566371, 'rad');
  s.check('combined index superficial-flexor row distinguished', AUTHOR_ARCHITECTURE.FDS2.row.includes('combined bellies'), 'true', AUTHOR_ARCHITECTURE.FDS2.row.includes('combined bellies'));
  {
    // wrist muscles come from the original Lieber et al. 1990 Table I, kept separate from the author compilation
    const wrist = ['FCR', 'FCU', 'ECRL', 'ECRB', 'ECU'];
    const ok = wrist.every((n) => n in LIEBER_1990_WRIST && !(n in AUTHOR_ARCHITECTURE));
    s.check('wrist values from the original Lieber, Fazeli & Botte 1990 Table I (not the author compilation)', ok, 'true', ok);
    // cross-check of the 2.7/2.2 µm convention: L0 reproduces Holzbaur et al. 2005 Table 1 (cm), which renormalised
    // the same Lieber data (ECRL excepted: Holzbaur used Murray et al.)
    const HOLZBAUR: Record<string, number> = { FCR: 6.3, FCU: 5.1, ECRB: 5.9, ECU: 6.2, PL: 6.4, FDS2: 8.4, FDS3: 7.5, FDS4: 7.4, FDS5: 5.2, FDP2: 7.5, FDP3: 8.4, FDP4: 8.0, FDP5: 7.5, EDC2: 7.0, EDC3: 7.2, EDC4: 6.3, EDC5: 6.5, EDM: 6.8, EIP: 5.9, EPL: 5.4, EPB: 6.8, FPL: 5.5, APL: 7.1 };
    const P = authorArchitectureParameters();
    const worst = Object.entries(HOLZBAUR).map(([n, cm]) => [n, Math.abs(P[n][0] * 100 - cm) / cm] as [string, number]).sort((a, b) => b[1] - a[1])[0];
    s.check('L0 = measured × 2.7/2.2 reproduces Holzbaur 2005 Table 1 for the 23 muscles taken from Lieber (corroboration of the convention)', `worst ${worst[0]} ${(100 * worst[1]).toFixed(1)} %`, '≤ 3 % (Table 1 rounds to 1 mm)', worst[1] <= 0.03);
  }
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
  const intrinsics = model.muscle_geometry.filter(x => /^(LU_RB|RI|UI_UB)[2-5]$/.test(x.muscle));
  s.check('all intrinsic terminal paths sampled', intrinsics.length, '36', intrinsics.length === 36);
  s.range('native intrinsic rows match actual tendon excursion', Math.max(...intrinsics.flatMap(x => x.axes.map(a => Math.abs(a.mismatch)))), 0, 1e-8, 'm/rad');
  s.check('intrinsic native DIP transmission extends each finger', intrinsics.every(x => x.axes[2].row > 0), 'positive dL/dDIP', intrinsics.every(x => x.axes[2].row > 0));

  const { core } = await loadArm();
  try {
    const ms = new MuscleSystem(core, JSON.parse(fs.readFileSync('public/model/hill_muscles.json', 'utf8')));
    const { model: m, data: d, mj } = core;
    const rest = SIM.pianist.fingerJointRest.v;
    const names = [3, 4, 5].flatMap(digit => [`mcp${digit}_flexion_r`, digit === 4 ? 'pm4_flexion' : `pm${digit}_flexion_r`, digit === 3 ? 'md3_flexion' : `md${digit}_flexion_r`]);
    const ids = names.map(n => core.id('joint', n)), pos = ids.map(j => m.jnt_qposadr[j]), dof = ids.map(j => m.jnt_dofadr[j]);
    const q0 = [3, 4, 5].flatMap(() => [rest.mcp, rest.pip, rest.dip]);
    const evaluate = (q: number[]) => {
      pos.forEach((p, i) => { d.qpos[p] = q[i]; });
      mj.mj_fwdPosition(m, d);
      const bands = ms.juncturaeState(), row = dof.map(c => bands.reduce((sum, b) => { const i = b.row.cols.indexOf(c); return sum + (i < 0 ? 0 : b.force * b.row.vals[i]); }, 0));
      return { length: bands.reduce((e, b) => e + b.energy, 0), row };
    };
    s.range('bands slack at declared reference', evaluate(q0).length, 0, 1e-20, 'J');
    for (const direction of [-1, 1]) {
      const q = [...q0]; q[3] += direction * 0.6;
      const check = auditGeometry(evaluate, q);
      s.range(`band torque is negative energy gradient, direction ${direction}`, Math.max(...check.axes.map(a => Math.abs(a.mismatch))), 0, 1e-7, 'N·m');
      s.check(`positive spring energy, direction ${direction}`, evaluate(q).length, '>0', evaluate(q).length > 0);
    }
    const q = [...q0]; q[3] += 0.6;
    const sparse = evaluate(q), jac = m.opt.jacobian;
    m.opt.jacobian = mj.mjtJacobian.mjJAC_DENSE.value;
    const dense = evaluate(q);
    m.opt.jacobian = jac;
    s.range('dense/sparse band gradients agree', Math.max(...sparse.row.map((x, i) => Math.abs(x - dense.row[i]))), 0, 1e-10);
    s.range('passive closed-loop work vanishes', Math.abs(loopWork(evaluate, q, 0, 3, 0.03, 200)), 0, 1e-8, 'J');
    const loaded = evaluate(q);
    ms.enabled = false;
    ms.apply();
    s.range('applied tissue torque matches the energy gradient', Math.max(...dof.map((c, i) => Math.abs(ms.appliedBy.tissue[c] + loaded.row[i]))), 0, 1e-10, 'N·m');
    s.check('passive bands remain loaded with muscles disabled', Math.max(...ms.juncturae.map(Math.abs)), '>0', ms.juncturae.some(f => Math.abs(f) > 0));
    const stiffness = SIM.muscles.juncturaeStiffness.v;
    try {
      SIM.muscles.juncturaeStiffness.v = 0;
      const off = evaluate(q);
      s.check('zero stiffness removes energy and forces', off.length, '0', off.length === 0 && off.row.every(v => v === 0));
    } finally { SIM.muscles.juncturaeStiffness.v = stiffness; }
  } finally { core.dispose(); }
  return s.print();
}
