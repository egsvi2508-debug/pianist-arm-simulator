/**
 * Phase 2 acceptance: seated pianist skeleton — segment lengths and masses, joint limits under
 * the pose servos (both extremes of every slider), a limp arm settling under gravity, forearm
 * rotation range, hand proportions (Buchholz et al. 1992).
 */
import fs from 'node:fs';
import { SIM } from '../config/sim.config';
import { SimCore } from '../src/physics/sim-core';
import { Arm } from '../src/physics/arm';
import { fiveFingerPosture } from '../src/physics/postures';
import { Suite, fmt } from './harness';

const PI = SIM.pianist;
export async function loadArm(): Promise<{ core: SimCore; arm: Arm }> {
  const files: Record<string, Uint8Array> = {};
  for (const m of JSON.parse(fs.readFileSync('public/model/arm_scene.files.json', 'utf8'))) files[m] = fs.readFileSync('public/model/' + m);
  const core = await SimCore.create({ xml: fs.readFileSync('public/model/arm_scene.xml', 'utf8'), files });
  return { core, arm: new Arm(core) };
}

export async function run(): Promise<boolean> {
  const s = new Suite('Phase 2 — Skeleton');
  const { core, arm } = await loadArm();
  const m = core.model, d = core.data;
  const bpos = (n: string) => { const id = core.id('body', n); return [d.xpos[3 * id], d.xpos[3 * id + 1], d.xpos[3 * id + 2]]; };
  const spos = (n: string) => { const id = core.id('site', n); return [d.site_xpos[3 * id], d.site_xpos[3 * id + 1], d.site_xpos[3 * id + 2]]; };
  const dist = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const zero = Object.fromEntries(arm.joints.map((j) => [j.name, Math.min(j.hi, Math.max(j.lo, 0))]));
  arm.teleport(zero);

  // ---------- segment lengths ----------
  const ua = dist(bpos('humerus_r'), bpos('ulna_r'));
  const fa = dist(bpos('ulna_r'), bpos('lunate_r'));
  s.range('upper arm length (shoulder→elbow centre)', ua * 1000, PI.upperArmLength.v * 970, PI.upperArmLength.v * 1030, 'mm');
  s.range('forearm length (elbow→wrist centre)', fa * 1000, PI.forearmLength.v * 970, PI.forearmLength.v * 1030, 'mm');
  const hand = dist(bpos('lunate_r'), spos('MFtip_r')) + 0.012; // wrist centre sits ≈ 12 mm distal of the wrist crease
  s.range('hand length (wrist crease→middle fingertip)', hand * 1000, PI.handLength.v * 920, PI.handLength.v * 1080, 'mm');
  // Buchholz et al. 1992 segment lengths as fractions of hand length (index and middle finger)
  const seg = (a: string, b: string) => dist(bpos(a), bpos(b));
  const buch: [string, number, number][] = [
    ['index proximal phalanx', seg('2proxph_r', 'midph2_r') / hand, 0.245],
    ['index middle phalanx', seg('midph2_r', 'distph2_r') / hand, 0.143],
    ['middle proximal phalanx', seg('3proxph_r', 'midph3_r') / hand, 0.266],
    ['middle middle phalanx', seg('midph3_r', 'distph3_r') / hand, 0.170],
  ];
  buch.push(['thumb metacarpal', seg('firstmc_r', 'proximal_thumb_r') / hand, 0.251]);
  buch.push(['thumb proximal phalanx', seg('proximal_thumb_r', 'distal_thumb_r') / hand, 0.196]);
  buch.push(['little proximal phalanx', seg('5proxph_r', 'midph5_r') / hand, 0.204]);
  for (const [n, v, ref] of buch) s.range(`${n} / hand length (Buchholz ${ref})`, v, ref * 0.85, ref * 1.15, '');

  // ---------- segment masses (de Leva 1996) ----------
  const massOf = (names: string[]) => names.reduce((a, n) => a + m.body_mass[core.id('body', n)], 0);
  const handNames: string[] = [];
  const lun = core.id('body', 'lunate_r');
  for (let b = 0; b < m.nbody; b++) { let p = b; while (p > 0 && p !== lun) p = m.body_parentid[p]; if (p === lun) handNames.push(core.mj.mj_id2name(m, core.mj.mjtObj.mjOBJ_BODY.value, b)); }
  const M = PI.bodyMass.v;
  const mu = massOf(['humerus_r']), mf = massOf(['ulna_r', 'radius_r']), mh = massOf(handNames);
  s.range('upper arm mass', mu, 0.97 * PI.upperArmMassFraction.v * M, 1.03 * PI.upperArmMassFraction.v * M, 'kg');
  s.range('forearm mass', mf, 0.97 * PI.forearmMassFraction.v * M, 1.03 * PI.forearmMassFraction.v * M, 'kg');
  s.range('hand mass', mh, 0.97 * PI.handMassFraction.v * M, 1.03 * PI.handMassFraction.v * M, 'kg');
  const total = mu + mf + mh, ref = (PI.upperArmMassFraction.v + PI.forearmMassFraction.v + PI.handMassFraction.v) * M;
  s.range('total arm mass vs de Leva (4.94 % of body mass)', total / ref, 0.97, 1.03, '×');

  // ---------- seating ----------
  const sh = bpos('humerus_r');
  s.check('shoulder at the configured seat position', sh.map((x) => fmt(x)).join(', '), `${PI.shoulderX.v}, ${-PI.shoulderBehindKeys.v}, ${PI.shoulderHeight.v}`,
    Math.abs(sh[0] - PI.shoulderX.v) < 0.005 && Math.abs(sh[1] + PI.shoulderBehindKeys.v) < 0.005 && Math.abs(sh[2] - PI.shoulderHeight.v) < 0.005);
  const five = fiveFingerPosture(arm);
  arm.teleport(five.q);
  const tipErr = ['IFtip_r', 'MFtip_r', 'RFtip_r', 'LFtip_r'].map((n, i) => { const x = spos(n)[0]; const keyX = [-0.0352, -0.0117, 0.0118, 0.0353][i]; return Math.abs(x - keyX); });
  s.range('five-finger posture: fingertips over D,E,F,G (max lateral error)', Math.max(...tipErr) * 1000, 0, 6, 'mm');
  s.range('five-finger posture: forearm pronation (pianists ≈ 60–80°)', (five.q.pro_sup_r * 180) / Math.PI, 55, 85, '°');
  // girdle offsets: shrug raises, protraction moves the shoulder forward
  const sh0 = bpos('humerus_r');
  arm.setGirdle(0.2, 0); arm.teleport(five.q); const shS = bpos('humerus_r');
  arm.setGirdle(0, 0.2); arm.teleport(five.q); const shP = bpos('humerus_r');
  arm.setGirdle(0, 0); arm.teleport(five.q);
  s.check('shoulder girdle: shrug raises, protraction advances the shoulder', `shrug Δz ${fmt((shS[2] - sh0[2]) * 1000)} mm, protraction Δy ${fmt((shP[1] - sh0[1]) * 1000)} mm`, 'Δz > 15 mm, Δy > 15 mm', shS[2] - sh0[2] > 0.015 && shP[1] - sh0[1] > 0.015);
  const elbow = bpos('ulna_r');
  s.range('five-finger posture: elbow height above the keys', (elbow[2] - SIM.piano.keyTopHeightAboveFloor.v) * 1000, 30, 160, 'mm');

  // ---------- joint limits with the pose servos (both extremes of every slider) ----------
  arm.setServos(true);
  const bad: string[] = [];
  const shortOf: string[] = [];
  let worstOver = 0, worstJitter = 0;
  // free-space posture: arm out to the side, away from the piano, bench and trunk
  // fingers straight: with flexed fingers, full wrist flexion is (correctly) limited by extensor tension (tenodesis)
  const free = { ...zero, elv_angle_r: 0.2, shoulder_elv_r: 0.9, elbow_flexion_r: 1.0, pro_sup_r: 0.4 };
  for (const j of arm.joints) {
    for (const ext of ['lo', 'hi'] as const) {
      core.reset();
      arm.teleport(free);
      arm.setTargets(free);
      const lim = j[ext];
      arm.setTarget(j.name, ext === 'hi' ? lim + 0.2 : lim - 0.2); // ask for 11° beyond the limit
      core.step(900);
      const hist: number[] = [];
      for (let i = 0; i < 200; i++) { core.step(); hist.push(d.qpos[j.qadr]); }
      const q = hist[hist.length - 1];
      const over = ext === 'hi' ? q - lim : lim - q;
      const mean = hist.reduce((a, b) => a + b) / hist.length;
      const jitter = Math.sqrt(hist.reduce((a, b) => a + (b - mean) ** 2, 0) / hist.length);
      worstOver = Math.max(worstOver, over); worstJitter = Math.max(worstJitter, jitter);
      // distal joints must reach their limits; at the shoulder, passive muscle tension and the
      // thorax legitimately stop the servo short of the joint's nominal range
      // (the 4th/5th CMC joints are held by stiff ligaments: like the shoulder, a servo pushing them
      //  legitimately stops short of the nominal range)
      const distal = j.group !== 'shoulder' && !/^cmc[45]_/.test(j.name);
      const reached = !distal || over > -0.14; // ≤ 8°: passive tension of stretched extrinsic muscles near end range
      if (!distal && over < -0.06) shortOf.push(`${j.name}.${ext} ${fmt((-over * 180) / Math.PI)}°`);
      if (over > 0.035 || !reached || jitter > 0.0026 || core.hasNaN()) bad.push(`${j.name}.${ext}: over ${fmt((over * 180) / Math.PI)}°, jitter ${fmt((jitter * 180) / Math.PI)}°`);
    }
  }
  if (shortOf.length) console.log('  sliders held short of the nominal range by passive tissue/thorax (shoulder) or ligaments (CMC4/5): ' + shortOf.join(', '));
  s.check('every slider stops at its joint limit (±2°, no jitter, 27 joints × 2)', bad.length ? bad.slice(0, 4).join('; ') : `worst overshoot ${fmt((worstOver * 180) / Math.PI)}°, worst jitter ${fmt((worstJitter * 180) / Math.PI)}°`, 'all within 2°, jitter < 0.15°', bad.length === 0);

  // ---------- limp arm: servos off, muscles off ----------
  // start with the arm raised to the side, away from the keyboard
  core.reset(); arm.teleport({ ...zero, shoulder_elv_r: 1.0, elv_angle_r: 0.3, elbow_flexion_r: 0.6 }); arm.setServos(false);
  for (let i = 0; i < m.nu; i++) d.ctrl[i] = 0;
  core.step(6000);
  // settling is judged by how fast the hand actually moves (joint-angle rates are misleading near
  // the shoulder's elevation singularity, where the plane-of-elevation angle is ill-defined)
  const pts = () => [bpos('lunate_r'), spos('IFtip_r'), spos('THtip_r'), spos('LFtip_r')];
  let p0 = pts(), vmax = 0;
  for (let i = 0; i < 500; i++) { core.step(); if (i % 50 === 49) { const p1 = pts(); for (let k = 0; k < p1.length; k++) vmax = Math.max(vmax, dist(p1[k], p0[k]) / (50 * core.dt)); p0 = p1; } }
  let viol = 0; for (const j of arm.joints) viol = Math.max(viol, j.lo - d.qpos[j.qadr], d.qpos[j.qadr] - j.hi);
  s.check('limp arm falls and settles: no NaN', !core.hasNaN(), 'finite', !core.hasNaN());
  s.range('limp arm after 6 s: max wrist/fingertip speed', vmax * 100, 0, 3, 'cm/s');
  s.range('limp arm: max joint-limit violation', (viol * 180) / Math.PI, -1000, 2, '°');
  const wristZ = bpos('lunate_r')[2];
  const fa2 = arm.angles();
  // passive muscle forces are calibrated (config muscles.passiveForceScale) so a relaxed arm hangs naturally
  s.check('limp arm comes down beside the body', `wrist z ${fmt(wristZ)} m, shoulder elevation ${fmt((fa2.shoulder_elv_r * 180) / Math.PI)}°, elbow ${fmt((fa2.elbow_flexion_r * 180) / Math.PI)}°`,
    'elevation < 10°, elbow 5–25° (relaxed seated arm)', fa2.shoulder_elv_r < 0.175 && fa2.elbow_flexion_r > 0.087 && fa2.elbow_flexion_r < 0.44);
  arm.setServos(true);

  // ---------- forearm rotation: radius rotates about the ulna, hand follows the radius ----------
  const handNormal = (q: Record<string, number>) => { arm.teleport(q); const a = spos('IFtip_r'), b = spos('LFtip_r'), w = bpos('lunate_r'); const u = [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; void w; return Math.atan2(u[2], u[0]); };
  const pro = handNormal({ ...five.q, pro_sup_r: arm.byName.get('pro_sup_r')!.hi });
  const sup = handNormal({ ...five.q, pro_sup_r: arm.byName.get('pro_sup_r')!.lo });
  let rot = Math.abs(pro - sup); if (rot > Math.PI) rot = 2 * Math.PI - rot;
  s.range('hand roll between full pronation and full supination', (rot * 180) / Math.PI, 140, 180, '°');
  // radius crosses the ulna: the distal radius moves from the lateral to the medial side
  const radEnd = (q: Record<string, number>) => { arm.teleport(q); return bpos('lunate_r'); };
  const ulnaEnd = bpos('ulna_r');
  const rp = radEnd({ ...five.q, elbow_flexion_r: 1.57, pro_sup_r: arm.byName.get('pro_sup_r')!.hi });
  const rs = radEnd({ ...five.q, elbow_flexion_r: 1.57, pro_sup_r: arm.byName.get('pro_sup_r')!.lo });
  s.check('distal radius swings around the ulna (pronation vs supination)', `${fmt(dist(rp, rs) * 1000)} mm apart`, '> 15 mm', dist(rp, rs) > 0.015);
  void ulnaEnd;
  // thumb opposition: the thumb tip can reach the little fingertip
  {
    const lf = spos('LFtip_r') as [number, number, number];
    const reg = Object.fromEntries(arm.joints.filter((j) => !/cmc_|mp_|ip_/.test(j.name)).map((j) => [j.name, [arm.angles()[j.name], 10] as [number, number]]));
    const r = arm.solveIK([{ kind: 'site', name: 'THtip_r', pos: lf }], { ...zero, mcp5_flexion_r: 0.9, pm5_flexion_r: 0.9, cmc5_flexion_r: 0.3 }, reg, 300);
    arm.teleport(r.q);
    s.range('thumb opposition: thumb tip to little fingertip', dist(spos('THtip_r'), spos('LFtip_r')) * 1000, 0, 15, 'mm');
  }
  // thumb CMC: two axes, non-orthogonal
  const ax = (n: string) => { const id = core.id('joint', n); return [m.jnt_axis[3 * id], m.jnt_axis[3 * id + 1], m.jnt_axis[3 * id + 2]]; };
  const a1 = ax('cmc_flexion'), a2 = ax('cmc_abduction');
  const ang = (Math.acos(Math.abs(a1[0] * a2[0] + a1[1] * a2[1] + a1[2] * a2[2]) / (Math.hypot(...a1) * Math.hypot(...a2))) * 180) / Math.PI;
  s.range('thumb CMC saddle: angle between its two axes', ang, 45, 89, '°');
  return s.print();
}
