/**
 * Phase 4 technique presets and the measurement recorder.
 *
 * A preset is a fixed, scripted timeline in SIMULATED time: posture targets for the hold tool, which
 * joints it lets go of, and muscle excitations. It demonstrates one touch technique on one or a few
 * keys; it never decides anything (no autonomous playing). Everything that happens to the keys — the
 * contact with the soft fingertip pads, how much arm weight gets into the key, the hammer speed and
 * the sound — is the physics' answer to those excitations.
 *
 * The recorder samples every 2 ms while a preset runs: fingertip–key contact force per finger, key
 * dip and speed, joint angles, muscle activations; strike events come from the piano action.
 */
import type { SimCore } from './sim-core';
import type { Arm } from './arm';
import type { MuscleSystem } from './muscles';
import type { HoldPosture } from './posture';
import type { StrikeEvent } from './piano-action';
import { fiveFingerPosture } from './postures';
import { midiFromName } from '../shared/keyboard';
import { SIM } from '../../config/sim.config';

export type PresetName = 'armDrop' | 'fingerStrike' | 'rotation' | 'fiveFinger';

export const PRESET_INFO: Record<PresetName, { label: string; text: string }> = {
  armDrop: { label: 'Arm-weight drop (finger 3 on E4)', text: 'The finger and wrist are made firm by co-contraction; then the shoulder and elbow muscles let go, and the weight of the arm falls through the finger into the key. Re-engages after 0.8 s.' },
  fingerStrike: { label: 'Finger-only strike (finger 3 on E4)', text: 'Arm and wrist are held; finger 3 is lifted by its extensor, then struck down by a short burst of the deep and superficial flexors; the key is held with light flexor tone and released.' },
  rotation: { label: 'Forearm rotation (thumb C4 → little finger G4)', text: 'Forearm rotation is free; a pronator burst (pronator teres + quadratus) rolls the hand onto the thumb, then a supinator burst (supinator + biceps) rolls it onto the little finger. Thumb and little finger are kept firm.' },
  fiveFinger: { label: 'Five fingers C–D–E–F–G', text: 'Hand 1 cm above C–G, arm and wrist held; each finger in turn (thumb → little finger, every 0.3 s) is released by the hold tool and struck with a short flexor burst.' },
};

interface Step { t: number; excite?: Record<string, number>; clear?: boolean; release?: string[]; posture?: 'base' }
interface Preset { keys: string[]; lift: number; duration: number; steps: Step[] }

const fingerJ = (dg: number) => [`mcp${dg}_flexion_r`, `mcp${dg}_abduction_r`, dg === 4 ? 'pm4_flexion' : `pm${dg}_flexion_r`, dg === 3 ? 'md3_flexion' : `md${dg}_flexion_r`];
const THUMB_J = ['cmc_flexion', 'cmc_abduction', 'mp_flexion_r', 'ip_flexion_r'];
const WRIST_J = ['flexion_r', 'deviation_r'];
const firmFinger = (dg: number, u: number): Record<string, number> => ({ [`FDS${dg}`]: u, [`FDP${dg}`]: u, [dg === 5 ? 'EDM' : `EDC${dg}`]: u * 0.8, [`LU_RB${dg}`]: u * 0.7, [`RI${dg}`]: u * 0.5, [`UI_UB${dg}`]: u * 0.5 });
const firmWrist = (u: number) => ({ ECRL: u, ECRB: u, ECU: u, FCR: u, FCU: u });
const firmThumb = (u: number) => ({ FPL: u, EPL: u * 0.6, OP: u, APL: u * 0.5 });

