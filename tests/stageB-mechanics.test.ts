/**
 * Stage B (docs/VISION.md §4): mechanics that could invalidate the first task.
 *  - muscle parameters equal their documented sources (Holzbaur et al. 2005 Table 1; Jacobson et
 *    al. 1992 for the hand intrinsics), not MyoArm's;
 *  - peak wrist strength consistent with the MoBL calibration (Holzbaur's model reproduced the
 *    measured 11 / 6.5 N·m flexion/extension of Delp et al. 1996; this is calibration consistency,
 *    not independent validation);
 *  - biceps forearm-rotation moment arm in the playing range (Haugstvedt et al. 2001; the wrap SIDE
 *    was confirmed against these data, so partly calibration);
 *  - pronator teres at high pronation: a documented discrepancy (expected failure);
 *  - smooth, length-consistent biceps path over the whole rotation range;
 *  - fibre operating ranges of the elastic-tendon muscles;
 *  - sensitivity report: passive finger coupling under the V1 protocol (docs/VALIDATION.md) with
 *    the uncertain parameters varied — REPORT ONLY, nothing is tuned to it.
 */
import fs from 'node:fs';
import { SIM } from '../config/sim.config';
import { loadArm } from './phase2-skeleton.test';
import { MuscleSystem } from '../src/physics/muscles';
import { fiveFingerPosture } from '../src/physics/postures';
import { Suite, rng } from './harness';

const hill = () => JSON.parse(fs.readFileSync('public/model/hill_muscles.json', 'utf8'));
const DEG = 180 / Math.PI;

/** Haugstvedt 2001 Fig. 3a (biceps), mm, + = supination, read at these pronation angles (±0.5 mm) */
const BIC_DATA: Record<number, number> = { [-90]: 0.7, [-60]: 4, [-30]: 8, 0: 11.5, 30: 12.2, 50: 10.5, 60: 10.0, 70: 10.2, 80: 10.0, 90: 9.2 };

