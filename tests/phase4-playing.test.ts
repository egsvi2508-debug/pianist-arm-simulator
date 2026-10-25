/**
 * Phase 4 acceptance: playing. Soft fingertip pads (force–compression vs fingertip pulp data), the
 * four technique presets (each must sound the intended keys through the physics alone), arm weight
 * carried into the key, loudness ordering of the touches, recorder/CSV export, determinism.
 */
import fs from 'node:fs';
import { SIM } from '../config/sim.config';
import { loadArm } from './phase2-skeleton.test';
import { ArmCommands } from '../src/physics/arm-commands';
import type { PresetName, PresetRecord } from '../src/physics/technique';
import { fiveFingerPosture } from '../src/physics/postures';
import { Suite } from './harness';

const hill = () => JSON.parse(fs.readFileSync('public/model/hill_muscles.json', 'utf8'));
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const note = (m: number) => `${NAMES[m % 12]}${Math.floor(m / 12) - 1}`;
const h = { runSteps: () => {}, sendFrame: () => {} };

async function runPreset(name: PresetName): Promise<{ rec: PresetRecord; csv: string }> {
  const { core } = await loadArm();
  const cmd = new ArmCommands(core, hill());
  core.settle(0.3); cmd.afterInit(); core.step(500);
  await cmd.run('preset', [name], h);
  const T = cmd.technique!;
  let guard = 0;
  while (T.running && guard++ < 12000) { core.step(1); core.drainEvents(); }
  const rec = T.last!, csv = T.csv();
  core.dispose();
  return { rec, csv };
}