function build(name: PresetName): Preset {
  const C_G = ['C4', 'D4', 'E4', 'F4', 'G4'];
  switch (name) {
    case 'armDrop': {
      const firm = { ...firmFinger(3, 0.22), ...firmWrist(0.18) };
      return {
        keys: C_G, lift: 0.035, duration: 1.9,
        steps: [
          { t: 0, excite: firm, release: [...fingerJ(3), ...WRIST_J] },
          { t: 0.45, release: [...fingerJ(3), ...WRIST_J, 'elv_angle_r', 'shoulder_elv_r', 'shoulder_rot_r', 'elbow_flexion_r'] },
          { t: 1.25, clear: true, release: [], posture: 'base' },
        ],
      };
    }
    case 'fingerStrike':
      return {
        keys: C_G, lift: 0.02, duration: 1.4,
        steps: [
          { t: 0.25, release: fingerJ(3), excite: { EDC3: 0.3 } },
          { t: 0.42, excite: { EDC3: 0, FDS3: 0.5, FDP3: 0.4, LU_RB3: 0.15 } },
          { t: 0.5, excite: { FDS3: 0.12, FDP3: 0.12, LU_RB3: 0.05 } },
          { t: 0.9, excite: { FDS3: 0, FDP3: 0, LU_RB3: 0, EDC3: 0.12 } },
          { t: 1.1, clear: true, release: [] },
        ],
      };
    case 'rotation': {
      const firm = { ...firmThumb(0.18), ...firmFinger(5, 0.2) };
      return {
        keys: C_G, lift: 0.015, duration: 1.6,
        steps: [
          { t: 0, excite: firm, release: ['pro_sup_r', ...THUMB_J, ...fingerJ(5)] },
          { t: 0.3, excite: { PT: 0.55, PQ: 0.55 } },
          { t: 0.42, excite: { PT: 0.08, PQ: 0.08 } },
          { t: 0.75, excite: { PT: 0, PQ: 0, SUP: 0.55, BIClong: 0.15, BICshort: 0.15 } },
          { t: 0.9, excite: { SUP: 0.08, BIClong: 0, BICshort: 0 } },
          { t: 1.3, clear: true, release: [] },
        ],
      };
    }
    case 'fiveFinger': {
      const steps: Step[] = [];
      const digits = [1, 2, 3, 4, 5];
      digits.forEach((dg, i) => {
        const t0 = 0.3 + 0.3 * i;
        const joints = dg === 1 ? THUMB_J : fingerJ(dg);
        const burst = dg === 1 ? { FPL: 0.5, OP: 0.25 } : { [`FDS${dg}`]: 0.48, [`FDP${dg}`]: 0.38 };
        const tone = dg === 1 ? { FPL: 0.1, OP: 0.05 } : { [`FDS${dg}`]: 0.1, [`FDP${dg}`]: 0.1 };
        const off = dg === 1 ? { FPL: 0, OP: 0, EPL: 0.12 } : { [`FDS${dg}`]: 0, [`FDP${dg}`]: 0, [dg === 5 ? 'EDM' : `EDC${dg}`]: 0.12 };
        const offEnd = dg === 1 ? { EPL: 0 } : { [dg === 5 ? 'EDM' : `EDC${dg}`]: 0 };
        steps.push({ t: t0, release: joints, excite: burst });
        steps.push({ t: t0 + 0.07, excite: tone });
        steps.push({ t: t0 + 0.2, excite: off });
        steps.push({ t: t0 + 0.28, excite: offEnd, release: [] });
      });
      return { keys: C_G, lift: 0.01, duration: 2.0, steps };
    }
  }
}

export interface PresetRecord {
  name: PresetName;
  columns: string[];
  rows: number[][];
  strikes: StrikeEvent[];
  readouts: [string, string][];
}

/** Hammer speed → dynamic marking (Askenfelt & Jansson 1991: pp ≈ 1 m/s … ff ≈ 5–6 m/s at C4). */
export function dynamicMarking(v: number): string {
  if (v < 0.6) return 'ppp'; if (v < 1.2) return 'pp'; if (v < 1.9) return 'p'; if (v < 2.7) return 'mp';
  if (v < 3.6) return 'mf'; if (v < 4.6) return 'f'; if (v < 5.8) return 'ff'; return 'fff';
}

export class Technique {
  running: PresetName | null = null;
  last: PresetRecord | null = null;
  private t0 = 0;
  private rec: PresetRecord | null = null;
  private padGeoms: number[] = [];
  private keyBodies = new Map<number, number>(); // body id → midi
  private force6: { GetView(): Float64Array };
  private tick = 0;
  private armWeight: number;
  private watchedMuscles = ['FDS3', 'FDP3', 'EDC3', 'ECRB', 'FCU', 'PT', 'SUP', 'DELT1', 'BIClong', 'TRIlong'];