export async function run(): Promise<boolean> {
  const s = new Suite('Stage B — Mechanics');
  const { core, arm } = await loadArm();
  const ms = new MuscleSystem(core, hill());
  const { mj, model: m, data: d } = core;

  // ---------------------------------------------------------------- parameter integrity
  {
    const F = SIM.muscles.muscleForce.v, C = SIM.muscles.compliant.v;
    let bad: string[] = [];
    for (const mu of ms.muscles) {
      const want = F[mu.name];
      const have = mu.kind === 'native' ? m.actuator_gainprm[10 * mu.act + 2] : mu.hill!.p.F0;
      if (want === undefined || Math.abs(have - want) > 1e-9) bad.push(`${mu.name} ${have}≠${want}`);
      if (mu.kind === 'compliant') {
        const [L0, a0] = C[mu.name];
        if (Math.abs(mu.hill!.p.L0 - L0) > 1e-12 || Math.abs(mu.hill!.p.alpha0 - a0) > 1e-12) bad.push(`${mu.name} L0/α`);
      }
    }
    s.check('every muscle uses its documented peak force (and compliant fibre length/pennation)', bad.length ? bad.slice(0, 4).join(', ') : `${ms.muscles.length} muscles`, 'all equal to config (Holzbaur 2005 / Jacobson 1992)', bad.length === 0);
  }

  // ---------------------------------------------------------------- wrist strength (calibration consistency)
  {
    const base = { ...fiveFingerPosture(arm, undefined, 0.05).q, elbow_flexion_r: Math.PI / 2, pro_sup_r: 0 };
    const dof = arm.byName.get('flexion_r')!.dadr;
    let pf = 0, pfAt = 0, pe = 0;
    for (let deg = -60; deg <= 60; deg += 10) {
      arm.teleport({ ...base, flexion_r: deg / DEG }); mj.mj_forward(m, d); ms.updateEffLength();
      let flex = 0, ext = 0;
      ms.muscles.forEach((mu, i) => {
        if (mu.kind !== 'compliant') return;
        const row = ms.momentRow(i), k = row.cols.indexOf(dof); if (k < 0) return;
        const r = -row.vals[k], h = mu.hill!;
        h.a = 1; h.equilibrate(ms.effLength[i]); const Fa = h.F;
        h.a = 0.005; h.equilibrate(ms.effLength[i]); const Fp = h.F;
        if (r > 0) { flex += r * Fa; ext += r * Fp; } else { ext += r * Fa; flex += r * Fp; }
      });
      if (flex > pf) { pf = flex; pfAt = deg; }
      pe = Math.max(pe, -ext);
    }
    ms.equilibrate();
    s.check('peak isometric wrist FLEXION moment vs measured 11 N·m (Delp et al. 1996 via Holzbaur 2005; calibration consistency)', `${pf.toFixed(1)} N·m at ${pfAt}° flexion`, '6.6–15.4 N·m (±40 %), peak at 0–40° flexion', pf >= 6.6 && pf <= 15.4 && pfAt >= 0 && pfAt <= 40);
    s.check('peak isometric wrist EXTENSION moment vs measured 6.5 N·m (same source)', `${pe.toFixed(1)} N·m`, '3.9–9.1 N·m (±40 %)', pe >= 3.9 && pe <= 9.1);
  }

  // ---------------------------------------------------------------- forearm-rotation moment arms
  const maOf = (act: number, dof: number) => { const ra = d.moment_rowadr[act], rn = d.moment_rownnz[act]; for (let q = ra; q < ra + rn; q++) if (d.moment_colind[q] === dof) return d.actuator_moment[q]; return 0; };
  {
    const ps = arm.byName.get('pro_sup_r')!.dadr, act = core.id('actuator', 'BIClong'), ptA = core.id('actuator', 'PT');
    const base = arm.angles();
    const at = (deg: number) => { arm.teleport({ ...base, elbow_flexion_r: Math.PI / 2, pro_sup_r: deg / DEG, flexion_r: 0, deviation_r: 0 }); mj.mj_forward(m, d); };
    let worst = 0, rms = 0; const row: string[] = [];
    for (const [deg, v] of Object.entries(BIC_DATA)) {
      at(Number(deg)); const ma = maOf(act, ps) * 1000;
      rms += (ma - v) ** 2; row.push(`${deg}:${ma.toFixed(1)}`);
      if (Number(deg) >= 50) worst = Math.max(worst, Math.abs(ma - v));
    }
    s.check('biceps supination moment arm at 50–90° pronation vs Haugstvedt 2001 (wrap side partly calibrated on these data)', `max |error| ${worst.toFixed(1)} mm; full range rms ${Math.sqrt(rms / 10).toFixed(1)} mm (${row.join(' ')})`, 'max |error| ≤ 3 mm at 50–90° (engineering allowance)', worst <= 3);
    at(70); const pt70 = maOf(ptA, ps) * 1000;
    s.check('pronator teres still pronates at 70° pronation (Haugstvedt: −2.2 mm)', `${pt70.toFixed(1)} mm`, '< 0 (pronation)', pt70 < 0);
  }
  {
    // smooth, length-consistent biceps path over the whole rotation range, at three elbow angles
    const t = core.id('tendon', 'BIClong_tendon'), act = core.id('actuator', 'BIClong'), ps = arm.byName.get('pro_sup_r')!.dadr;
    const base = arm.angles(), h = 0.25 / DEG;
    let jumpL = 0, inconsist = 0;
    for (const elbow of [30, 90, 120]) {
      let pL = NaN, pR = NaN;
      for (let deg = -90; deg <= 90; deg += 0.25) {
        arm.teleport({ ...base, elbow_flexion_r: elbow / DEG, pro_sup_r: deg / DEG }); mj.mj_forward(m, d);
        const L = d.ten_length[t], r = maOf(act, ps);
        if (pL === pL) { jumpL = Math.max(jumpL, Math.abs(L - pL)); inconsist = Math.max(inconsist, Math.abs((L - pL) / h - 0.5 * (r + pR))); }
        pL = L; pR = r;
      }
    }
    s.check('biceps path smooth over −90…90° rotation at elbow 30/90/120° (no wrap-side jumps)', `max ΔL ${(jumpL * 1000).toFixed(3)} mm per 0.25°`, '≤ 0.2 mm', jumpL <= 2e-4);
    s.check('biceps moment arm = dL/dq (length–moment-arm consistency)', `max |dL/dq − r| ${(inconsist * 1000).toFixed(3)} mm`, '≤ 0.05 mm', inconsist <= 5e-5);
    arm.teleport({ ...base, elbow_flexion_r: Math.PI / 2, pro_sup_r: 0 }); mj.mj_forward(m, d);
    const el = -maOf(act, arm.byName.get('elbow_flexion_r')!.dadr) * 1000;
    s.check('biceps elbow-flexion moment arm at 90° after the wrap (Murray et al. 1995 range; corroboration only, seen data)', `${el.toFixed(1)} mm`, '30–52 mm', el >= 30 && el <= 52);
  }

  // ---------------------------------------------------------------- energy consistency of the custom forces
  {
    // small random motions in random finger/wrist postures: the length change each custom force
    // implies vs the generalised force it applies (power consistency: F·δL = τ·δq)
    const R = rng(7);
    const base = fiveFingerPosture(arm, undefined, 0.03).q;
    const js = arm.joints.filter((j) => /^(mcp[2-5]_flexion|pm[2-5]|md[2-5]|flexion_r|deviation_r)/.test(j.name));
    const hoodIdx = ms.muscles.map((mu, i) => (/^(EDC[2-5]|EIP|EDM)$/.test(mu.name) ? i : -1)).filter((i) => i >= 0);
    const lbIdx = ms.muscles.map((_, i) => (ms.lateralBandLever(i) ? i : -1)).filter((i) => i >= 0);
    const pairs = ms.juncturaePairs;
    const hood: number[] = [], lb: number[] = [], junc: number[] = [];
    const dot = (row: { cols: number[]; vals: number[] }, dq: Map<number, number>) => row.cols.reduce((a, c, k) => a + row.vals[k] * (dq.get(c) ?? 0), 0);
    for (let trial = 0; trial < 40; trial++) {
      const q: Record<string, number> = { ...base };
      for (const j of js) q[j.name] = j.lo + (j.hi - j.lo) * (0.15 + 0.7 * R());
      arm.teleport(q); mj.mj_forward(m, d); ms.updateEffLength();
      const L0 = Float64Array.from(ms.effLength), A0 = Float64Array.from(d.actuator_length), S0 = ms.juncturaeStretch();
      const rows = ms.muscles.map((_, i) => ms.momentRow(i));
      const dq = new Map<number, number>(); const q2 = { ...q };
      for (const j of js) { const v = (R() - 0.5) * 2e-4; dq.set(j.dadr, v); q2[j.name] += v; }
      arm.teleport(q2); mj.mj_forward(m, d); ms.updateEffLength();
      for (const i of hoodIdx) { const dL = ms.effLength[i] - L0[i]; if (Math.abs(dL) > 1e-8) hood.push(Math.abs(dL - dot(rows[i], dq)) / Math.abs(dL)); }
      for (const i of lbIdx) {
        // the intrinsic muscle's own length (MuJoCo) omits the band's DIP excursion: record it relative
        // to the muscle's optimal fibre length over the DIP's full range
        const b = ms.lateralBandLever(i)!, jd = arm.joints.find((j) => j.dadr === b.dip)!;
        const L0f = m.actuator_lengthrange[2 * ms.muscles[i].act + 1] - m.actuator_lengthrange[2 * ms.muscles[i].act]; // excursion envelope
        lb.push((b.r * (jd.hi - jd.lo)) / Math.max(1e-6, L0f));
      }
      const S1 = ms.juncturaeStretch();
      // predicted from the generalised force actually applied: F·(r̄_k on k's finger joints − r̄_4 on EDC4's)
      pairs.forEach((p, k) => { const dS = S1[k] - S0[k]; const pred = ms.juncturaeGradientDot(k, dq); if (Math.abs(dS) > 1e-8) junc.push(Math.abs(dS - pred) / Math.abs(dS)); });
      void rows; void L0; void A0;
    }
    const stat = (a: number[]) => { const srt = [...a].sort((x, y) => x - y); return { mean: a.reduce((x, y) => x + y, 0) / a.length, med: srt[Math.floor(srt.length / 2)], p90: srt[Math.floor(0.9 * srt.length)] }; };
    const H = stat(hood), LB = stat(lb), JU = stat(junc);
    s.check('extensor hood is power-consistent: applied moment arms = ∂L_eff/∂q (Stage B fix)', `|δL_eff − row·δq|/|δL_eff|: mean ${(100 * H.mean).toFixed(3)} %, 90th pct ${(100 * H.p90).toFixed(3)} %`, 'mean ≤ 0.1 %', H.mean <= 1e-3);
    const lbMax = Math.max(...lb);
    s.check('lateral bands: DIP excursion omitted from the intrinsic muscle length (documented approximation; with constant force the band torque does no net work)', `largest omission ${(100 * lbMax).toFixed(1)} % of the muscle's length envelope (full DIP range × lever)`, '≤ 10 % (engineering allowance)', lbMax <= 0.10);
    s.check('juncturae are conservative: applied generalised force = −F·∂s/∂q (Stage B fix)', `mismatch: mean ${(100 * JU.mean).toFixed(3)} %, 90th pct ${(100 * JU.p90).toFixed(3)} %`, 'mean ≤ 0.1 %', JU.mean <= 1e-3);
  }

  // ---------------------------------------------------------------- fibre operating ranges
  {
    const specs: { name: string; L0: number; alpha0: number; Ls: number; Lrange: [number, number] }[] = hill();
    const out: string[] = []; let bad = 0;
    for (const sp of specs) {
      // rigid-tendon estimate of the normalised fibre length at the two ends of the sampled MTU range
      const lf = (L: number) => Math.sqrt(Math.max(0, (L - sp.Ls) ** 2 + (sp.L0 * Math.sin(sp.alpha0)) ** 2)) / sp.L0;
      const lo = lf(sp.Lrange[0]), hi = lf(sp.Lrange[1]);
      if (lo < 0.4 || hi > 1.7) { bad++; out.push(`${sp.name} ${lo.toFixed(2)}–${hi.toFixed(2)}`); }
    }
    s.check('elastic-tendon muscles: fibres stay within 0.4–1.7 L0 over the sampled joint ranges (rigid-tendon estimate)', bad ? out.join(', ') : `all ${specs.length}`, 'none outside', bad === 0);
  }
  core.dispose();

  // ---------------------------------------------------------------- sensitivity: V1 passive coupling (report only)
  {
    const J = SIM.muscles.juncturaeStiffness as { v: number }, J0 = J.v;
    const variants: [string, PassiveOpts][] = [
      ['nominal', {}],
      ['juncturae stiffness ×0.5', { junc: 0.5 }],
      ['juncturae stiffness ×2', { junc: 2 }],
      ['all muscle forces ×0.8', { force: 0.8 }],
      ['all muscle forces ×1.2', { force: 1.2 }],
      ['radial intrinsics: all in RI (none in LU_RB)', { split: 'RI' }],
      ['radial intrinsics: all in LU_RB (none in RI)', { split: 'LU_RB' }],
    ];
    const rows: string[] = [];
    for (const [name, o] of variants) {
      J.v = J0 * (o.junc ?? 1);
      try { const r = await passiveCoupling(o); rows.push(`${name}: II ${r.ii.toFixed(3)} (MCP-only ${r.iiMcp.toFixed(3)}; index MCP ${r.instructed.toFixed(0)}°, non-instructed mean ${r.mean.toFixed(2)}°)`); }
      finally { J.v = J0; }
    }
    s.check('SENSITIVITY (report only, not tuned): V1 passive index coupling, large arc, under parameter variations', rows.join(' | '), 'info; V1 bound 0.80–0.95 is evaluated at Stage D', true);
  }
  return s.print();
}

