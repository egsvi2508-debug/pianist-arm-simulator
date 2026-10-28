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
  const forearm: unknown[] = [];
  const rotation = core.id('joint', 'pro_sup_r');
  const rotDof = m.jnt_dofadr[rotation];
  for (const deg of [-60, -30, 0, 20, 40, 60, 72, 80, 90]) {
    d.qpos.set(base); d.qpos[m.jnt_qposadr[rotation]] = deg * Math.PI / 180;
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
    sha256: Object.fromEntries(['public/model/arm_scene.xml', 'public/model/hill_muscles.json', 'config/sim.config.ts', 'src/physics/muscles.ts', 'src/physics/hood-transmission.ts', 'tools/arm-mjcf.ts'].map(path => [path, createHash('sha256').update(fs.readFileSync(path)).digest('hex')])),
    derivative_step_rad: 1e-5, fine_step_rad: 5e-6,
    coordinates: 'Independent hinge coordinates with other qpos fixed. Equality constraints are not imposed during differentiation.',
    units: 'row, derivative, mismatch and convergence: m/rad; curl: m/rad^2; loop work: J/N.',
    interpretation: 'Nonzero mismatch or curl flags inconsistent force/length transmission. No biological pass thresholds are inferred.',
    compliant_parameter_inventory: specs.map(p => ({ muscle: p.name, F0_N: p.F0, L0_m: p.L0, pennation_rad: p.alpha0, tendon_slack_m: p.Ls,
      configured_L0_m: SIM.muscles.compliant.v[p.name]?.[0], configured_pennation_rad: SIM.muscles.compliant.v[p.name]?.[1],
      provenance: SIM.muscles.compliant.src, original_table_verification: 'PENDING; values exported, not verified against original PDFs',
      F0_provenance: 'Vendored MyoArm; not rechecked here', tendon_slack_provenance: SIM.muscles.optimalAtExcursion.src })),
    intrinsic_transmission: 'Native spatial tendon plus shared EDC terminal branch; native actuator length, velocity and moment arms all include it. Share is an estimate, not human validation.',
    native_intrinsic_normalization: muscles.muscles.filter(mu => /^(LU_RB|RI|UI_UB)[2-5]$/.test(mu.name)).map(mu => ({ muscle: mu.name, lengthrange_m: Array.from(m.actuator_lengthrange.slice(2 * mu.act, 2 * mu.act + 2)), F0_N: mu.F0, provenance: 'Normalization envelope sampled on rebuilt model, union with vendor range; not measured physiological fibre lengths' })),
    coupling_definition: 'Energy = 0.5*k*max(abs(delta)-slack,0)^2, delta = relative finger-only effective tendon excursions from relaxed reference. Applied torques = negative gradient; no active-force clipping.',
    forearm, muscle_geometry: reports,
  };
  return report;
} finally { core.dispose(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = await measureMechanics();
  fs.writeFileSync('docs/stageB-mechanics.json', JSON.stringify(report, null, 2) + '\n');
  console.log(`Wrote docs/stageB-mechanics.json (${report.muscle_geometry.length} muscle/posture samples; ${report.forearm.length} forearm positions).`);
}