  constructor(public core: SimCore, public arm: Arm, public muscles: MuscleSystem, public hold: HoldPosture, private schedule: (t: number, fn: () => void) => void) {
    const { model: m, mj } = core;
    for (const n of ['distal_thumb_coll_r', 'distph2_coll_r', 'distph3_coll_r', 'distph4_coll_r', '5distph_coll_r']) this.padGeoms.push(core.id('geom', n));
    for (let b = 0; b < m.nbody; b++) {
      const nm = mj.mj_id2name(m, mj.mjtObj.mjOBJ_BODY.value, b) ?? '';
      const mm = /^key_(\d+)$/.exec(nm);
      if (mm) this.keyBodies.set(b, Number(mm[1]));
    }
    this.force6 = new mj.DoubleBuffer(6);
    // weight of the whole free arm (upper arm + forearm + hand), de Leva 1996
    const P = SIM.pianist;
    this.armWeight = (P.upperArmMassFraction.v + P.forearmMassFraction.v + P.handMassFraction.v) * P.bodyMass.v * SIM.physics.gravity.v;
    core.postStep.push(() => this.record());
  }

  /** Normal forces of fingertip pads on keys, per digit 1–5 (N). */
  padForces(): number[] {
    const { model: m, data: d, mj } = this.core;
    const out = [0, 0, 0, 0, 0];
    const gb = m.geom_bodyid;
    const n = d.ncon;
    if (!n) return out;
    const cv = d.contact;
    for (let i = 0; i < n; i++) {
      const c = cv.get(i);
      if (!c) continue;
      const g1 = c.geom1, g2 = c.geom2;
      c.delete?.();
      const p1 = this.padGeoms.indexOf(g1), p2 = this.padGeoms.indexOf(g2);
      const pad = p1 >= 0 ? p1 : p2;
      if (pad < 0) continue;
      const other = p1 >= 0 ? g2 : g1;
      if (!this.keyBodies.has(gb[other])) continue;
      mj.mj_contactForce(m, d, i, this.force6);
      out[pad] += Math.abs(this.force6.GetView()[0]);
    }
    return out;
  }

  start(name: PresetName, onPosture: (q: Record<string, number>) => void) {
    const P = build(name);
    const q = fiveFingerPosture(this.arm, P.keys, P.lift).q;
    onPosture(q);
    this.muscles.clearManual();
    this.hold.setReleased([]);
    this.t0 = this.core.time;
    this.running = name;
    const cols = ['t_s', ...P.keys.map((k) => `dip_${k}_mm`), ...P.keys.map((k) => `keyvel_${k}_mps`), 'force_thumb_N', 'force_f2_N', 'force_f3_N', 'force_f4_N', 'force_f5_N', 'wrist_flex_deg', 'elbow_flex_deg', 'pro_sup_deg', 'shoulder_elv_deg', 'sum_activation', ...this.watchedMuscles.map((n) => `act_${n}`)];
    this.rec = { name, columns: cols, rows: [], strikes: [], readouts: [] };
    this.keyMidis = P.keys.map(midiFromName);
    for (const s of P.steps) {
      this.schedule(this.t0 + s.t, () => {
        if (s.clear) this.muscles.clearManual();
        if (s.excite) for (const [k, v] of Object.entries(s.excite)) this.muscles.setManual(k, v);
        if (s.release) this.hold.setReleased(s.release);
        if (s.posture === 'base') this.hold.setTarget(q);
      });
    }
    this.schedule(this.t0 + P.duration, () => this.finish());
  }
  private keyMidis: number[] = [];

