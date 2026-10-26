/**
 * Stage A acceptance (docs/VISION.md §4): support accounting.
 *  - bookkeeping: the categories reproduce MuJoCo's aggregate force arrays exactly; what remains of
 *    the equation of motion (the residual) is the constraint solver's convergence error, which
 *    must stay small (it appears only at contact onsets, where the solver stops after 1–2 Newton
 *    iterations once its tolerance is met);
 *  - the gravity term matches an independent inverse-dynamics computation (scratch data, q̇ = 0);
 *  - known load: a known downward force on the hand is resisted by the motors with the predicted
 *    torque at the elbow (sign and size);
 *  - observation only: recording the support record does not change trajectories or strikes;
 *  - every preset has an auditable support record and summary; motor assistance is visible.
 */
import fs from 'node:fs';
import { loadArm } from './phase2-skeleton.test';
import { ArmCommands } from '../src/physics/arm-commands';
import { SUPPORT_CATEGORIES } from '../src/physics/support';
import { fiveFingerPosture } from '../src/physics/postures';
import type { PresetName, PresetRecord } from '../src/physics/technique';
import { Suite } from './harness';

const hill = () => JSON.parse(fs.readFileSync('public/model/hill_muscles.json', 'utf8'));
const h = { runSteps: () => {}, sendFrame: () => {} };

async function setup() {
  const { core } = await loadArm();
  const cmd = new ArmCommands(core, hill());
  core.settle(0.3); cmd.afterInit(); core.step(500);
  return { core, cmd, arm: cmd.arm, ledger: cmd.technique!.ledger };
}

async function runPreset(name: PresetName, recordSupport = true): Promise<PresetRecord> {
  const { core, cmd } = await setup();
  const T = cmd.technique!;
  if (!recordSupport) (T as unknown as { recordSupport: () => void }).recordSupport = () => {};
  await cmd.run('preset', [name], h);
  let guard = 0;
  while (T.running && guard++ < 12000) { core.step(1); core.drainEvents(); }
  const r = T.last!;
  core.dispose();
  return r;
}

