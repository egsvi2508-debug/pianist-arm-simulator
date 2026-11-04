/**
 * Stage C evaluation (docs/VISION.md §4, docs/VALIDATION.md §2–3): muscle-only posture holds with
 * every arm joint motor disabled for the whole run.
 *  T1 hover hold: fingertips 10 mm above the key tops; 0.5 s settling, then a 2.0 s evaluation window.
 *  T2 supported hold: fingertip pads resting on the key tops; the hold tool produces a prescribed
 *     downward fingertip force (prescribed experimental input, labelled); 0.5 s settling, 2.0 s window.
 *  E7 push: T1/T2 with a 5 N, 50 ms push on the hand after the settling period; the criteria are
 *     evaluated over a 2.0 s window that starts 0.5 s after the push ends.
 * Reported per run: E1 motor flags and torque, E2 fingertip RMS error, E3 fingertip drift, E4 joint
 * error (max |error| over the window), E5 muscle saturation, E6 torque-balance residual, and for T2
 * the per-finger key-contact force and key dips. Run: node --import tsx tools/stage-c-posture.ts
 */
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { loadArm } from '../tests/phase2-skeleton.test';
import { MuscleSystem } from '../src/physics/muscles';
import { HoldPosture } from '../src/physics/posture';
import { SupportLedger } from '../src/physics/support';
import { stageCPosture, fiveFingerPosture } from '../src/physics/postures';
import { SIM } from '../config/sim.config';
import { RestForceRegulator } from '../src/physics/rest-force';

export const TIPS = ['THtip_r', 'IFtip_r', 'MFtip_r', 'RFtip_r', 'LFtip_r'];
/** T2 target fingertip force (N, downward): inside the declared 0.3–1.0 N, below the force that starts a key moving (≈ 0.5 N at 25–40 mm from the key front) */
export const REST_FORCE_N = 0.40;
export const PUSH_DIRS: Record<string, [number, number, number]> = { '+x': [1, 0, 0], '-x': [-1, 0, 0], '+y': [0, 1, 0], '-y': [0, -1, 0], '+z': [0, 0, 1], '-z': [0, 0, -1] };
const SETTLE = 500, WINDOW = 2000, PUSH = 50, RECOVER = 500; // ms (1 ms steps)

export interface HoldResult {
  task: 'T1' | 'T2'; push: string | null;
  initialContacts: string[];
  E1_motor_samples_on_or_nonzero: number;
  E2_tip_rms_mm: number[]; E3_tip_drift_mm_s: number[];
  E4_proximal_max_deg: [string, number]; E4_finger_max_deg: [string, number]; E4_joint_max_deg: Record<string, number>;
  E5_saturated: { muscle: string; fraction: number }[];
  E6_residual_rms_Nm: [string, number];
  T2_force_N?: { mean: number[]; min: number[]; max: number[] }; T2_max_dip_mm?: number;
  finite: boolean;
}

const DIGIT_BODIES: string[][] = [['firstmc_r', 'proximal_thumb_r', 'distal_thumb_r'], ['secondmc_r', '2proxph_r', 'midph2_r', 'distph2_r'], ['thirdmc_r', '3proxph_r', 'midph3_r', 'distph3_r'], ['fourthmc_r', '4proxph_r', 'midph4_r', 'distph4_r'], ['fifthmc_r', '5proxph_r', 'midph5_r', 'distph5_r']];

