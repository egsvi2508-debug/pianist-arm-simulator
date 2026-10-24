/**
 * Phase 1 acceptance: keyboard geometry, touchweight, dip / let-off / aftertouch / blow,
 * hammer velocity vs. press force, slow press silent, key return, stress, determinism.
 * Every number below is measured on the compiled MuJoCo model (public/model/piano_only.xml).
 */
import fs from 'node:fs';
import { SIM } from '../config/sim.config';
import { listQuantities } from '../config/quantity';
import { SimCore } from '../src/physics/sim-core';
import { KeyRuntime, PianoEvent, StrikeEvent } from '../src/physics/piano-action';
import { buildKeys, midiFromName, isBlack } from '../src/shared/keyboard';
import { Suite, rng, fmt } from './harness';

const P = SIM.piano;
const G = SIM.physics.gravity.v;

async function core(): Promise<SimCore> {
  const c = await SimCore.create({ xml: fs.readFileSync('public/model/piano_only.xml', 'utf8') });
  c.settle(0.3);
  return c;
}
const dipOf = (c: SimCore, k: KeyRuntime) => k.act.key.frontLever * Math.sin(c.data.qpos[k.qKey]);

/** Applies a constant test mass at the playing point; returns the final dip after `secs`. */
function holdMass(c: SimCore, k: KeyRuntime, grams: number, secs: number, startAtBottom: boolean): number {
  c.reset(); c.settle(0.2);
  c.piano.setDampersEnabled(false); // touchweight is measured with the dampers off (pedal down)
  if (startAtBottom) { k.appliedForce = 5; c.step(300); }
  k.appliedForce = (grams / 1000) * G;
  c.step(Math.round(secs / c.dt));
  return dipOf(c, k);
}

function touchweight(c: SimCore, k: KeyRuntime) {
  const dipB = k.act.key.dip;
  // DW: smallest mass that makes the key go down (past half its dip) within 5 s, starting at rest
  let lo = 20, hi = 90;
  for (let i = 0; i < 12; i++) { const m = (lo + hi) / 2; if (holdMass(c, k, m, 5, false) > 0.5 * dipB) hi = m; else lo = m; }
  const DW = hi;
  // UW: largest mass at which the key comes back up (past half its dip) within 5 s, starting at the bottom
  lo = 0; hi = 60;
  for (let i = 0; i < 12; i++) { const m = (lo + hi) / 2; if (holdMass(c, k, m, 5, true) < 0.5 * dipB) lo = m; else hi = m; }
  const UW = lo;
  c.piano.setDampersEnabled(true);
  return { DW, UW, BW: (DW + UW) / 2, F: (DW - UW) / 2 };
}

/** Constant-force press for `ms`, then release; returns events. */
function press(c: SimCore, k: KeyRuntime, force: number, ms = 400): PianoEvent[] {
  c.reset(); c.settle(0.2);
  k.appliedForce = force;
  c.step(ms);
  k.appliedForce = 0;
  return c.drainEvents();
}

/** Position-controlled slow press: virtual finger follows the key down at `speed` m/s. */
function slowPress(c: SimCore, k: KeyRuntime, speed: number) {
  c.reset(); c.settle(0.2);
  const events: PianoEvent[] = [];
  const T = (k.act.key.dip + 0.002) / speed;
  for (let i = 0; i < Math.round(T / c.dt) + 200; i++) {
    const target = Math.min(k.act.key.dip + 0.002, speed * i * c.dt);
    k.appliedForce = Math.max(0, 4000 * (target - dipOf(c, k)) + 0.06 * G);
    c.step();
    events.push(...c.drainEvents());
  }
  k.appliedForce = 0;
  return events;
}