  private seen = new WeakSet<object>();
  private record() {
    if (!this.running || !this.rec) return;
    // strike events straight from the piano action (each once, whoever drains the queue later)
    for (const e of this.core.piano.events) if (e.type === 'strike' && !this.seen.has(e)) { this.seen.add(e); this.rec.strikes.push(e as StrikeEvent); }
    if (this.tick++ % 2) return;
    const { data: d } = this.core;
    const qpos = d.qpos, qvel = d.qvel;
    const piano = this.core.piano;
    const row: number[] = [this.core.time - this.t0];
    const ks = this.keyMidis.map((m) => piano.byMidi.get(m)!);
    for (const k of ks) row.push(k ? 1000 * k.act.key.frontLever * Math.sin(qpos[k.qKey]) : 0);
    for (const k of ks) row.push(k ? k.act.key.frontLever * qvel[k.dKey] : 0);
    row.push(...this.padForces());
    const a = this.arm.angles();
    row.push(a.flexion_r * 57.2958, a.elbow_flexion_r * 57.2958, a.pro_sup_r * 57.2958, a.shoulder_elv_r * 57.2958);
    const act = this.muscles.activations();
    let sum = 0; for (let i = 0; i < act.length; i++) sum += act[i];
    row.push(sum);
    for (const n of this.watchedMuscles) { const i = this.muscles.muscles.findIndex((x) => x.name === n); row.push(i >= 0 ? act[i] : 0); }
    this.rec.rows.push(row);
  }

  noteStrikes(ev: { type: string }[]) {
    if (!this.rec || !this.running) return;
    for (const e of ev) if (e.type === 'strike' && !this.seen.has(e)) { this.seen.add(e); this.rec.strikes.push(e as StrikeEvent); }
  }

  private finish() {
    const r = this.rec;
    this.running = null;
    this.muscles.clearManual();
    this.hold.setReleased([]);
    if (!r) return;
    const col = (n: string) => r.columns.indexOf(n);
    const forceCols = ['force_thumb_N', 'force_f2_N', 'force_f3_N', 'force_f4_N', 'force_f5_N'].map(col);
    let peakF = 0, peakDigit = 0;
    for (const row of r.rows) forceCols.forEach((c, i) => { if (row[c] > peakF) { peakF = row[c]; peakDigit = i + 1; } });
    const sumCol = col('sum_activation');
    let effort = 0; for (const row of r.rows) effort += row[sumCol] * 0.002;
    const wristFlex = r.rows.map((x) => x[col('wrist_flex_deg')]);
    const ro: [string, string][] = [];
    ro.push(['notes sounded', r.strikes.length ? r.strikes.map((s) => noteOf(s.midi)).join(' ') : 'none (key did not reach let-off)']);
    for (const s of r.strikes) ro.push([`${noteOf(s.midi)} hammer → string`, `${s.hammerVel.toFixed(2)} m/s (${dynamicMarking(s.hammerVel)}), key ${s.keyVel.toFixed(2)} m/s, at ${(s.t - this.t0).toFixed(3)} s`]);
    ro.push(['peak fingertip force', `${peakF.toFixed(1)} N (${digitName(peakDigit)})`]);
    ro.push(['= share of the arm’s weight', `${((100 * peakF) / this.armWeight).toFixed(0)} % of ${this.armWeight.toFixed(0)} N`]);
    ro.push(['wrist movement during the preset', `${(Math.max(...wristFlex) - Math.min(...wristFlex)).toFixed(1)}°`]);
    ro.push(['muscle effort (∫ Σ activation dt)', `${effort.toFixed(2)} s`]);
    r.readouts = ro;
    this.last = r;
    this.rec = null;
  }

  csv(): string {
    const r = this.last;
    if (!r) return '';
    const lines = [`# preset ${r.name} — ${PRESET_INFO[r.name].label}; fixed timestep ${this.core.dt * 1000} ms, sampled every 2 ms`];
    for (const s of r.strikes) lines.push(`# strike ${noteOf(s.midi)} t=${(s.t - this.t0).toFixed(4)} s hammer ${s.hammerVel.toFixed(3)} m/s key ${s.keyVel.toFixed(3)} m/s`);
    lines.push(r.columns.join(','));
    for (const row of r.rows) lines.push(row.map((v) => (Number.isInteger(v) ? String(v) : v.toFixed(5))).join(','));
    return lines.join('\n') + '\n';
  }
}

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const noteOf = (m: number) => `${NAMES[m % 12]}${Math.floor(m / 12) - 1}`;
const digitName = (d: number) => ['—', 'thumb', 'index', 'middle', 'ring', 'little'][d] ?? '—';
