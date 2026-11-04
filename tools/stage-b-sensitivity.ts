/** Fixed-input sensitivity experiment, not matched-loudness technique optimisation.
 * Each case runs in a fresh process to isolate configuration and the WASM heap.
 */
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { SIM } from '../config/sim.config';
import { AUTHOR_ARCHITECTURE, LIEBER_1990_WRIST, L0_FROM_MEASURED } from '../src/shared/muscle-architecture';
import { loadArm } from '../tests/phase2-skeleton.test';
import { ArmCommands } from '../src/physics/arm-commands';

import { singleStrokePreset } from '../src/physics/technique';
import { CASES, TASKS } from './stage-b-sensitivity-cases';
type Case = typeof CASES[number];

async function experiment(name: Case, task: typeof TASKS[number]) {
  const { core } = await loadArm();
  try {
    const { model: m } = core;
    const specs = JSON.parse(fs.readFileSync('public/model/hill_muscles.json', 'utf8'));
    if (name.startsWith('bands-')) SIM.muscles.juncturaeStiffness.v *= name === 'bands-half' ? 0.5 : 2;
    if (name.startsWith('slack-')) SIM.muscles.juncturaeSlack.v *= name === 'slack-zero' ? 0 : 2;
    if (name.startsWith('fdp-')) SIM.muscles.fdpCommonBelly.v *= name === 'fdp-zero' ? 0 : 2;
    if (name.startsWith('pad-')) {
      for (let g = 0; g < m.ngeom; g++) {
        const n = core.mj.mj_id2name(m, core.mj.mjtObj.mjOBJ_GEOM.value, g) ?? '';
        if (/^(distph[234]_coll(_2)?_r|5distph_coll(_2)?_r|distal_thumb_coll(_2)?_r)$/.test(n)) m.geom_solref[2 * g] *= name === 'pad-soft' ? 0.75 : 1.25;
      }
    }
    if (name.startsWith('intrinsic-share-')) {
      // Only the compiled pulley weight varies. Native length normalization is
      // deliberately held fixed, so this is an uncertainty stress experiment.
      const share = name === 'intrinsic-share-zero' ? 0 : 1;
      for (let t = 0; t < m.ntendon; t++) {
        const n = core.mj.mj_id2name(m, core.mj.mjtObj.mjOBJ_TENDON.value, t) ?? '';
        if (!/^(LU_RB|RI|UI_UB)[2-5]_tendon$/.test(n)) continue;
        for (let w = m.tendon_adr[t]; w < m.tendon_adr[t] + m.tendon_num[t]; w++) {
          if (m.wrap_type[w] === core.mj.mjtWrap.mjWRAP_PULLEY.value) m.wrap_prm[w] = share === 0 ? 1e12 : 1 / share;
        }
      }
    }
    for (const p of specs) {
      const oldL0 = p.L0;
      // wrist muscles: ± the measured between-specimen SD of Lieber et al. 1990 (SD = SEM·√n), in L0 terms
      if (name.startsWith('wrist-fibres-') && LIEBER_1990_WRIST[p.name]) {
        const w = LIEBER_1990_WRIST[p.name]; p.L0 += (name === 'wrist-fibres-low' ? -1 : 1) * L0_FROM_MEASURED * w.fiberSemMm * Math.sqrt(w.n) / 1000;
      }
      if (name.startsWith('author-fibres-') && AUTHOR_ARCHITECTURE[p.name]) {
        const a = AUTHOR_ARCHITECTURE[p.name]; p.L0 += (name === 'author-fibres-minus-sd' ? -1 : 1) * L0_FROM_MEASURED * a.fiberSdMm / 1000;
      }
      // Preserve the configured optimal MTU reference, as the builder does.
      p.Ls += (oldL0 - p.L0) * Math.cos(p.alpha0);
      if (name.startsWith('strength-')) p.F0 *= name === 'strength-low' ? 0.8 : 1.2;
    }
    if (name.startsWith('strength-')) {
      const factor = name === 'strength-low' ? 0.8 : 1.2;
      for (let a = 0; a < m.nu; a++) if (m.actuator_biastype[a] === core.mj.mjtBias.mjBIAS_MUSCLE.value) {
        m.actuator_gainprm[10 * a + 2] *= factor; m.actuator_biasprm[10 * a + 2] *= factor;
      }
    }
    const cmd = new ArmCommands(core, specs);
    core.settle(0.3); cmd.afterInit(); core.step(500);
    if (task === 'fingerStrike') await cmd.run('preset', ['fingerStrike'], { runSteps: () => {}, sendFrame: () => {} });
    else cmd.technique!.start('custom', q => { cmd.target = { ...q }; cmd.arm.teleport(q); cmd.arm.setTargets(q); cmd.setMode('servos'); }, singleStrokePreset(2, {}));
    let steps = 0;
    while (cmd.technique!.running && steps++ < 12000) { core.step(1); core.drainEvents(); }
    if (cmd.technique!.running || core.hasNaN()) throw new Error('Experiment failed to finish with finite state');
    const r = cmd.technique!.last!;
    const col = (n: string) => { const i = r.columns.indexOf(n); if (i < 0) throw new Error(`Missing metric ${n}`); return i; };
    const peak = (n: string) => Math.max(...r.rows.map(row => Math.abs(row[col(n)])));
    const wrist = r.rows.map(row => row[col('wrist_flex_deg')]);
    const elbow = r.supportSummary!.find(x => x.joint === 'elbow_flexion_r')!;
    const targetMidi = task === 'fingerStrike' ? 64 : 62;
    const targetStrike = r.strikes.find(s => s.midi === targetMidi);
    return { task, name, targetMidi, target_hammer_m_s: targetStrike?.hammerVel ?? null, unexpected_notes: r.strikes.filter(s => s.midi !== targetMidi).map(s => s.midi), completed: true, steps, notes: r.strikes.map(s => s.midi), hammer_m_s: r.strikes.map(s => s.hammerVel),
      peak_fingertip_N: Math.max(...[2, 3, 4, 5].map(d => peak(`force_f${d}_N`)), peak('force_thumb_N')),
      activation_integral_s: r.rows.reduce((s, row) => s + row[col('sum_activation')] * 0.002, 0),
      wrist_excursion_deg: Math.max(...wrist) - Math.min(...wrist), elbow_motor_rms_Nm: elbow.rms.motor,
      assisted_joints: r.supportSummary!.filter(s => s.motorOnFraction > 0).length };
  } finally { core.dispose(); }
}