export async function runHold(task: 'T1' | 'T2', push: string | null = null): Promise<HoldResult> {
  const { core, arm } = await loadArm();
  try {
    const ms = new MuscleSystem(core, JSON.parse(fs.readFileSync('public/model/hill_muscles.json', 'utf8')));
    const hp = new HoldPosture(core, arm, ms);
    const ledger = new SupportLedger(core, arm, ms);
    const { model: m, data: d, mj } = core;
    const posture = stageCPosture(arm, task === 'T1' ? 0.010 : 0.0002), q = posture.q;
    const tips = TIPS.map((n) => core.id('site', n));
    if (task === 'T2') new RestForceRegulator(core, hp, [REST_FORCE_N, REST_FORCE_N, REST_FORCE_N, REST_FORCE_N, REST_FORCE_N]);
    // initial condition (before t = 0, not during the task): the target posture at rest, held by muscles
    arm.teleport(q); arm.setTargets(q); arm.setServos(false); hp.setTarget(q); hp.prime(Number(process.env.PRIME ?? 12), process.env.ANCHOR !== '0');
    mj.mj_forward(m, d);
    const gname = (g: number) => mj.mj_id2name(m, mj.mjtObj.mjOBJ_GEOM.value, g) ?? `#${g}`;
    const initialContacts: string[] = [];
    for (let i = 0; i < d.ncon; i++) { const c = d.contact.get(i)!; initialContacts.push(`${gname(c.geom1)}/${gname(c.geom2)} ${(c.dist * 1000).toFixed(2)} mm`); c.delete?.(); }
    const target = tips.map((s) => [0, 1, 2].map((c) => d.site_xpos[3 * s + c]));
    // key-contact attribution (T2) and key dips
    const digitOf = new Map<number, number>();
    DIGIT_BODIES.forEach((bs, k) => bs.forEach((b) => { const id = core.id('body', b); if (id >= 0) digitOf.set(id, k); }));
    const keyBody = new Set<number>();
    for (let b = 0; b < m.nbody; b++) if (/^key_\d+$/.test(mj.mj_id2name(m, mj.mjtObj.mjOBJ_BODY.value, b) ?? '')) keyBody.add(b);
    const f6 = new mj.DoubleBuffer(6);
    const padForces = () => {
      const out = [0, 0, 0, 0, 0], gb = m.geom_bodyid;
      for (let i = 0; i < d.ncon; i++) {
        const c = d.contact.get(i)!; const b1 = gb[c.geom1], b2 = gb[c.geom2]; c.delete?.();
        const dg = digitOf.get(b1) ?? digitOf.get(b2), other = digitOf.has(b1) ? b2 : b1;
        if (dg === undefined || !keyBody.has(other)) continue;
        mj.mj_contactForce(m, d, i, f6); out[dg] += Math.abs(f6.GetView()[0]);
      }
      return out;
    };
    const keyDip = () => Math.max(0, ...core.piano.keys.map((k) => k.act.key.frontLever * Math.sin(d.qpos[k.qKey]))); // key-front dip (m)
    // timeline
    core.step(SETTLE);
    if (push) {
      const hand = core.id('body', 'thirdmc_r'), F = PUSH_DIRS[push];
      for (let c = 0; c < 3; c++) d.xfrc_applied[6 * hand + c] = 5 * F[c];
      core.step(PUSH);
      for (let c = 0; c < 3; c++) d.xfrc_applied[6 * hand + c] = 0;
      core.step(RECOVER);
    }
    const err: number[][] = tips.map(() => []), traj: number[][][] = tips.map(() => []);
    const jmax: Record<string, number> = {};
    let motorBad = 0, n = 0, maxDip = 0, finite = true;
    const resSq = new Float64Array(m.nv), sat = new Float64Array(ms.muscles.length);
    const fSum = [0, 0, 0, 0, 0], fMin = [Infinity, Infinity, Infinity, Infinity, Infinity], fMax = [0, 0, 0, 0, 0];
    for (let t = 0; t < WINDOW; t++) {
      core.step(1);
      const S = ledger.compute(); n++;
      for (let i = 0; i < m.nv; i++) resSq[i] += S.residual[i] ** 2;
      arm.joints.forEach((j, k) => { if (S.motorOn[k] || S.by.motor[j.dadr] !== 0) motorBad++; });
      tips.forEach((s, k) => { const p = [0, 1, 2].map((c) => d.site_xpos[3 * s + c]); err[k].push(Math.hypot(p[0] - target[k][0], p[1] - target[k][1], p[2] - target[k][2])); traj[k].push(p); if (!p.every(Number.isFinite)) finite = false; });
      const a = arm.angles();
      for (const j of arm.joints) jmax[j.name] = Math.max(jmax[j.name] ?? 0, Math.abs(a[j.name] - q[j.name]) * 180 / Math.PI);
      ms.excitation.forEach((u, i) => { if (u >= 0.999) sat[i]++; });
      if (task === 'T2') { const f = padForces(); f.forEach((v, k) => { fSum[k] += v; fMin[k] = Math.min(fMin[k], v); fMax[k] = Math.max(fMax[k], v); }); maxDip = Math.max(maxDip, keyDip()); }
    }
    const rms = err.map((e) => 1000 * Math.sqrt(e.reduce((s, x) => s + x * x, 0) / e.length));
    const drift = traj.map((tr) => { const tm = (tr.length - 1) / 2; const num = [0, 0, 0]; let den = 0; tr.forEach((p, i) => { const dt = (i - tm) * core.dt; den += dt * dt; p.forEach((v, c) => { num[c] += dt * v; }); }); return 1000 * Math.hypot(...num.map((x) => x / den)); });
    const worst = (gs: string[]) => arm.joints.filter((j) => gs.includes(j.group)).map((j) => [j.name, jmax[j.name]] as [string, number]).sort((x, y) => y[1] - x[1])[0];
    const res = arm.joints.map((j) => [j.name, Math.sqrt(resSq[j.dadr] / n)] as [string, number]).sort((x, y) => y[1] - x[1])[0];
    return {
      task, push, initialContacts,
      E1_motor_samples_on_or_nonzero: motorBad,
      E2_tip_rms_mm: rms, E3_tip_drift_mm_s: drift,
      E4_proximal_max_deg: worst(['shoulder', 'elbow', 'wrist']), E4_finger_max_deg: worst(['finger', 'thumb']), E4_joint_max_deg: jmax,
      E5_saturated: ms.muscles.map((mu, i) => ({ muscle: mu.name, fraction: sat[i] / n })).filter((x) => x.fraction > 0),
      E6_residual_rms_Nm: res,
      ...(task === 'T2' ? { T2_force_N: { mean: fSum.map((v) => v / n), min: fMin, max: fMax }, T2_max_dip_mm: 1000 * maxDip } : {}),
      finite,
    };
  } finally { core.dispose(); }
}

