/**
 * Phase 3 acceptance: muscles. Hill-model curves and activation dynamics, functional anatomy (the
 * direction of every key muscle's action from its simulated path), dynamic functional tests
 * (biceps, claw, intrinsic plus, shared FDP belly, juncturae), moment arms vs. An 1983 / Murray 1995,
 * the relaxed-hand cascade and tenodesis, the hold-posture tool, determinism and a 60 s
 * random-activation stress test.
 */
import fs from 'node:fs';
import { SIM } from '../config/sim.config';
import { loadArm } from './phase2-skeleton.test';
import { MuscleSystem, type HillSpecJson } from '../src/physics/muscles';
import { HoldPosture } from '../src/physics/posture';
import { HillMuscle, fL, fV, fT } from '../src/physics/hill';
import { fiveFingerPosture } from '../src/physics/postures';
import { measureAll } from '../tools/moment-arms';
import { Suite, rng } from './harness';

const DEG = 180 / Math.PI;
const hillSpecs = (): HillSpecJson[] => JSON.parse(fs.readFileSync('public/model/hill_muscles.json', 'utf8'));

/** A fresh simulation: arm on the five-finger posture 3 cm above the keys, held by the muscles. */
async function scenario(opts: { hold?: boolean; lift?: number; override?: Record<string, number> } = {}) {
  const { core, arm } = await loadArm();
  const ms = new MuscleSystem(core, hillSpecs());
  const hp = new HoldPosture(core, arm, ms);
  const q = { ...fiveFingerPosture(arm, undefined, opts.lift ?? 0.03).q, ...(opts.override ?? {}) };
  arm.teleport(q); arm.setTargets(q);
  if (opts.hold === false) arm.setServos(true);
  else { arm.setServos(false); hp.setTarget(q); hp.prime(); }
  const ang = () => arm.angles();
  return { core, arm, ms, hp, q, ang };
}
const fingerJ = (dg: number) => [`mcp${dg}_flexion_r`, `mcp${dg}_abduction_r`, dg === 4 ? 'pm4_flexion' : `pm${dg}_flexion_r`, dg === 3 ? 'md3_flexion' : `md${dg}_flexion_r`];
const pip = (dg: number) => (dg === 4 ? 'pm4_flexion' : `pm${dg}_flexion_r`);