const index = process.argv.indexOf('--case');
if (index >= 0) {
  const name = process.argv[index + 1] as Case;
  if (!CASES.includes(name)) throw new Error('Unknown sensitivity case');
  const ti = process.argv.indexOf('--task');
  const task = (ti < 0 ? 'fingerStrike' : process.argv[ti + 1]) as typeof TASKS[number];
  if (!TASKS.includes(task)) throw new Error('Unknown task');
  process.stdout.write(JSON.stringify(await experiment(name, task)));
} else {
  const results: Awaited<ReturnType<typeof experiment>>[] = [];
  for (const task of TASKS) for (const name of CASES) {
    results.push(JSON.parse(execFileSync(process.execPath, ['--import', 'tsx', 'tools/stage-b-sensitivity.ts', '--case', name, '--task', task], { encoding: 'utf8' })));
    const materiallyChanged = results.filter(r => r.name !== 'baseline').filter(r => {
      const baseline = results.find(b => b.task === r.task && b.name === 'baseline')!;
      return JSON.stringify(r.notes) !== JSON.stringify(baseline.notes)
      || (r.target_hammer_m_s === null) !== (baseline.target_hammer_m_s === null)
      || (baseline.target_hammer_m_s !== null && r.target_hammer_m_s !== null && Math.abs(r.target_hammer_m_s / baseline.target_hammer_m_s - 1) > 0.05)
      || Math.abs(r.peak_fingertip_N / baseline.peak_fingertip_N - 1) > 0.10; });
    fs.writeFileSync('docs/stageB-sensitivity.json', JSON.stringify({
      status: results.length === CASES.length * TASKS.length ? 'complete' : 'partial',
      protocol: 'Existing middle-finger fingerStrike and index-finger singleStrokePreset tasks; within each task the activation schedule, timing, controller and piano settings are fixed. Initial posture and planner rerun per parameter case. Motor assistance is recorded. Outputs are NOT matched in loudness and this is NOT muscle-only play.',
      ranges: 'Engineering uncertainty scenarios, not confidence intervals. Author mean +/- SD changes all 19 fibre lengths coherently, not a population sample. The five wrist fibre lengths +/- their measured between-specimen SD (SEM*sqrt(n), Lieber et al. 1990) in L0 terms (x 2.7/2.2); PT fibre length not varied. Force scale +/-20% (all muscles, PT included), fingertip stiffness +/-25%. Intrinsic branch near-zero uses divisor 1e12 and holds native normalization fixed.',
      materiality: 'Priority flags fixed before running: note change, target-note hammer speed change >5%, or peak fingertip-force change >10%. These are engineering choices, not biological tolerances.',
      sha256: Object.fromEntries(['public/model/arm_scene.xml', 'public/model/hill_muscles.json', 'tools/stage-b-sensitivity.ts', 'tools/stage-b-sensitivity-cases.ts', 'config/sim.config.ts', 'src/shared/muscle-architecture.ts', 'src/physics/muscles.ts', 'src/physics/hood-transmission.ts', 'src/physics/mobl-path.ts', 'src/physics/technique.ts', 'src/physics/arm-commands.ts'].map(p => [p, createHash('sha256').update(fs.readFileSync(p)).digest('hex')])),
      materially_changed: materiallyChanged.map(r => `${r.task}/${r.name}`), results,
    }, null, 2) + '\n');
    console.log(`${task}/${name}: notes ${results.at(-1)!.notes.join(',')}, hammer ${results.at(-1)!.hammer_m_s.map(v => v.toFixed(3)).join(',')} m/s`);
  }
}