export async function run(): Promise<boolean> {
  const s = new Suite('Phase 4 — Playing');

  // ---------------------------------------------------------------- fingertip pad calibration
  {
    // finger 3 resting on E4 (servos hold the arm); the key is pushed to the key bed by a downward
    // force on the distal phalanx, then the pad compression is read from the contact distance
    const { core, arm } = await loadArm();
    const { model: m, data: d, mj } = core;
    const q = fiveFingerPosture(arm, undefined, 0).q;
    arm.teleport(q); arm.setTargets(q); arm.setServos(true);
    core.step(300);
    const body = core.id('body', 'distph3_r'), pad = core.id('geom', 'distph3_coll_r');
    const comp = (F: number) => {
      d.xfrc_applied[6 * body + 2] = -F;
      core.step(400);
      let pen = 0;
      for (let i = 0; i < d.ncon; i++) { const c = d.contact.get(i)!; if (c.geom1 === pad || c.geom2 === pad) pen = Math.max(pen, -c.dist); c.delete?.(); }
      return pen * 1000;
    };
    const c2 = comp(2), c5 = comp(5), c10 = comp(10);
    d.xfrc_applied[6 * body + 2] = 0;
    core.dispose();
    void m; void mj;
    s.range('fingertip pad compression at 2 N (key on its bed)', c2, 0.8, 2.6, 'mm');
    s.range('fingertip pad compression at 5 N (Serina et al. 1997: ≈ 2–3 mm)', c5, 1.5, 3.5, 'mm');
    s.check('pad stiffens with load (compression 5→10 N smaller than 0→5 N)', `${c5.toFixed(2)} → ${c10.toFixed(2)} mm`, 'c10 − c5 < c5', c10 - c5 < c5);
  }

  // ---------------------------------------------------------------- the four presets
  const armW = (SIM.pianist.upperArmMassFraction.v + SIM.pianist.forearmMassFraction.v + SIM.pianist.handMassFraction.v) * SIM.pianist.bodyMass.v * SIM.physics.gravity.v;
  const peakForce = (r: PresetRecord, digit?: number) => {
    const cols = ['force_thumb_N', 'force_f2_N', 'force_f3_N', 'force_f4_N', 'force_f5_N'].map((c) => r.columns.indexOf(c));
    let p = 0;
    for (const row of r.rows) cols.forEach((c, i) => { if (digit === undefined || digit === i + 1) p = Math.max(p, row[c]); });
    return p;
  };
  const sounded = (r: PresetRecord) => r.strikes.map((x) => note(x.midi));
  const results: Partial<Record<PresetName, { rec: PresetRecord; csv: string }>> = {};
  for (const n of ['fingerStrike', 'armDrop', 'rotation', 'fiveFinger'] as PresetName[]) results[n] = await runPreset(n);

  {
    const r = results.fingerStrike!.rec;
    const e4 = r.strikes.filter((x) => note(x.midi) === 'E4');
    s.check('finger-only strike: E4 sounds (only E4)', sounded(r).join(' ') || 'none', 'E4', e4.length === 1 && r.strikes.length === 1);
    s.range('finger-only strike: peak force of finger 3 on the key', peakForce(r, 3), 1, 25, 'N');
  }
  {
    const r = results.armDrop!.rec;
    const e4 = r.strikes.filter((x) => note(x.midi) === 'E4');
    s.check('arm-weight drop: E4 sounds (only E4)', sounded(r).join(' ') || 'none', 'E4', e4.length === 1 && r.strikes.length === 1);
    s.range('arm-weight drop: peak finger-3 force as a share of the arm’s weight', (100 * peakForce(r, 3)) / armW, 20, 150, '%');
    const fs2 = results.fingerStrike!.rec.strikes[0]?.hammerVel ?? 0, ad = e4[0]?.hammerVel ?? 0;
    s.check('arm weight gives a louder note than the finger alone (hammer speed)', `${ad.toFixed(2)} vs ${fs2.toFixed(2)} m/s`, 'arm drop > finger strike', ad > fs2);
  }
  {
    const r = results.rotation!.rec;
    const names = sounded(r);
    s.check('forearm rotation: pronation sounds C4 (thumb), then supination sounds G4 (little finger)', names.join(' ') || 'none', 'C4 G4', names.length === 2 && names[0] === 'C4' && names[1] === 'G4');
  }
  {
    const r = results.fiveFinger!.rec;
    const names = sounded(r);
    s.check('five fingers: C D E F G each sound once, in order', names.join(' ') || 'none', 'C4 D4 E4 F4 G4', names.join(' ') === 'C4 D4 E4 F4 G4');
    const gaps = r.strikes.slice(1).map((x, i) => x.t - r.strikes[i].t);
    s.check('five fingers: strikes ≈ 1.3 s apart (the timeline’s pace)', gaps.map((g) => g.toFixed(2)).join(', ') || '—', 'each 1.15–1.45 s', gaps.length === 4 && gaps.every((g) => g > 1.15 && g < 1.45));
  }
  {
    const all = Object.values(results).flatMap((x) => x!.rec.strikes);
    s.check('every strike within the piano’s speed range (0.3–7 m/s)', all.map((x) => x.hammerVel.toFixed(2)).join(', '), 'all within', all.length > 0 && all.every((x) => x.hammerVel > 0.3 && x.hammerVel < 7));
    const csv = results.fiveFinger!.csv;
    const lines = csv.trim().split('\n');
    const header = lines.find((l) => !l.startsWith('#'))!;
    s.check('CSV export: header + 2 ms samples', `${header.split(',').length} columns, ${lines.filter((l) => !l.startsWith('#')).length - 1} rows`, '≥ 20 columns, ≥ 500 rows', header.split(',').length >= 20 && lines.length > 500);
  }
  {
    const a = await runPreset('fingerStrike'), b = results.fingerStrike!;
    const same = a.rec.rows.length === b.rec.rows.length && a.rec.rows.every((r, i) => r.every((v, j) => v === b.rec.rows[i][j]));
    s.check('deterministic: the same preset twice gives bit-identical recordings', same, 'true', same);
  }
  return s.print();
}

if (process.argv[1]?.endsWith('phase4-playing.test.ts')) run().then((ok) => process.exit(ok ? 0 : 1));