/** Pass/fail of one run against E1–E6 (and the T2 force/dip conditions), as declared in docs/VALIDATION.md §3 */
export function judge(r: HoldResult) {
  const t2 = r.task === 'T2';
  return {
    E1: r.E1_motor_samples_on_or_nonzero === 0,
    E2: Math.max(...r.E2_tip_rms_mm) <= 3,
    E3: Math.max(...r.E3_tip_drift_mm_s) <= 1,
    E4: r.E4_proximal_max_deg[1] <= 2 && r.E4_finger_max_deg[1] <= 5,
    E5: r.E5_saturated.every((s) => s.fraction <= 0.05),
    E6: r.E6_residual_rms_Nm[1] <= 1e-3,
    ...(t2 ? { T2_force: r.T2_force_N!.mean.every((f) => f >= 0.3 && f <= 1.0), T2_dip: r.T2_max_dip_mm! <= 1 } : {}),
    finite: r.finite,
  };
}

/**
 * Reproducible records behind two Stage C statements (docs/STAGE_C.md):
 *  - the pre-Stage C task posture (fiveFingerPosture tips 60–70 mm in) penetrates the black keys
 *    at a 10 mm hover (contacts at t = 0 with zero velocity);
 *  - the Phase 3 "EDC claw" outcome (EDC3 40 %, finger 3 released) is the same with the pre-Stage C
 *    hold-tool settings (integral 2/s, damping 0.7, no activation-lag compensation), so its change
 *    is not a controller effect.
 */