export async function run(): Promise<boolean> {
  const s = new Suite('Phase 1 — Piano');
  // ---------- config provenance ----------
  const qs = listQuantities(SIM);
  const unsourced = qs.filter((x) => !x.q.src || x.q.src.trim().length < 8).map((x) => x.path);
  s.check('every config value has a source', unsourced.length === 0 ? `${qs.length} values` : unsourced.join(','), 'all sourced', unsourced.length === 0);

  const c = await core();
  const mj = c.mj, model = c.model;
  // ---------- geometry measured on the compiled model ----------
  const keys = buildKeys();
  s.check('key count (white/black)', `${keys.length} (${keys.filter((k) => !k.black).length}/${keys.filter((k) => k.black).length})`, '88 (52/36)', keys.length === 88 && keys.filter((k) => k.black).length === 36);
  const gpos = (name: string) => { const id = c.id('geom', name); return [c.data.geom_xpos[3 * id], c.data.geom_xpos[3 * id + 1], c.data.geom_xpos[3 * id + 2]]; };
  const gsize = (name: string) => { const id = c.id('geom', name); return [model.geom_size[3 * id], model.geom_size[3 * id + 1], model.geom_size[3 * id + 2]]; };
  const c4 = midiFromName('C4'), c5 = midiFromName('C5');
  const octave = gpos(`keyhead_${c5}`)[0] - gpos(`keyhead_${c4}`)[0];
  s.range('octave span C4→C5', octave * 1000, 164.3, 164.7, 'mm');
  s.range('white key top width (C4 head)', gsize(`keyhead_${c4}`)[0] * 2000, 22.3, 22.7, 'mm');
  s.range('white key visible length', (keys.find((k) => k.midi === c4)!.tail.y1) * 1000, 149.8, 150.2, 'mm');
  // black key mesh: base width and height above white top
  const cs4 = midiFromName('C#4');
  const mid = c.id('geom', `keyblack_${cs4}`);
  const meshId = model.geom_dataid[mid];
  const va = model.mesh_vertadr[meshId], vn = model.mesh_vertnum[meshId];
  // world-space extents of the black key geom
  let xmin = 1e9, xmax = -1e9, zmax = -1e9;
  for (let i = 0; i < vn; i++) {
    const v = [model.mesh_vert[3 * (va + i)], model.mesh_vert[3 * (va + i) + 1], model.mesh_vert[3 * (va + i) + 2]];
    const R = c.data.geom_xmat.slice(9 * mid, 9 * mid + 9), p = c.data.geom_xpos.slice(3 * mid, 3 * mid + 3);
    const w = [0, 1, 2].map((r) => p[r] + R[3 * r] * v[0] + R[3 * r + 1] * v[1] + R[3 * r + 2] * v[2]);
    xmin = Math.min(xmin, w[0]); xmax = Math.max(xmax, w[0]); zmax = Math.max(zmax, w[2]);
  }
  s.range('black key base width (C#4)', (xmax - xmin) * 1000, 13.5, 13.9, 'mm');
  const whiteTop = gpos(`keyhead_${c4}`)[2] + gsize(`keyhead_${c4}`)[2];
  s.range('black key top above white top', (zmax - whiteTop) * 1000, 12.3, 12.7, 'mm');
  s.range('white key surface height above floor', whiteTop * 1000, 724, 726, 'mm');

  // ---------- touchweight ----------
  for (const name of ['C4', 'C#4', 'A0', 'C8']) {
    const k = c.piano.byMidi.get(midiFromName(name))!;
    const tw = touchweight(c, k);
    s.range(`${name} down-weight DW`, tw.DW, 48, 52, 'g');
    s.range(`${name} up-weight UW`, tw.UW, 20, 27, 'g');
    if (name === 'C4') {
      s.check('C4 balance weight / friction', `${fmt(tw.BW)} g / ${fmt(tw.F)} g`, 'BW 37±1.5, F 13±1.5', Math.abs(tw.BW - 37) <= 1.5 && Math.abs(tw.F - 13) <= 1.5);
    }
  }
  // damper pickup: from the second half of the stroke the key needs extra weight
  {
    const k = c.piano.byMidi.get(c4)!;
    const dw2 = (grams: number) => {
      c.reset(); c.settle(0.2);
      // bring the key quasi-statically to 60 % of the dip and hold it there, then hand over to the test mass
      for (let i = 0; i < 1500; i++) {
        const target = Math.min(0.6 * k.act.key.dip, 0.01 * i * c.dt);
        k.appliedForce = Math.max(0, 4000 * (target - dipOf(c, k)) + 0.05 * G);
        c.step();
      }
      k.appliedForce = (grams / 1000) * G; c.step(5000);
      return dipOf(c, k) > 0.8 * k.act.key.dip;
    };
    let lo = 40, hi = 100;
    for (let i = 0; i < 10; i++) { const m = (lo + hi) / 2; if (dw2(m)) hi = m; else lo = m; }
    s.range('down-weight in the damper zone (dampers on)', hi, 57, 67, 'g');
  }

  // ---------- dip / let-off / aftertouch / blow ----------
  const k4 = c.piano.byMidi.get(c4)!;
  c.reset(); c.settle(0.3);
  const A = c.piano.A;
  const blow = A.crownTop(k4.act.phiStrike) - A.crownTop(c.data.qpos[k4.qHam]);
  s.range('hammer blow distance at rest', blow * 1000, 44.5, 45.6, 'mm');
  const evSlow = slowPress(c, k4, 0.01);
  const letoff = evSlow.find((e) => e.type === 'letoff') as Extract<PianoEvent, { type: 'letoff' }> | undefined;
  s.range('let-off: hammer distance from string', (letoff?.hammerGap ?? NaN) * 1000, 1.5, 2.5, 'mm');
  s.range('let-off: key dip', (letoff?.keyDip ?? NaN) * 1000, 8.7, 9.3, 'mm');
  c.reset(); c.settle(0.2); k4.appliedForce = 5; c.step(500);
  const dipBottom = dipOf(c, k4);
  s.range('key dip at the bottom (5 N hold)', dipBottom * 1000, 9.5, 10.5, 'mm');
  s.range('aftertouch (bottom − let-off dip)', (dipBottom - (letoff?.keyDip ?? NaN)) * 1000, 0.7, 1.4, 'mm');
  s.check('very slow press (10 mm/s): no sound', evSlow.filter((e) => e.type === 'strike').length, '0 strikes', evSlow.filter((e) => e.type === 'strike').length === 0);

  // ---------- hammer velocity vs. press force ----------
  const forces = [0.8, 1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32, 40];
  const vel: number[] = [], keyv: number[] = [], nStrikes: number[] = [];
  for (const F of forces) {
    const ev = press(c, k4, F);
    const st = ev.filter((e) => e.type === 'strike') as StrikeEvent[];
    nStrikes.push(st.length);
    vel.push(st[0]?.hammerVel ?? 0); keyv.push(st[0]?.keyVel ?? 0);
  }
  console.log('  press force (N) → hammer velocity (m/s), key velocity (m/s):');
  console.log('  ' + forces.map((F, i) => `${F}N→${fmt(vel[i])}/${fmt(keyv[i])}`).join('  '));
  const sounding = vel.filter((v) => v > 0);
  const mono = sounding.every((v, i) => i === 0 || v > sounding[i - 1]) && vel.every((v, i) => i === 0 || v >= vel[i - 1]);
  s.check('faster/harder press → faster hammer (monotonic)', mono, 'increasing once sounding', mono);
  s.range('softest sounding hammer velocity', Math.min(...vel.filter((v) => v > 0)), 0.05, 0.6, 'm/s');
  s.range('hammer velocity at 40 N', vel[vel.length - 1], 5, 8, 'm/s');
  s.check('one strike per press (none for the faintest)', nStrikes.join(','), '≤1 each, 1 for ≥1.5 N', nStrikes.every((n, i) => n <= 1 && (forces[i] < 1.5 || n === 1)));
  // ---------- release ----------
  {
    c.reset(); c.settle(0.2);
    k4.appliedForce = 6; c.step(400);
    k4.appliedForce = 0;
    let tReturn = NaN, minDip = 0, damp = false;
    for (let i = 0; i < 600; i++) {
      c.step();
      const d = dipOf(c, k4);
      minDip = Math.min(minDip, d);
      if (Number.isNaN(tReturn) && d < 0.0002) tReturn = i * c.dt;
      if (c.drainEvents().some((e) => e.type === 'damp')) damp = true;
    }
    s.range('key return time to < 0.2 mm', tReturn * 1000, 10, 250, 'ms');
    s.range('overshoot above rest on return', -minDip * 1000, 0, 0.3, 'mm');
    s.check('damper falls back → note off event', damp, 'damp event', damp);
    s.check('jack reset after return', !k4.escaped, 'jack re-engaged', !k4.escaped);
  }
  // ---------- stress: 10 s of random presses over all keys ----------
  {
    c.reset(); c.settle(0.2);
    const r = rng(1234);
    let maxOver = 0, minUnder = 0, strikes = 0, nan = false;
    const N = Math.round(10 / c.dt);
    for (let i = 0; i < N; i++) {
      if (i % 15 === 0) {
        const k = c.piano.keys[Math.floor(r() * c.piano.keys.length)];
        k.appliedForce = r() < 0.5 ? 0 : 1 + 39 * r();
      }
      c.step();
      if (i % 50 === 0) {
        for (const k of c.piano.keys) {
          const d = dipOf(c, k);
          maxOver = Math.max(maxOver, d - k.act.key.dip);
          minUnder = Math.min(minUnder, d);
        }
        if (c.hasNaN()) { nan = true; break; }
      }
      strikes += c.drainEvents().filter((e) => e.type === 'strike').length;
    }
    s.check('stress 10 s: no NaN', !nan, 'finite', !nan);
    s.range('stress: max dip beyond the front rail', maxOver * 1000, -1, 1.2, 'mm');
    s.range('stress: max rise above rest', -minUnder * 1000, 0, 0.6, 'mm');
    s.check('stress: notes sounded', strikes, '> 50', strikes > 50);
  }
  // ---------- determinism ----------
  {
    const seq = () => {
      c.reset(); c.settle(0.2);
      const out: string[] = [];
      const r = rng(7);
      for (let i = 0; i < 3000; i++) {
        if (i % 40 === 0) { const k = c.piano.keys[40 + Math.floor(r() * 10)]; k.appliedForce = r() * 20; }
        c.step();
        for (const e of c.drainEvents()) out.push(JSON.stringify(e));
      }
      return out.join('\n');
    };
    const a = seq(), b = seq();
    s.check('determinism: identical event logs', a === b ? `${a.split('\n').length} events` : 'differ', 'identical', a === b && a.length > 0);
  }
  // ---------- performance ----------
  {
    c.reset(); c.settle(0.1);
    const t0 = performance.now(); c.step(2000);
    const ms = (performance.now() - t0) / 2000;
    s.check('piano-only model cost (88 keys)', `${fmt(ms)} ms/step`, 'informational', true);
  }
  void mj; void isBlack;
  return s.print();
}