export async function run(): Promise<boolean> {
  const s = new Suite('Stage A — Support accounting');

  // ---------------------------------------------------------------- bookkeeping during a preset
  {
    const { core, cmd, ledger } = await setup();
    const { data: d, model: m } = core;
    await cmd.run('preset', ['fingerStrike'], h);
    let maxRes = 0, maxAct = 0, maxPas = 0, maxCon = 0, n = 0;
    const T = cmd.technique!;
    while (T.running && n < 12000) {
      core.step(1); core.drainEvents(); n++;
      if (n % 10) continue;
      const S = ledger.compute();
      const app = cmd.muscles!.appliedBy;
      for (let i = 0; i < m.nv; i++) {
        maxRes = Math.max(maxRes, Math.abs(S.residual[i]));
        maxAct = Math.max(maxAct, Math.abs(S.by.muscle[i] + S.by.motor[i] - app.muscle[i] - d.qfrc_actuator[i]));
        maxPas = Math.max(maxPas, Math.abs(S.by.passive[i] - d.qfrc_passive[i]));
        maxCon = Math.max(maxCon, Math.abs(S.by.limit[i] + S.by.girdleCoupling[i] + S.by.thumbCoupling[i] + S.by.contactKeys[i] + S.by.contactOther[i] + S.by.friction[i] + S.by.tissue[i] - app.tissue[i] - d.qfrc_constraint[i]));
      }
    }
    core.dispose();
    s.check('residual (constraint-solver convergence) on every dof, sampled every 10 ms (finger-strike preset)', `${maxRes.toExponential(1)} N·m`, '< 1e-3', maxRes < 1e-3);
    s.check('muscle + motor = MuJoCo actuator forces (+ attributed applied muscle forces)', `${maxAct.toExponential(1)} N·m`, '< 1e-12', maxAct < 1e-12);
    s.check('passive = MuJoCo passive forces', `${maxPas.toExponential(1)} N·m`, '< 1e-12', maxPas < 1e-12);
    s.check('constraint categories = MuJoCo constraint forces', `${maxCon.toExponential(1)} N·m`, '< 1e-12', maxCon < 1e-12);
  }

  // ---------------------------------------------------------------- gravity vs independent inverse dynamics
  {
    const { core, ledger, arm } = await setup();
    const { mj, model: m, data: d } = core;
    // (after a step the stored forces belong to the state the step started from: recompute at the
    //  current state so both sides see the same configuration)
    mj.mj_forward(m, d);
    const S = ledger.compute();
    const scratch = new mj.MjData(m);
    for (let i = 0; i < m.nq; i++) scratch.qpos[i] = d.qpos[i];
    for (let i = 0; i < m.nv; i++) scratch.qvel[i] = 0;
    mj.mj_forward(m, scratch);
    let maxErr = 0, worst = '';
    for (const j of arm.joints) { const e = Math.abs(S.by.gravity[j.dadr] + scratch.qfrc_bias[j.dadr]); if (e > maxErr) { maxErr = e; worst = j.name; } }
    const el = arm.byName.get('elbow_flexion_r')!.dadr;
    s.check('gravity term = −(inverse dynamics at q̇ = 0), all pose joints', `${maxErr.toExponential(1)} N·m (worst ${worst}); elbow ${S.by.gravity[el].toFixed(3)} N·m`, '< 1e-9', maxErr < 1e-9);
    scratch.delete();
    core.dispose();
  }

  // ---------------------------------------------------------------- known external load
  {
    // the hand lifted 10 cm clear of the keys, held by the servos; then a known 10 N downward force
    const { core, cmd, ledger, arm } = await setup();
    const { mj, model: m, data: d } = core;
    await cmd.run('mode', ['servos'], h);
    const q = fiveFingerPosture(arm, undefined, 0.1).q;
    arm.teleport(q); arm.setTargets(q);
    core.step(1500);
    const el = arm.byName.get('elbow_flexion_r')!.dadr;
    const before = ledger.compute();
    const motor0 = before.by.motor[el], free = Math.abs(before.by.contactKeys[el]) < 1e-9;
    const body = core.id('body', 'thirdmc_r');
    d.xfrc_applied[6 * body + 2] = -10;
    core.step(1500);
    const after = ledger.compute();
    mj.mj_forward(m, d); // Jacobian at the state the stored forces belong to (static: same pose)
    const jac = new mj.DoubleBuffer(3 * m.nv);
    mj.mj_jacBodyCom(m, d, jac, null, body);
    const predicted = jac.GetView()[2 * m.nv + el] * -10;
    jac.delete();
    const dMotor = after.by.motor[el] - motor0;
    s.check('known load: external term at the elbow = Jᵀ·F of a 10 N downward force on the hand', `${after.by.external[el].toFixed(4)} vs ${predicted.toFixed(4)} N·m`, 'within 1 %', Math.abs(after.by.external[el] - predicted) < 0.01 * Math.abs(predicted));
    s.check('known load: with the hand clear of the keys, the elbow motor takes it up (static, servo mode)', `Δmotor ${dMotor.toFixed(3)} N·m for an external ${predicted.toFixed(3)} N·m${free ? '' : ' (KEY CONTACT)'}`, 'Δmotor ≈ −external (±15 %), no key contact', free && Math.abs(dMotor + predicted) < 0.15 * Math.abs(predicted));
    core.dispose();
  }

  // ---------------------------------------------------------------- observation only + preset records
  {
    const withRec = await runPreset('fingerStrike', true);
    const without = await runPreset('fingerStrike', false);
    const same = withRec.rows.length === without.rows.length && withRec.rows.every((r, i) => r.every((v, j) => v === without.rows[i][j]))
      && withRec.strikes.length === without.strikes.length && withRec.strikes.every((x, i) => x.t === without.strikes[i].t && x.hammerVel === without.strikes[i].hammerVel);
    s.check('observation only: recording support leaves trajectories and strikes bit-identical', same, 'true', same);
  }
  for (const name of ['fingerStrike', 'armDrop', 'rotation', 'fiveFinger'] as PresetName[]) {
    const r = await runPreset(name);
    const sum = r.supportSummary ?? [];
    const ok = !!r.support && r.support.rows.length === r.rows.length && sum.length > 0 && sum.every((x) => SUPPORT_CATEGORIES.every((c) => Number.isFinite(x.rms[c])));
    const assisted = sum.filter((x) => x.rms.motor > 0.005).length;
    const el = sum.find((x) => x.joint === 'elbow_flexion_r');
    const maxRes = Math.max(...sum.map((x) => x.rms.residual));
    s.check(`${name}: auditable support record (${r.support?.rows.length ?? 0} samples, ${r.support?.columns.length ?? 0} columns)`, `${assisted}/${sum.length} joints motor-assisted; elbow motor ${el?.rms.motor.toFixed(2)} vs muscles ${el?.rms.muscle.toFixed(2)} N·m RMS; solver residual ${maxRes.toExponential(1)} N·m RMS`, 'record + summary present, residual RMS < 1e-3 N·m', ok && maxRes < 1e-3);
  }
  {
    // the arm drop releases the elbow servo: during the release window the elbow motor is off
    const r = await runPreset('armDrop');
    const c = r.support!.columns, on = c.indexOf('elbow_flexion_r_motor_on'), mt = c.indexOf('elbow_flexion_r_motor_Nm');
    const win = r.support!.rows.filter((x) => x[0] > 0.46 && x[0] < 0.52);
    const off = win.every((x) => x[on] === 0 && Math.abs(x[mt]) < 1e-9);
    s.check('arm drop: elbow motor recorded as off with zero torque during its 0.45–0.53 s release', `${win.length} samples`, 'all off', win.length > 0 && off);
  }
  // ---------------------------------------------------------------- named-constraint attribution
  {
    // per equality row, Jᵀf computed independently and grouped by constraint NAME, compared with
    // the ledger's categories (aggregate closure cannot detect category swaps)
    const { core, cmd, ledger } = await setup();
    const { mj, model: m, data: d } = core;
    await cmd.run('preset', ['fingerStrike'], h);
    core.step(1200);
    const S = ledger.compute();
    const nv = m.nv, EQ = mj.mjtConstraint.mjCNSTR_EQUALITY.value;
    const girdle = new Float64Array(nv), thumb = new Float64Array(nv), dip = new Float64Array(nv);
    const jr = d.efc_J_rowadr, jn = d.efc_J_rownnz, jc = d.efc_J_colind, J = d.efc_J, et = d.efc_type, ei = d.efc_id, ef = d.efc_force;
    let nThumb = 0, nDip = 0, nGirdle = 0;
    for (let r = 0; r < d.nefc; r++) {
      if (et[r] !== EQ) continue;
      const nm = mj.mj_id2name(m, mj.mjtObj.mjOBJ_EQUALITY.value, ei[r]) ?? '';
      const tgt = nm === 'thumb_opposition_rotation' ? (nThumb++, thumb) : nm.startsWith('dip_pip') ? (nDip++, dip) : (nGirdle++, girdle);
      for (let q = jr[r]; q < jr[r] + jn[r]; q++) tgt[jc[q]] += J[q] * ef[r];
    }
    const app = cmd.muscles!.appliedBy.tissue;
    let eG = 0, eT = 0, eD = 0;
    for (let i = 0; i < nv; i++) { eG = Math.max(eG, Math.abs(S.by.girdleCoupling[i] - girdle[i])); eT = Math.max(eT, Math.abs(S.by.thumbCoupling[i] - thumb[i])); eD = Math.max(eD, Math.abs(S.by.tissue[i] - app[i] - dip[i])); }
    s.check('named attribution: shoulder-girdle, thumb-opposition and DIP–PIP equality forces land in their own categories', `girdle ${eG.toExponential(1)}, thumb ${eT.toExponential(1)}, DIP–PIP ${eD.toExponential(1)} N·m (${nGirdle}/${nThumb}/${nDip} rows)`, 'each < 1e-12, all three present', eG < 1e-12 && eT < 1e-12 && eD < 1e-12 && nGirdle > 0 && nThumb > 0 && nDip > 0);
    // forced-dense Jacobian: same categories as the sparse evaluation of the same state
    mj.mj_forward(m, d);
    const sparse = Object.fromEntries(SUPPORT_CATEGORIES.map((c) => [c, Float64Array.from(ledger.compute().by[c])]));
    const jac0 = m.opt.jacobian;
    m.opt.jacobian = mj.mjtJacobian.mjJAC_DENSE.value;
    mj.mj_forward(m, d);
    const dense = ledger.compute();
    let eDense = 0;
    for (const c of SUPPORT_CATEGORIES) for (let i = 0; i < nv; i++) eDense = Math.max(eDense, Math.abs(dense.by[c][i] - sparse[c][i]));
    m.opt.jacobian = jac0;
    s.check('dense and sparse constraint Jacobians give the same categories (same state)', `${eDense.toExponential(1)} N·m`, '< 1e-9', eDense < 1e-9);
    // a teleport makes the stored forces stale until the next completed step
    cmd.arm.teleport(cmd.arm.angles());
    const stale = ledger.snapshot(['elbow_flexion_r']) === null;
    core.step(1);
    const fresh = ledger.snapshot(['elbow_flexion_r']);
    const freshOk = !!fresh && Math.abs(fresh.evalTime - (core.time - core.dt)) < 1e-12;
    const freshMsg = `stale ${stale}; eval t ${fresh?.evalTime.toFixed(4)} vs state t ${core.time.toFixed(4)}`;
    // servo gains changed between a completed step and its snapshot: the snapshot keeps the flags
    // of the step that produced the forces
    const elIdx = cmd.arm.joints.findIndex((j) => j.name === 'elbow_flexion_r');
    const onBefore = ledger.compute().motorOn[elIdx];
    cmd.arm.setServoFor(['elbow_flexion_r'], onBefore ? false : true);
    const kept = ledger.compute().motorOn[elIdx] === onBefore;
    core.step(1);
    const flipped = ledger.compute().motorOn[elIdx] !== onBefore;
    cmd.arm.setServoFor(['elbow_flexion_r'], !!onBefore);
    s.check('provenance: changing servo gains after a step does not change that step\'s recorded motor flags (they change after the next step)', `before ${onBefore}, kept ${kept}, flipped after next step ${flipped}`, 'kept, then flipped', kept && flipped);
    s.check('provenance: snapshot is withheld after a teleport and resumes after the next step, with its evaluation time', freshMsg, 'stale, then eval = state − dt', stale && freshOk);
    core.dispose();
  }
  {
    // repeated live-frame calls (as the UI does every frame) must not perturb the simulation:
    // full state and complete strike records identical with and without a snapshot every step
    const runLive = async (live: boolean) => {
      const { core, cmd, ledger } = await setup();
      await cmd.run('preset', ['fingerStrike'], h);
      const T = cmd.technique!;
      let n = 0;
      while (T.running && n++ < 12000) { core.step(1); core.drainEvents(); if (live) { ledger.snapshot(['elbow_flexion_r', 'mcp2_flexion_r']); cmd.frameExtra(); } }
      const d = core.data;
      const state = [...Array.from(d.qpos), ...Array.from(d.qvel), ...Array.from(d.act)];
      const strikes = JSON.stringify(T.last!.strikes);
      core.dispose();
      return { state, strikes };
    };
    const a = await runLive(true), b = await runLive(false);
    const same = a.state.length === b.state.length && a.state.every((v, i) => v === b.state[i]) && a.strikes === b.strikes;
    s.check('observation only: live snapshots + frame extras every step leave full state and strike records bit-identical', same, 'true', same);
  }
  return s.print();
}

if (process.argv[1]?.endsWith('stageA-support.test.ts')) run().then((ok) => process.exit(ok ? 0 : 1));