export async function ablations() {
  const contacts = await (async () => {
    const { core, arm } = await loadArm();
    try {
      const { model: m, data: d, mj } = core;
      const q = fiveFingerPosture(arm, undefined, 0.010).q;
      arm.teleport(q); for (let i = 0; i < m.nv; i++) d.qvel[i] = 0; mj.mj_forward(m, d);
      const f6 = new mj.DoubleBuffer(6), g = (x: number) => mj.mj_id2name(m, mj.mjtObj.mjOBJ_GEOM.value, x) ?? `#${x}`;
      const out: { pair: string; dist_mm: number; normal_N: number }[] = [];
      for (let i = 0; i < d.ncon; i++) { const c = d.contact.get(i)!; mj.mj_contactForce(m, d, i, f6); out.push({ pair: `${g(c.geom1)}/${g(c.geom2)}`, dist_mm: 1000 * c.dist, normal_N: f6.GetView()[0] }); c.delete?.(); }
      f6.delete();
      return out;
    } finally { core.dispose(); }
  })();
  const claw = async (preStageC: boolean) => {
    const M = SIM.muscles, saved = [M.holdIntegralRate.v, M.holdDampingRatio.v, M.holdActivationLag.v];
    if (preStageC) { M.holdIntegralRate.v = 2; M.holdDampingRatio.v = 0.7; M.holdActivationLag.v = 0; }
    const { core, arm } = await loadArm();
    try {
      const ms = new MuscleSystem(core, JSON.parse(fs.readFileSync('public/model/hill_muscles.json', 'utf8')));
      const hp = new HoldPosture(core, arm, ms);
      const q = fiveFingerPosture(arm, undefined, 0.03).q; // the Phase 3 scenario
      arm.teleport(q); arm.setTargets(q); arm.setServos(false); hp.setTarget(q); hp.prime();
      core.step(300);
      const a0 = arm.angles(); ms.setManual('EDC3', 0.4); hp.setReleased(['mcp3_flexion_r', 'mcp3_abduction_r', 'pm3_flexion_r', 'md3_flexion']); core.step(600);
      const a1 = arm.angles(), deg = (j: string) => (a1[j] - a0[j]) * 180 / Math.PI;
      return { dMCP_deg: deg('mcp3_flexion_r'), dPIP_deg: deg('pm3_flexion_r'), dDIP_deg: deg('md3_flexion') };
    } finally { core.dispose(); [M.holdIntegralRate.v, M.holdDampingRatio.v, M.holdActivationLag.v] = saved; }
  };
  return {
    preStageC_posture_T1_contacts_at_t0: contacts,
    edc_claw: { current_hold_settings: await claw(false), preStageC_hold_settings: await claw(true) },
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const runs: HoldResult[] = [];
  for (const task of ['T1', 'T2'] as const) {
    runs.push(await runHold(task));
    for (const dir of Object.keys(PUSH_DIRS)) runs.push(await runHold(task, dir));
  }
  const report = {
    scope: 'Stage C engineering criteria (docs/VALIDATION.md §3): stability and tracking with arm motors disabled. Engineering allowances, NOT evidence of human agreement.',
    protocol: { settle_ms: SETTLE, window_ms: WINDOW, push: { force_N: 5, duration_ms: PUSH, body: 'thirdmc_r', recover_ms: RECOVER }, posture: 'stageCPosture (src/physics/postures.ts)', T2_prescribed_tip_force_N: REST_FORCE_N, E4: 'max |error| over the window; proximal = shoulder, elbow/forearm, wrist; fingers = finger + thumb joints', T2_force: 'time-averaged pad force per digit in [0.3, 1.0] N' },
    sha256: Object.fromEntries(['public/model/arm_scene.xml', 'public/model/hill_muscles.json', 'config/sim.config.ts', 'src/physics/posture.ts', 'src/physics/muscles.ts', 'src/physics/postures.ts', 'tools/stage-c-posture.ts'].map((p) => [p, createHash('sha256').update(fs.readFileSync(p)).digest('hex')])),
    runs: runs.map((r) => ({ ...r, pass: judge(r) })),
    ablations: await ablations(),
  };
  fs.writeFileSync('docs/stageC-posture.json', JSON.stringify(report, null, 2) + '\n');
  for (const r of report.runs) console.log(`${r.task}${r.push ? ' push ' + r.push : ''}: ${Object.entries(r.pass).map(([k, v]) => `${k} ${v ? 'ok' : 'FAIL'}`).join(' ')} | E2 ${Math.max(...r.E2_tip_rms_mm).toFixed(2)} mm, E3 ${Math.max(...r.E3_tip_drift_mm_s).toFixed(2)} mm/s, E4 ${r.E4_proximal_max_deg[1].toFixed(2)}°/${r.E4_finger_max_deg[1].toFixed(2)}°${r.T2_force_N ? `, F ${r.T2_force_N.mean.map((f) => f.toFixed(2)).join('/')} N, dip ${r.T2_max_dip_mm!.toFixed(2)} mm` : ''}${r.initialContacts.length && r.task === 'T1' ? ' | T1 initial contacts: ' + r.initialContacts.join(', ') : ''}`);
}
