/**
 * Stage C gate (docs/VISION.md §4; criteria declared in docs/VALIDATION.md §3, tasks in §2): hovering
 * (T1) and supported (T2) holds of the C–G posture with every arm joint motor disabled for the whole
 * run, against the engineering criteria E1–E7. These are engineering allowances, not evidence of
 * human agreement. Each check names the criterion; the measured numbers are printed.
 */
import { runHold, judge, PUSH_DIRS, REST_FORCE_N, type HoldResult } from '../tools/stage-c-posture';
import { Suite } from './harness';

const f = (x: number, n = 2) => x.toFixed(n);

export async function run(): Promise<boolean> {
  const s = new Suite('Stage C — muscle-only posture (engineering criteria, not human validation)');
  for (const task of ['T1', 'T2'] as const) {
    const base = await runHold(task);
    const p = judge(base);
    const label = task === 'T1' ? 'T1 hover (pads 10 mm above their keys)' : `T2 resting (pads on their keys, target ${REST_FORCE_N} N each)`;
    if (task === 'T1') s.check(`${label}: target posture collision-free (no contact at t = 0)`, base.initialContacts.length ? base.initialContacts.join(', ') : 'none', 'none', base.initialContacts.length === 0);
    else {
      // every contact is a fingertip pad on the key of its own digit, and every digit touches
      const own = ['distal_thumb_coll(_2)?_r/keyhead_60', 'distph2_coll(_2)?_r/keyhead_62', 'distph3_coll(_2)?_r/keyhead_64', 'distph4_coll(_2)?_r/keyhead_65', '5distph_coll(_2)?_r/keyhead_67'].map((x) => new RegExp(`^${x} `));
      const allOwn = base.initialContacts.every((c) => own.some((re) => re.test(c))), everyDigit = own.every((re) => base.initialContacts.some((c) => re.test(c)));
      s.check(`${label}: at t = 0 each of the five fingertip pads touches its own white key, nothing else touches`, base.initialContacts.join(', '), 'all five digit/key pairs C4/D4/E4/F4/G4, no other contact', allOwn && everyDigit);
    }
    s.check(`${label}, E1: arm joint motors off (flag 0 and torque exactly 0) at every sample`, `${base.E1_motor_samples_on_or_nonzero} offending samples`, '0', p.E1);
    s.check(`${label}, E2: fingertip RMS position error, every tip`, base.E2_tip_rms_mm.map((x) => f(x)).join(' / ') + ' mm', '≤ 3 mm', p.E2);
    s.check(`${label}, E3: fingertip drift (linear trend), every tip`, base.E3_tip_drift_mm_s.map((x) => f(x)).join(' / ') + ' mm/s', '≤ 1 mm/s', p.E3);
    s.check(`${label}, E4: max joint error, proximal / fingers`, `${base.E4_proximal_max_deg[0]} ${f(base.E4_proximal_max_deg[1])}° / ${base.E4_finger_max_deg[0]} ${f(base.E4_finger_max_deg[1])}°`, '≤ 2° / ≤ 5°', p.E4);
    s.check(`${label}, E5: no muscle at full excitation for > 5 % of the window`, base.E5_saturated.length ? base.E5_saturated.map((x) => `${x.muscle} ${f(100 * x.fraction, 1)} %`).join(', ') : 'none saturated', '≤ 5 % each', p.E5);
    s.check(`${label}, E6: torque-balance residual RMS, worst joint`, `${base.E6_residual_rms_Nm[0]} ${base.E6_residual_rms_Nm[1].toExponential(1)} N·m`, '≤ 1e-3 N·m', p.E6);
    if (task === 'T2') {
      const F = base.T2_force_N!;
      s.check(`${label}: mean contact force per finger (min–max)`, F.mean.map((x, k) => `${f(x)} (${f(F.min[k])}–${f(F.max[k])})`).join(' / ') + ' N', '0.3–1.0 N each', p.T2_force!);
      s.check(`${label}: no key beyond 1 mm of dip`, `max ${f(base.T2_max_dip_mm!)} mm`, '≤ 1 mm', p.T2_dip!);
    }
    // E7: the same criteria 0.5 s after a 5 N, 50 ms push on the hand, in each of 6 directions
    const pushed: HoldResult[] = [];
    for (const dir of Object.keys(PUSH_DIRS)) pushed.push(await runHold(task, dir));
    const fails = pushed.flatMap((r) => Object.entries(judge(r)).filter(([, ok]) => !ok).map(([k]) => `${r.push}:${k}`));
    const worstE2 = Math.max(...pushed.map((r) => Math.max(...r.E2_tip_rms_mm))), worstE3 = Math.max(...pushed.map((r) => Math.max(...r.E3_tip_drift_mm_s)));
    const worstProx = Math.max(...pushed.map((r) => r.E4_proximal_max_deg[1])), worstFing = Math.max(...pushed.map((r) => r.E4_finger_max_deg[1]));
    s.check(`${task}, E7: criteria still met 0.5 s after a 5 N, 50 ms push on the hand (±x ±y ±z)`, fails.length ? `failed: ${fails.join(', ')}` : `all 6 directions; worst E2 ${f(worstE2)} mm, E3 ${f(worstE3)} mm/s, E4 ${f(worstProx)}°/${f(worstFing)}°`, 'every criterion, every direction', fails.length === 0);
  }
  return s.print();
}

if (process.argv[1]?.endsWith('stageC-posture.test.ts')) run().then((ok) => process.exit(ok ? 0 : 1));
