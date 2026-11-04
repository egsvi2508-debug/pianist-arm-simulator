/** npm run audit:mechanics — Stage B geometry audit, NOT a validation pass.
 * Uses committed reference geometry. Mesh geoms/assets are omitted from this scratch
 * model to make the kinematic audit independent of visual assets. It never steps,
 * computes contact, tests support, or changes the app's model/configuration.
 */
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { SimCore } from '../src/physics/sim-core';
import { MuscleSystem, type HillSpecJson } from '../src/physics/muscles';
import { auditGeometry, loopWork, type GeometryEvaluator } from '../src/physics/mechanics-audit';
import { AUTHOR_ARCHITECTURE, LIEBER_1990_WRIST, L0_FROM_MEASURED, HOLZBAUR_2005_PT } from '../src/shared/muscle-architecture';
import { PIANO_SEED } from '../src/physics/postures';
import { SIM } from '../config/sim.config';

export async function measureMechanics() {
const xml = fs.readFileSync('public/model/arm_scene.xml', 'utf8');
// All moving bodies in the generated reference model have explicit inertias.
// Removing mesh geoms here preserves joint/site/tendon geometry, not collision behaviour.
const scratchXml = xml.replace(/<mesh\b[^>]*\/>/g, '').replace(/<geom\b[^>]*\bmesh="[^"]*"[^>]*\/>/g, '');
const core = await SimCore.create({ xml: scratchXml });
try {
  const { model: m, data: d, mj } = core;
  const specs = JSON.parse(fs.readFileSync('public/model/hill_muscles.json', 'utf8')) as HillSpecJson[];
  const arena = m.narena;
  const muscles = new MuscleSystem(core, specs);
  if (m.narena !== arena) throw new Error('Scratch allocation changed live model arena');
  for (const [name, angle] of Object.entries(PIANO_SEED)) {
    const j = core.id('joint', name);
    if (j < 0) throw new Error(`Missing seed joint ${name}`);
    d.qpos[m.jnt_qposadr[j]] = angle;
  }
  const base = Float64Array.from(d.qpos);
  const reports: { muscle: string; kind: string; mcp_deg: number; joints: string[]; axes: ReturnType<typeof auditGeometry>['axes']; curl: ReturnType<typeof auditGeometry>['curl']; loop_work_J_per_N?: number }[] = [];
  for (const digit of [2, 3, 4, 5]) {
    const names = [`mcp${digit}_flexion_r`, digit === 4 ? 'pm4_flexion' : `pm${digit}_flexion_r`, digit === 3 ? 'md3_flexion' : `md${digit}_flexion_r`];
    const joints = names.map(name => {
      const id = core.id('joint', name);
      if (id < 0) throw new Error(`Missing audit joint ${name}`);
      return { q: m.jnt_qposadr[id], dof: m.jnt_dofadr[id] };
    });
    const selected = muscles.muscles.map((mu, i) => ({ mu, i })).filter(({ mu }) =>
      [ `EDC${digit}`, ...(digit === 2 ? ['EIP', 'FDP2'] : digit === 5 ? ['EDM'] : []), `LU_RB${digit}`, `RI${digit}`, `UI_UB${digit}` ].includes(mu.name));
    for (const { mu, i } of selected) {
      const evaluate: GeometryEvaluator = q => {
        d.qpos.set(base);
        joints.forEach((j, k) => { d.qpos[j.q] = q[k]; });
        mj.mj_fwdPosition(m, d);
        muscles.updateEffLength();
        const row = muscles.momentRow(i);
        return { length: muscles.effLength[i], row: joints.map(j => { const k = row.cols.indexOf(j.dof); return k < 0 ? 0 : row.vals[k]; }) };
      };
      for (const deg of [15, 45, 75]) {
        const q = [deg * Math.PI / 180, 0.8, 0.4];
        const audit = auditGeometry(evaluate, q);
        reports.push({ muscle: mu.name, kind: mu.kind, mcp_deg: deg, joints: names, ...audit,
          ...(mu.name === 'EDC2' && deg === 45 ? { loop_work_J_per_N: loopWork(evaluate, q, 0, 1, 0.05) } : {}) });
      }
    }
  }
  // restored MoBL paths (PT): effective length and force row over elbow × forearm rotation, across the conditional switch
  const restored: { muscle: string; joints: string[]; q_deg: number[]; axes: ReturnType<typeof auditGeometry>['axes']; curl: ReturnType<typeof auditGeometry>['curl']; loop_work_J_per_N: number }[] = [];
  for (const name of Object.keys(SIM.muscles.pathRestoration.v)) {
    const i = muscles.muscles.findIndex(mu => mu.name === name);
    const names = ['elbow_flexion_r', SIM.muscles.pathRestoration.v[name].joint];
    const joints = names.map(n => { const id = core.id('joint', n); return { q: m.jnt_qposadr[id], dof: m.jnt_dofadr[id] }; });
    const evaluate: GeometryEvaluator = q => {
      d.qpos.set(base); joints.forEach((j, k) => { d.qpos[j.q] = q[k]; }); mj.mj_fwdPosition(m, d);
      muscles.updateEffLength();
      const row = muscles.momentRow(i);
      return { length: muscles.effLength[i], row: joints.map(j => { const k = row.cols.indexOf(j.dof); return k < 0 ? 0 : row.vals[k]; }) };
    };
    for (const q of [[90, -60], [90, 0], [60, 17], [90, 19], [90, 21], [90, 29], [120, 50], [90, 72], [90, 80]].map(v => v.map(x => x * Math.PI / 180)))
      restored.push({ muscle: name, joints: names, q_deg: q.map(x => Math.round(x * 180 / Math.PI)), ...auditGeometry(evaluate, q), loop_work_J_per_N: loopWork(evaluate, q, 0, 1, 0.1) });
  }
  const springNames = [3, 4, 5].flatMap(digit => [`mcp${digit}_flexion_r`, digit === 4 ? 'pm4_flexion' : `pm${digit}_flexion_r`, digit === 3 ? 'md3_flexion' : `md${digit}_flexion_r`]);
  const springJoints = springNames.map(n => core.id('joint', n));
  const springPos = springJoints.map(j => m.jnt_qposadr[j]), springDof = springJoints.map(j => m.jnt_dofadr[j]);
  const rest = SIM.pianist.fingerJointRest.v;
  const springRef = [3, 4, 5].flatMap(() => [rest.mcp, rest.pip, rest.dip]);
  const springEvaluate: GeometryEvaluator = q => {
    d.qpos.set(base); springPos.forEach((p, i) => { d.qpos[p] = q[i]; }); mj.mj_fwdPosition(m, d);
    const bands = muscles.juncturaeState();
    return { length: bands.reduce((s, b) => s + b.energy, 0), row: springDof.map(c => bands.reduce((sum, b) => { const i = b.row.cols.indexOf(c); return sum + (i < 0 ? 0 : b.force * b.row.vals[i]); }, 0)) };
  };
  const springChecks = [-1, 1].map(direction => {
    const q = [...springRef]; q[3] += direction * 0.6;
    const a = auditGeometry(springEvaluate, q);
    return { direction, energy_J: springEvaluate(q).length, max_gradient_error_Nm: Math.max(...a.axes.map(x => Math.abs(x.mismatch))), loop_work_J: loopWork(springEvaluate, q, 0, 3, 0.03, 200) };
  });
  const forearm: { pronation_deg: number; torque_arm_mm_positive_pronation: Record<string, number> }[] = [];
  const rotation = core.id('joint', 'pro_sup_r');
  const rotDof = m.jnt_dofadr[rotation];
  for (const deg of [...Array.from({ length: 19 }, (_, i) => -90 + i * 10), 72].sort((a, b) => a - b)) {
    d.qpos.set(base); d.qpos[m.jnt_qposadr[rotation]] = deg * Math.PI / 180;
    d.qpos[m.jnt_qposadr[core.id('joint', 'elbow_flexion_r')]] = Math.PI / 2;
    mj.mj_fwdPosition(m, d);
    const values: Record<string, number> = {};
    for (const name of ['BIClong', 'BICshort', 'PT', 'PQ', 'SUP']) {
      const i = muscles.muscles.findIndex(mu => mu.name === name);
      if (i < 0) throw new Error(`Missing audit muscle ${name}`);
      const row = muscles.momentRow(i), k = row.cols.indexOf(rotDof);
      values[name] = k < 0 ? 0 : -1000 * row.vals[k];
    }
    forearm.push({ pronation_deg: deg, torque_arm_mm_positive_pronation: values });
  }
  const report = {
    scope: 'Kinematic self-consistency only; mesh-free scratch model; no dynamics or empirical validation.',
    reference: 'public/model/arm_scene.xml and hill_muscles.json; regenerate with build:model after geometry/config changes',
    sha256: Object.fromEntries(['public/model/arm_scene.xml', 'public/model/hill_muscles.json', 'config/sim.config.ts', 'src/physics/muscles.ts', 'src/physics/hood-transmission.ts', 'src/physics/mobl-path.ts', 'tools/arm-mjcf.ts', 'src/shared/muscle-architecture.ts'].map(path => [path, createHash('sha256').update(fs.readFileSync(path)).digest('hex')])),
    derivative_step_rad: 1e-5, fine_step_rad: 5e-6,
    coordinates: 'Independent hinge coordinates with other qpos fixed. Equality constraints are not imposed during differentiation.',
    units: 'row, derivative, mismatch and convergence: m/rad; curl: m/rad^2; loop work: J/N.',
    interpretation: 'Nonzero mismatch or curl flags inconsistent force/length transmission. No biological pass thresholds are inferred.',
    compliant_parameter_inventory: specs.map(p => ({ muscle: p.name, F0_N: p.F0, L0_m: p.L0, pennation_rad: p.alpha0, tendon_slack_m: p.Ls,
      configured_L0_m: SIM.muscles.compliant.v[p.name]?.[0], configured_pennation_rad: SIM.muscles.compliant.v[p.name]?.[1],
      provenance: SIM.muscles.compliant.src,
      original_table_verification: LIEBER_1990_WRIST[p.name] ? 'Original journal table read directly: Lieber, Fazeli & Botte 1990, J Hand Surg 15A:244, Table I (mean ± SEM, n = 5; normalised to 2.2 µm)' : AUTHOR_ARCHITECTURE[p.name] ? 'Author compilation visually checked; final journal table NOT checked' : p.name === 'PT' ? 'Secondary table read directly: Holzbaur, Murray & Delp 2005, Ann Biomed Eng 33:829, Table 1 (footnote d: Murray et al. 2000); Murray et al. 2000 itself NOT checked' : 'UNVERIFIED',
      author_measurement: LIEBER_1990_WRIST[p.name] ?? AUTHOR_ARCHITECTURE[p.name] ?? (p.name === 'PT' ? HOLZBAUR_2005_PT : null),
      L0_convention: p.name === 'PT' ? `Hill L0 = Holzbaur Table 1 fibre length, already normalised to 2.7 µm (no renormalisation); Holzbaur tendon slack ${HOLZBAUR_2005_PT.tendonSlackMm} mm vs this model ${(1000 * p.Ls).toFixed(1)} mm` : `Hill L0 = measured fibre length (normalised to 2.2 µm sarcomere length) × ${L0_FROM_MEASURED.toFixed(4)} (optimal sarcomere length 2.7 µm, Holzbaur et al. 2005)`,
      F0_provenance: SIM.muscles.muscleForceSource.v === 'MoBL' ? SIM.muscles.muscleForce.src : 'Vendored MyoArm (legacy option)', tendon_slack_provenance: SIM.muscles.optimalAtExcursion.src })),
    intrinsic_transmission: 'Native spatial tendon plus shared EDC terminal branch; native actuator length, velocity and moment arms all include it. Share is an estimate, not human validation.',
    native_intrinsic_normalization: muscles.muscles.filter(mu => /^(LU_RB|RI|UI_UB)[2-5]$/.test(mu.name)).map(mu => ({ muscle: mu.name, lengthrange_m: Array.from(m.actuator_lengthrange.slice(2 * mu.act, 2 * mu.act + 2)), F0_N: mu.F0, provenance: 'Normalization envelope sampled on rebuilt model, union with vendor range; not measured physiological fibre lengths' })),
    coupling_definition: 'Energy = 0.5*k*max(abs(delta)-slack,0)^2, delta = relative finger-only effective tendon excursions from relaxed reference. Applied torques = negative gradient; no active-force clipping.',
    restored_path: { definition: SIM.muscles.pathRestoration.src, geometry: restored },
    forearm_test_elbow_deg: 90, spring_energy_checks: springChecks, forearm, muscle_geometry: reports,
  };
  return report;
} finally { core.dispose(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = await measureMechanics();
  fs.writeFileSync('docs/stageB-mechanics.json', JSON.stringify(report, null, 2) + '\n');
  console.log(`Wrote docs/stageB-mechanics.json (${report.muscle_geometry.length} muscle/posture samples; ${report.forearm.length} forearm positions).`);
}