export async function run(): Promise<boolean> {
  const s = new Suite('Phase 3 — Muscles');

  // ---------------------------------------------------------------- Hill model
  s.range('active force–length peak fL(1)', fL(1), 0.999, 1.001);
  s.range('fL at 0.6·L0 (ascending limb)', fL(0.6), 0.2, 0.8);
  s.range('force–velocity at v_max (shortening)', fV(-1), -1e-9, 1e-9);
  s.range('force–velocity, slow lengthening ṽ=0.5 (eccentric > isometric)', fV(0.5), 1.4, 1.8);
  s.range('tendon force at reference strain ε0 (Thelen 2003)', fT(SIM.muscles.tendonStrainAtFmax.v), 0.97, 1.03);
  {
    const h = new HillMuscle({ name: 't', F0: 100, L0: 0.06, alpha0: 0.1, Ls: 0.25 });
    h.a = 0.01; let t63 = 0;
    for (let k = 1; k <= 200; k++) { h.step(0.001, 1, 0.31); if (!t63 && h.a >= 0.01 + 0.63 * 0.99) t63 = k; }
    let t37 = 0;
    for (let k = 1; k <= 400; k++) { h.step(0.001, 0, 0.31); if (!t37 && h.a <= 0.37) t37 = k; }
    // τ = τ_act·(0.5 + 1.5a): 5 ms at a ≈ 0 rising to 20 ms → 63 % in ≈ 8–12 ms for τ_act = 10 ms
    s.range(`activation rise time to 63 % (excitation step 0→1), τ_act = ${SIM.muscles.activationTime.v * 1000} ms`, t63, 7, 13, 'ms');
    // Thelen 2003: τ = τ_deact/(0.5 + 1.5a) → 20 ms at a = 1 rising to 80 ms as a → 0; with
    // τ_deact = 40 ms the fall from 1 to 0.37 takes ≈ 25–32 ms
    s.range(`deactivation time to 37 % (1→0), τ_deact = ${SIM.muscles.deactivationTime.v * 1000} ms`, t37, 24, 34, 'ms');
    s.check('deactivation slower than activation', `${t37} > ${t63} ms`, 'true', t37 > t63);
    // isometric equilibrium at full activation: tendon strain near ε0·fT⁻¹(F/F0)
    const h2 = new HillMuscle({ name: 't2', F0: 100, L0: 0.06, alpha0: 0.1, Ls: 0.25 });
    h2.a = 1; h2.equilibrate(0.25 + 0.06 * Math.cos(0.1) + 0.25 * 0.03);
    const strain = (0.25 + 0.06 * Math.cos(0.1) + 0.25 * 0.03 - h2.lM * Math.cos(h2.pennation(h2.lM)) - 0.25) / 0.25;
    s.range('elastic tendon: strain when the fibre carries ≈ F0', strain * 100, 2, 4.5, '%');
  }

  // ---------------------------------------------------------------- functional anatomy (static)
  {
    const { core, arm, ms } = await scenario({ hold: false });
    const d = core.data, m = core.model;
    // moment (mm) muscle → joint at the CURRENT posture, + = positive joint direction
    const mom = (mu: string, j: string) => {
      const i = ms.muscles.findIndex((x) => x.name === mu);
      const r = ms.momentRow(i); const k = r.cols.indexOf(m.jnt_dofadr[core.id('joint', j)]);
      return k >= 0 ? -r.vals[k] * 1000 : 0;
    };
    const at = (q: Record<string, number>) => { arm.teleport(q); core.mj.mj_forward(m, d); };
    const base = arm.angles();
    // (40° pronation: in this MoBL-derived model the biceps/pronator-teres rotation moment arms fade
    //  to zero near 70° pronation and reverse beyond — a wrapping artefact noted in STATUS.md)
    at({ ...base, elbow_flexion_r: 1.57, pro_sup_r: 0.7 });
    s.check('biceps (long) flexes the elbow', `${mom('BIClong', 'elbow_flexion_r').toFixed(1)} mm`, '> 0', mom('BIClong', 'elbow_flexion_r') > 0);
    s.check('biceps supinates the (40°) pronated forearm', `${mom('BIClong', 'pro_sup_r').toFixed(1)} mm`, '< −2 (supination)', mom('BIClong', 'pro_sup_r') < -2);
    s.check('brachialis flexes the elbow', `${mom('BRA', 'elbow_flexion_r').toFixed(1)} mm`, '> 10', mom('BRA', 'elbow_flexion_r') > 10);
    s.check('brachialis has no forearm-rotation action', `${mom('BRA', 'pro_sup_r').toFixed(2)} mm`, '|·| < 0.5', Math.abs(mom('BRA', 'pro_sup_r')) < 0.5);
    s.check('triceps (long) extends the elbow', `${mom('TRIlong', 'elbow_flexion_r').toFixed(1)} mm`, '< −10', mom('TRIlong', 'elbow_flexion_r') < -10);
    s.check('pronator teres pronates and flexes', `${mom('PT', 'pro_sup_r').toFixed(1)} / ${mom('PT', 'elbow_flexion_r').toFixed(1)} mm`, '> 0 / > 0', mom('PT', 'pro_sup_r') > 0 && mom('PT', 'elbow_flexion_r') > 0);
    s.check('pronator quadratus pronates, no elbow action', `${mom('PQ', 'pro_sup_r').toFixed(1)} / ${mom('PQ', 'elbow_flexion_r').toFixed(2)} mm`, '> 0 / ≈ 0', mom('PQ', 'pro_sup_r') > 0 && Math.abs(mom('PQ', 'elbow_flexion_r')) < 0.5);
    s.check('supinator supinates', `${mom('SUP', 'pro_sup_r').toFixed(1)} mm`, '< 0', mom('SUP', 'pro_sup_r') < 0);
    at({ ...base, elbow_flexion_r: 1.57, pro_sup_r: 1.2 });
    const brdPro = mom('BRD', 'pro_sup_r');
    at({ ...base, elbow_flexion_r: 1.57, pro_sup_r: -1.2 });
    const brdSup = mom('BRD', 'pro_sup_r');
    s.check('brachioradialis rotates toward mid-position (supinates when pronated, pronates when supinated)', `${brdPro.toFixed(1)} / ${brdSup.toFixed(1)} mm`, '< 0 / > 0', brdPro < 0 && brdSup > 0);
    s.check('brachioradialis flexes the elbow', `${mom('BRD', 'elbow_flexion_r').toFixed(1)} mm`, '> 30', mom('BRD', 'elbow_flexion_r') > 30);
    at(base);
    s.check('FCR/FCU flex the wrist, ECRB/ECU extend it', [mom('FCR', 'flexion_r'), mom('FCU', 'flexion_r'), mom('ECRB', 'flexion_r'), mom('ECU', 'flexion_r')].map((x) => x.toFixed(1)).join(' / '), '+ / + / − / −',
      mom('FCR', 'flexion_r') > 0 && mom('FCU', 'flexion_r') > 0 && mom('ECRB', 'flexion_r') < 0 && mom('ECU', 'flexion_r') < 0);
    const ulnar = Math.sign(mom('ECU', 'deviation_r'));
    s.check('ECU and FCU deviate the wrist the same way (ulnar), ECRL/FCR the other (radial)', [mom('ECU', 'deviation_r'), mom('FCU', 'deviation_r'), mom('ECRL', 'deviation_r'), mom('FCR', 'deviation_r')].map((x) => x.toFixed(1)).join(' / '), 'ECU·FCU same sign, ECRL·FCR opposite',
      Math.sign(mom('FCU', 'deviation_r')) === ulnar && Math.sign(mom('ECRL', 'deviation_r')) === -ulnar && Math.sign(mom('FCR', 'deviation_r')) === -ulnar);
    for (const dg of [2, 5]) {
      const [mcp, , pp, dp] = fingerJ(dg);
      s.check(`FDP${dg} flexes MCP, PIP and DIP`, [mom(`FDP${dg}`, mcp), mom(`FDP${dg}`, pp), mom(`FDP${dg}`, dp)].map((x) => x.toFixed(1)).join(' / '), 'all > 0', mom(`FDP${dg}`, mcp) > 0 && mom(`FDP${dg}`, pp) > 0 && mom(`FDP${dg}`, dp) > 0);
      s.check(`FDS${dg} flexes MCP and PIP but not the DIP`, [mom(`FDS${dg}`, mcp), mom(`FDS${dg}`, pp), mom(`FDS${dg}`, dp)].map((x) => x.toFixed(1)).join(' / '), '> 0 / > 0 / 0', mom(`FDS${dg}`, mcp) > 0 && mom(`FDS${dg}`, pp) > 0 && mom(`FDS${dg}`, dp) === 0);
      const ex = dg === 5 ? 'EDM' : `EDC${dg}`;
      s.check(`${ex} extends the MCP (and, through the hood, PIP and DIP)`, [mom(ex, mcp), mom(ex, pp), mom(ex, dp)].map((x) => x.toFixed(1)).join(' / '), 'all < 0, MCP largest', mom(ex, mcp) < 0 && mom(ex, pp) < 0 && mom(ex, dp) < 0 && Math.abs(mom(ex, mcp)) > Math.abs(mom(ex, pp)));
      s.check(`lumbrical ${dg}: MCP flexion + PIP extension (intrinsic plus)`, [mom(`LU_RB${dg}`, mcp), mom(`LU_RB${dg}`, pp)].map((x) => x.toFixed(1)).join(' / '), '> 0 / < 0', mom(`LU_RB${dg}`, mcp) > 0 && mom(`LU_RB${dg}`, pp) < 0);
    }
    s.check('radial vs ulnar interosseous of finger 3 abduct in opposite directions', `${mom('RI3', 'mcp3_abduction_r').toFixed(1)} / ${mom('UI_UB3', 'mcp3_abduction_r').toFixed(1)} mm`, 'opposite signs', Math.sign(mom('RI3', 'mcp3_abduction_r')) === -Math.sign(mom('UI_UB3', 'mcp3_abduction_r')) && mom('RI3', 'mcp3_abduction_r') !== 0);
    s.check('FPL flexes and EPL extends the thumb IP (IP + = extension in this model)', `${mom('FPL', 'ip_flexion_r').toFixed(1)} / ${mom('EPL', 'ip_flexion_r').toFixed(1)} mm`, '< 0 / > 0', mom('FPL', 'ip_flexion_r') < 0 && mom('EPL', 'ip_flexion_r') > 0);
    s.check('opponens pollicis acts on the thumb CMC only', `${mom('OP', 'cmc_flexion').toFixed(1)} mm (MP ${mom('OP', 'mp_flexion_r').toFixed(1)})`, 'CMC ≠ 0, MP 0', mom('OP', 'cmc_flexion') !== 0 && mom('OP', 'mp_flexion_r') === 0);
    core.dispose();
    s.check('muscles in the model', ms.muscles.length, '63 (39 MyoArm/MoBL + MyoHand)', ms.muscles.length === 63);
    s.check('elastic-tendon (Hill, compliant) muscles', ms.muscles.filter((x) => x.kind === 'compliant').length, `${Object.keys(SIM.muscles.compliant.v).length} (wrist + extrinsic finger + thumb)`, ms.muscles.filter((x) => x.kind === 'compliant').length === Object.keys(SIM.muscles.compliant.v).length);
  }

  // ---------------------------------------------------------------- dynamic functional tests
  const drive = async (exc: Record<string, number>, release: string[], sec = 0.6, override?: Record<string, number>) => {
    const sc = await scenario({ override });
    sc.core.step(300);
    const a0 = sc.ang();
    for (const [k, v] of Object.entries(exc)) sc.ms.setManual(k, v);
    sc.hp.setReleased(release);
    sc.core.step(Math.round(sec / sc.core.dt));
    return { ...sc, a0, a1: sc.ang() };
  };
  {
    // the biceps' two actions, each with only that joint released (from 40° pronation: near full
    // pronation this MoBL-derived forearm loses the biceps' supination moment arm — documented).
    // With both released, supination leads (the forearm's rotational inertia is ~50× smaller than the
    // elbow's) and the elbow follows after ≈ 0.15 s: reported below for information.
    const bic = { BIClong: 0.2, BICshort: 0.2 };
    const lim = (r: Awaited<ReturnType<typeof drive>>, j: string) => { const jj = r.arm.joints.find((x) => x.name === j)!; return Math.abs(r.a1[j] - jj.lo) < 0.05 || Math.abs(r.a1[j] - jj.hi) < 0.05; };
    // (0.1 s: a direction test. With the documented biceps forces (Holzbaur 2005; Stage B) 20 % drives
    //  the free elbow to its flexion stop within 0.3 s, the window used with MyoArm's weaker biceps.)
    const e = await drive(bic, ['elbow_flexion_r'], 0.1, { pro_sup_r: 0.7 });
    const eEl = (e.a1.elbow_flexion_r - e.a0.elbow_flexion_r) * DEG, eLim = lim(e, 'elbow_flexion_r');
    e.core.dispose();
    s.check('biceps 20 % for 0.1 s (elbow released): elbow flexes, not to its limit', `Δflex ${eEl.toFixed(1)}°${eLim ? ' (AT LIMIT)' : ''}`, 'Δflex > 2°', eEl > 2 && !eLim);
    const p = await drive(bic, ['pro_sup_r'], 0.06, { pro_sup_r: 0.7 });
    const pPs = (p.a1.pro_sup_r - p.a0.pro_sup_r) * DEG, pLim = lim(p, 'pro_sup_r');
    p.core.dispose();
    s.check('biceps 20 % for 0.06 s (forearm rotation released, from 40° pronation): forearm supinates, not to its limit', `Δpro ${pPs.toFixed(1)}°${pLim ? ' (AT LIMIT)' : ''}`, 'Δpro < −5°', pPs < -5 && !pLim);
    const b2 = await drive(bic, ['elbow_flexion_r', 'pro_sup_r'], 0.25, { pro_sup_r: 0.7 });
    s.check('  … both released for 0.25 s (supination leads, the elbow follows)', `Δflex ${((b2.a1.elbow_flexion_r - b2.a0.elbow_flexion_r) * DEG).toFixed(1)}°, Δpro ${((b2.a1.pro_sup_r - b2.a0.pro_sup_r) * DEG).toFixed(1)}°`, 'info', true);
    b2.core.dispose();
  }
  {
    // forearm rotation stays held: with it free, gravity alone would roll the hand
    const r = await drive({ BRA: 0.35 }, ['elbow_flexion_r']);
    const dEl = (r.a1.elbow_flexion_r - r.a0.elbow_flexion_r) * DEG, dPs = (r.a1.pro_sup_r - r.a0.pro_sup_r) * DEG;
    r.core.dispose();
    s.check('brachialis 35 % (elbow released, forearm rotation held): elbow flexes, forearm rotation ≈ unchanged', `Δflex ${dEl.toFixed(1)}°, Δpro ${dPs.toFixed(1)}°`, 'Δflex > 5°, |Δpro| < 5°', dEl > 5 && Math.abs(dPs) < 5);
  }
  {
    // FDP2 has 4× the peak force of EDC2 (197 vs 49 N): extensor-dominant tone
    const r = await drive({ EDC2: 0.6, FDP2: 0.05 }, fingerJ(2));
    const dM = (r.a1.mcp2_flexion_r - r.a0.mcp2_flexion_r) * DEG, dP = (r.a1[pip(2)] - r.a0[pip(2)]) * DEG;
    r.core.dispose();
    s.check('claw (EDC2 60 % + FDP2 5 %, no intrinsics): MCP extends, PIP flexes', `ΔMCP ${dM.toFixed(1)}°, ΔPIP ${dP.toFixed(1)}°`, 'ΔMCP < −10°, ΔPIP > 5°', dM < -10 && dP > 5);
  }
  {
    const r = await drive({ LU_RB2: 0.6, RI2: 0.3 }, fingerJ(2));
    const dM = (r.a1.mcp2_flexion_r - r.a0.mcp2_flexion_r) * DEG, dP = (r.a1[pip(2)] - r.a0[pip(2)]) * DEG;
    r.core.dispose();
    s.check('intrinsic plus (lumbrical + interosseous 2): MCP flexes, PIP extends', `ΔMCP ${dM.toFixed(1)}°, ΔPIP ${dP.toFixed(1)}°`, 'ΔMCP > 3°, ΔPIP < 0', dM > 3 && dP < 0);
  }
  {
    const r = await drive({ EDC3: 0.4 }, fingerJ(3));
    const dM = (r.a1.mcp3_flexion_r - r.a0.mcp3_flexion_r) * DEG;
    r.core.dispose();
    const dP3 = (r.a1[pip(3)] - r.a0[pip(3)]) * DEG;
    s.check('EDC3 alone (no intrinsics): MCP extends, PIP does not — the "EDC claw"', `ΔMCP ${dM.toFixed(1)}°, ΔPIP ${dP3.toFixed(1)}°`, 'ΔMCP < −10°, ΔPIP > −2° (no IP extension)', dM < -10 && dP3 > -2);
  }
  {
    const sc = await scenario();
    sc.ms.setManual('FDP4', 0.5);
    sc.core.step(150);
    const ex = (n: string) => sc.ms.excitation[sc.ms.muscles.findIndex((x) => x.name === n)];
    const c = SIM.muscles.fdpCommonBelly.v;
    const e3 = ex('FDP3'), e5 = ex('FDP5'); sc.core.dispose(); const ex2 = (n: string) => (n === 'FDP3' ? e3 : e5);
    s.check('shared FDP belly: FDP4 50 % also excites FDP3 and FDP5', `${ex2('FDP3').toFixed(3)} / ${ex2('FDP5').toFixed(3)}`, `≥ ${(0.5 * c).toFixed(2)} each`, ex2('FDP3') >= 0.5 * c - 1e-9 && ex2('FDP5') >= 0.5 * c - 1e-9);
  }
  {
    // enslaving: fingers 3–5 all released (passive), EDC4 alone excited; with the bands the
    // neighbours are dragged into extension (Kilbreath & Gandevia 1994: the ring finger is the least
    // independent finger), without them they barely move
    const kJ = SIM.muscles.juncturaeStiffness.v;
    const rel = [...fingerJ(3), ...fingerJ(4), ...fingerJ(5)];
    const r1 = await drive({ EDC4: 0.45 }, rel, 0.6);
    const nb1 = ((r1.a1.mcp3_flexion_r - r1.a0.mcp3_flexion_r) + (r1.a1.mcp5_flexion_r - r1.a0.mcp5_flexion_r)) / 2 * DEG;
    const band = Math.max(...r1.ms.juncturae.map(Math.abs));
    r1.core.dispose();
    (SIM.muscles.juncturaeStiffness as { v: number }).v = 0;
    const r0 = await drive({ EDC4: 0.45 }, rel, 0.6);
    (SIM.muscles.juncturaeStiffness as { v: number }).v = kJ;
    const nb0 = ((r0.a1.mcp3_flexion_r - r0.a0.mcp3_flexion_r) + (r0.a1.mcp5_flexion_r - r0.a0.mcp5_flexion_r)) / 2 * DEG;
    r0.core.dispose();
    s.check('juncturae: lifting finger 4 alone loads the bands to fingers 3/5', `${band.toFixed(1)} N`, '> 2 N', band > 2);
    s.check('juncturae enslave fingers 3 and 5 when finger 4 is lifted (mean MCP change of 3 and 5, with vs without bands)', `${nb1.toFixed(1)}° vs ${nb0.toFixed(1)}°`, 'with bands ≥ 5° more extension', nb1 < nb0 - 5);
  }

  // ---------------------------------------------------------------- relaxed hand: cascade + tenodesis
  {
    const rest = async (wrist: number) => {
      const { core, arm } = await loadArm();
      const ms = new MuscleSystem(core, hillSpecs()); void ms;
      // forearm in neutral rotation, as in resting-posture studies (palm-down, gravity curls the fingers)
      const q = { ...fiveFingerPosture(arm, undefined, 0.08).q, flexion_r: wrist, pro_sup_r: 0 };
      arm.teleport(q); arm.setTargets(q); arm.setServos(true);
      const m = core.model;
      arm.joints.forEach((j) => { if ((j.group === 'finger' || j.group === 'thumb') && j.servo >= 0) { m.actuator_gainprm[10 * j.servo] = 0; m.actuator_biasprm[10 * j.servo + 1] = 0; m.actuator_biasprm[10 * j.servo + 2] = 0; } });
      core.step(2500);
      const a = arm.angles();
      core.dispose();
      const avg = (f: (dg: number) => string) => ([2, 3, 4, 5].reduce((acc, dg) => acc + a[f(dg)], 0) / 4) * DEG;
      return { mcp: avg((dg) => `mcp${dg}_flexion_r`), pip: avg(pip), dip: avg((dg) => fingerJ(dg)[3]) };
    };
    const r0 = await rest(0), rExt = await rest(-0.9), rFlex = await rest(0.9);
    s.check('relaxed hand (muscles off, wrist and forearm neutral): finger cascade MCP / PIP / DIP', `${r0.mcp.toFixed(0)}° / ${r0.pip.toFixed(0)}° / ${r0.dip.toFixed(0)}°`, 'MCP 30–50, PIP 35–55, DIP 15–30 (resting posture, e.g. Kapandji)',
      r0.mcp >= 30 && r0.mcp <= 50 && r0.pip >= 35 && r0.pip <= 55 && r0.dip >= 15 && r0.dip <= 30);
    const tot = (r: { mcp: number; pip: number }) => r.mcp + r.pip;
    const up = tot(rExt) - tot(r0), down = tot(r0) - tot(rFlex);
    s.check('tenodesis, wrist ±52°: extension curls the relaxed fingers, flexion opens them (MCP + PIP change)', `+${up.toFixed(0)}° / −${down.toFixed(0)}° (from ${tot(r0).toFixed(0)}°)`, 'each 15–80°', up >= 15 && up <= 80 && down >= 15 && down <= 80);
  }

  // ---------------------------------------------------------------- hold posture tool
  {
    const sc = await scenario();
    const t0 = performance.now();
    sc.core.step(3000);
    const ms3 = (performance.now() - t0) / 3000;
    const a = sc.ang();
    const errs = sc.arm.joints.map((j) => Math.abs(a[j.name] - sc.q[j.name]) * DEG);
    const rms = Math.sqrt(errs.reduce((x, e) => x + e * e, 0) / errs.length);
    sc.core.dispose();
    const prox = ['elv_angle_r', 'shoulder_elv_r', 'shoulder_rot_r', 'elbow_flexion_r', 'pro_sup_r', 'flexion_r', 'deviation_r'].map((n) => Math.abs(a[n] - sc.q[n]) * DEG);
    s.range('hold posture, 3 s: rms joint error over all 29 joints', rms, 0, 8, '°');
    s.range('hold posture: worst shoulder/elbow/forearm/wrist error', Math.max(...prox), 0, 5, '°');
    s.range('hold posture: worst joint error (any finger)', Math.max(...errs), 0, 25, '°');
    s.check('hold posture: no NaN', Number.isFinite(rms), 'true', Number.isFinite(rms));
    s.range('physics + 63 muscles + hold optimiser cost (Node)', ms3, 0, 3.5, 'ms/step');
  }

  // ---------------------------------------------------------------- moment arms vs literature
  {
    const rows = await measureAll();
    const ok = rows.filter((r) => r.ok).length;
    s.range('moment arms within the An 1983 / Murray 1995 ranges (docs/moment-arms.svg)', ok / rows.length * 100, 70, 100, '%');
    const elbowOk = rows.filter((r) => r.ref.joint === 'elbow_flexion_r' && r.ref.muscle !== 'BRD').every((r) => r.ok);
    s.check('elbow flexion moment arms BIC, BRA, ECRL, PT, TRI within Murray 1995', elbowOk, 'true', elbowOk);
  }

  // ---------------------------------------------------------------- determinism + stress
  {
    const runOnce = async () => {
      const sc = await scenario();
      const R = rng(7);
      for (let k = 0; k < 10; k++) { sc.ms.muscles.forEach((mu) => sc.ms.setManual(mu.name, 0.3 * R())); sc.core.step(100); }
      const out = Array.from(sc.core.data.qpos.slice(0, 60)); sc.core.dispose(); return out;
    };
    const a = await runOnce(), b = await runOnce();
    const same = a.every((v, i) => v === b[i]);
    s.check('deterministic: two identical 1 s runs with random excitations give bit-identical states', same, 'true', same);
  }
  const stress = async (umax: number, seed: number) => {
    const sc = await scenario();
    const R = rng(seed);
    const m = sc.core.model, d = sc.core.data;
    let nan = false, maxV = 0, maxViol = 0, worstJ = '', fastJ = '', maxCmc = 0;
    const t0 = performance.now();
    for (let k = 0; k < 300; k++) { // 60 s, new random excitations every 200 ms
      sc.ms.muscles.forEach((mu) => sc.ms.setManual(mu.name, R() < 0.5 ? 0 : umax * R()));
      sc.core.step(200);
      for (let i = 0; i < m.nv; i++) {
        if (!Number.isFinite(d.qvel[i])) nan = true;
        if (Math.abs(d.qvel[i]) > maxV) { maxV = Math.abs(d.qvel[i]); fastJ = core0Name(sc, i); }
      }
      for (const j of sc.arm.joints) {
        const v = d.qpos[j.qadr];
        const p = Math.max((j.lo - v) * DEG, (v - j.hi) * DEG);
        if (/^cmc[45]_/.test(j.name)) { maxCmc = Math.max(maxCmc, p); continue; }
        if (p > maxViol) { maxViol = p; worstJ = j.name; }
      }
    }
    const wall = (performance.now() - t0) / 1000;
    sc.core.dispose();
    return { nan, maxV, maxViol, worstJ, fastJ, wall, maxCmc };
  };
  const core0Name = (sc: { core: { model: unknown; mj: { mj_id2name: (m: unknown, t: number, i: number) => string; mjtObj: { mjOBJ_JOINT: { value: number } } } } }, dof: number) => {
    const m = sc.core.model as { dof_jntid: Int32Array };
    return sc.core.mj.mj_id2name(sc.core.model, sc.core.mj.mjtObj.mjOBJ_JOINT.value, m.dof_jntid[dof]);
  };
  {
    // physiological: every muscle randomly 0–20 % (half of them off), new pattern every 200 ms, 60 s
    const r = await stress(0.2, 1234);
    s.check('60 s random activation, every muscle 0–20 % (physiological): no NaN', !r.nan, 'true', !r.nan);
    // (the worst case of a chaotic 60 s run is one sample: over seeds 1–5 and 1234 it spans 1.8–3.1°)
    s.check('  … worst joint-limit penetration (all joints except CMC4/5; 1.8–3.1° over 6 seeds)', `${r.maxViol.toFixed(1)}° (${r.worstJ})`, '≤ 3.5°', r.maxViol <= 3.5);
    s.check('  … CMC4/5 (ligament-held, range starts at 0° extension) beyond range', `${r.maxCmc.toFixed(1)}°`, '≤ 8°', r.maxCmc <= 8);
    s.check('  … peak joint speed', `${r.maxV.toFixed(0)} rad/s (${r.fastJ})`, '≤ 60 rad/s (fast finger movements reach ≈ 30–50)', r.maxV <= 60);
    s.check('  … wall time (Node)', `${r.wall.toFixed(0)} s for 60 s simulated`, 'info', true);
  }
  {
    // robustness only (not a physiological load case): every muscle randomly 0–60 %
    const r = await stress(0.6, 4321);
    s.check('robustness: 60 s random activation, every muscle 0–60 %: no NaN / blow-up', `max speed ${r.maxV.toFixed(0)} rad/s (${r.fastJ}), worst limit +${r.maxViol.toFixed(1)}° (${r.worstJ}), CMC4/5 +${r.maxCmc.toFixed(1)}°`, 'no NaN, < 300 rad/s', !r.nan && r.maxV < 300);
  }
  return s.print();
}

if (process.argv[1]?.endsWith('phase3-muscles.test.ts')) run().then((ok) => process.exit(ok ? 0 : 1));