interface PassiveOpts { junc?: number; force?: number; split?: 'RI' | 'LU_RB' }

/**
 * V1 protocol (docs/VALIDATION.md): arm in a "cast" (servo fixture), index MCP driven 0→80→0° at
 * 20°/s with its PIP/DIP locked straight, all muscles relaxed (no posture controller), the other
 * fingers and the thumb free. II = 1 − mean excursion of the non-instructed joints / mean excursion
 * of the instructed finger's joints.
 */
async function passiveCoupling(o: PassiveOpts = {}): Promise<{ ii: number; iiMcp: number; instructed: number; mean: number }> {
  const { core, arm } = await loadArm();
  const k = o.force ?? 1, m = core.model;
  const specs = hill().map((sp: { name: string; F0: number }) => ({ ...sp, F0: sp.F0 * k }));
  const ms = new MuscleSystem(core, specs);
  // native muscles: scale peak force (MuJoCo reads gainprm[2] and biasprm[2]); radial-side split variants
  for (const mu of ms.muscles) {
    if (mu.kind !== 'native') continue;
    let f = m.actuator_gainprm[10 * mu.act + 2] * k;
    const r = /^(RI|LU_RB)([2-5])$/.exec(mu.name);
    if (r && o.split) {
      const other = ms.muscles.find((x) => x.name === (r[1] === 'RI' ? 'LU_RB' : 'RI') + r[2])!;
      const total = f + m.actuator_gainprm[10 * other.act + 2] * k;
      f = r[1] === o.split ? total : 1e-3 * total; // (a tiny force keeps MuJoCo's muscle well defined)
    }
    m.actuator_gainprm[10 * mu.act + 2] = f; m.actuator_biasprm[10 * mu.act + 2] = f;
  }
  ms.clearManual(); ms.hold.fill(0);
  const free = ['mcp3_flexion_r', 'mcp3_abduction_r', 'pm3_flexion_r', 'md3_flexion', 'mcp4_flexion_r', 'mcp4_abduction_r', 'pm4_flexion', 'md4_flexion_r', 'mcp5_flexion_r', 'mcp5_abduction_r', 'pm5_flexion_r', 'md5_flexion_r', 'cmc_flexion', 'cmc_abduction', 'mp_flexion_r', 'ip_flexion_r', 'cmc4_flexion_r', 'cmc5_flexion_r'];
  const q0: Record<string, number> = { ...arm.angles(), shoulder_elv_r: 0.4, elv_angle_r: 1.2, elbow_flexion_r: 60 / DEG, pro_sup_r: 0, flexion_r: 0, deviation_r: 0, mcp2_flexion_r: 0, mcp2_abduction_r: 0, pm2_flexion_r: 0, md2_flexion_r: 0 };
  arm.teleport(q0); arm.setTargets(q0);
  arm.servoGainScale = 3;
  arm.setServos(true);
  arm.setServoFor(free, false);
  core.step(1500); // settle (relaxed fingers find their passive rest)
  const nonInstr = ['mcp3_flexion_r', 'pm3_flexion_r', 'md3_flexion', 'mcp4_flexion_r', 'pm4_flexion', 'md4_flexion_r', 'mcp5_flexion_r', 'pm5_flexion_r', 'md5_flexion_r', 'mp_flexion_r', 'ip_flexion_r'];
  const instr = ['mcp2_flexion_r', 'pm2_flexion_r', 'md2_flexion_r'];
  const lo: Record<string, number> = {}, hi: Record<string, number> = {};
  const track = () => { const a = arm.angles(); for (const n of [...nonInstr, ...instr]) { lo[n] = Math.min(lo[n] ?? Infinity, a[n]); hi[n] = Math.max(hi[n] ?? -Infinity, a[n]); } };
  const rate = 20 / DEG, dt = core.dt, arc = 80 / DEG;
  for (let t = 0; t <= 2 * arc / rate; t += dt) {
    const u = t * rate, q = u <= arc ? u : 2 * arc - u;
    arm.setTarget('mcp2_flexion_r', q);
    core.step(1); track();
  }
  const exc = (ns: string[]) => ns.reduce((acc, n) => acc + (hi[n] - lo[n]), 0) / ns.length;
  const en = exc(nonInstr), ei = exc(instr), em = hi.mcp2_flexion_r - lo.mcp2_flexion_r;
  core.dispose();
  return { ii: 1 - en / ei, iiMcp: 1 - en / em, instructed: em * DEG, mean: en * DEG };
}

if (process.argv[1]?.endsWith('stageB-mechanics.test.ts')) run().then((ok) => process.exit(ok ? 0 : 1));
