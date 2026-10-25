/**
 * Phase 1 acceptance: keyboard geometry, touchweight, dip / let-off / aftertouch / blow,
 * hammer velocity vs. press force, slow press silent, key return, stress, determinism.
 * Every number below is measured on the compiled MuJoCo model (public/model/piano_only.xml).
 */
import fs from 'node:fs';
import { keyActions, feltImpact } from '../src/shared/piano-mjcf';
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
    // DW (≈50 g) + damper weight (8 g) + the start of the underlever-spring ramp
    s.range('down-weight in the damper zone (dampers on)', hi, 55, 67, 'g');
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
  // ---------- let-off and velocity ratio vs. key speed ----------
  {
    console.log('  force | let-off gap (mm) | hammer/key speed at let-off | hammer/key speed at strike | contact (ms) | rebound | peak F (N)');
    const gaps: number[] = [];
    for (const F of [1.5, 3, 6, 12, 24, 40]) {
      const ev = press(c, k4, F);
      const lo0 = ev.find((e) => e.type === 'letoff') as Extract<PianoEvent, { type: 'letoff' }>;
      if (lo0 && F >= 3) gaps.push(lo0.hammerGap);
      const lo = ev.find((e) => e.type === 'letoff') as Extract<PianoEvent, { type: 'letoff' }>;
      const st = ev.find((e) => e.type === 'strike') as StrikeEvent;
      console.log(`  ${String(F).padStart(5)} | ${fmt((lo?.hammerGap ?? NaN) * 1000).padStart(16)} | ${fmt(lo ? lo.hammerVel / Math.max(1e-6, lo.keyVel) : NaN).padStart(27)} | ${fmt(st ? st.hammerVel / Math.max(1e-6, st.keyVel) : NaN).padStart(26)} | ${fmt(st?.contactMs ?? NaN).padStart(12)} | ${fmt(st?.rebound ?? NaN).padStart(7)} | ${fmt(st?.peakForce ?? NaN)}`);
    }
    console.log('  (At soft blows the hammer/key ratio at the STRIKE is lower than at LET-OFF because the free hammer decelerates under gravity over the last ~2 mm; at let-off the ratio is the action ratio.)');
    // In hard blows the hammer legitimately leaves the jack early (it is thrown ahead when the key
    // decelerates); the let-off GAP then shrinks. It must never be negative (= jack still driving at the string).
    s.range('let-off gap, 3–40 N presses (min)', Math.min(...gaps) * 1000, 0.0, 2.5, 'mm');
  }
  // ---------- hammer–string impact (felt law) against literature ranges ----------
  {
    // K is calibrated per register to a contact-time target, so contact time itself is not a test.
    // Checked instead: felt compression and peak force at mf, and restitution falling with velocity
    // (felt hysteresis). Ranges: Askenfelt & Jansson 1991; Chaigne & Askenfelt 1994; Stulov 1995.
    const k = c.piano.byMidi.get(c4)!;
    const f = k.act.felt;
    const imp = (v: number) => feltImpact(v, f.mEff, f.K, f.p, f.alpha);
    s.range('C4 felt compression at mf (2 m/s)', imp(2).xmax * 1000, 0.5, 2.5, 'mm');
    s.range('C4 peak hammer–string force at mf (2 m/s)', imp(2).Fmax, 15, 120, 'N');
    s.range('C4 peak force at ff (5 m/s)', imp(5).Fmax, 80, 400, 'N');
    const e = [0.5, 2, 5].map((v) => -imp(v).v1 / v);
    s.check('restitution falls with impact velocity (felt hysteresis)', e.map(fmt).join(' > '), 'decreasing, < 0.9 at pp', e[0] > e[1] && e[1] > e[2] && e[0] < 0.9);
  }
  // ---------- inertia per register ----------
  {
    const acts = keyActions();
    const row = (n: string) => { const a = acts.find((x) => x.key.midi === midiFromName(n))!; return `${n}: key ${fmt(a.keyMass * 1000)} g, lead ${fmt(a.leadMass * 1000)} g, hammer ${fmt(a.key.hammerHeadMass * 1000)}+${fmt(P.hammerShankMass.v * 1000)} g, effective mass at key front ${fmt(a.effectiveMassAtFront * 1000)} g`; };
    console.log('  ' + ['A0', 'C4', 'C8'].map(row).join('\n  '));
    const e = acts.find((x) => x.key.midi === c4)!.effectiveMassAtFront;
    // Stanwood's estimate: m_eff ≈ (key+leads inertia at the front) + strike weight × (hammer/key travel ratio)²
    const a4 = acts.find((x) => x.key.midi === c4)!;
    const R = (a4.kJack * a4.rCrown) / a4.key.frontLever;
    const est = a4.keyInertiaAboutPivot / a4.key.frontLever ** 2 + (a4.key.hammerHeadMass + P.hammerShankMass.v / 3) * R * R;
    console.log(`  C4 action ratio (crown/key travel) ${fmt(R)}; Stanwood estimate key-front mass + SW·R² = ${fmt(est * 1000)} g`);
    s.range('C4 effective (inertial) mass at the key front', e * 1000, 240, 360, 'g');
  }
  // ---------- double escapement / repetition ----------
  {
    // strike, let the key rise to ~half its dip (held there), press again: must re-strike
    c.reset(); c.settle(0.2);
    k4.appliedForce = 6; c.step(250);
    const target = 0.5 * k4.act.key.dip;
    for (let i = 0; i < 200; i++) { k4.appliedForce = Math.max(0, 3000 * (target - dipOf(c, k4)) + 0.04 * G); c.step(); }
    k4.appliedForce = 6; c.step(250);
    k4.appliedForce = 0; c.step(300);
    const n = c.drainEvents().filter((e) => e.type === 'strike').length;
    s.check('re-strike from half key rise (double escapement)', n, '2 strikes', n === 2);
  }
  {
    // repetition rate: square-wave finger force, count strikes per cycle
    const rates: string[] = [];
    let maxOk = 0;
    for (const f of [6, 8, 10, 12, 14, 16]) {
      c.reset(); c.settle(0.2);
      const period = 1 / f, T = 1.0;
      let strikes = 0;
      for (let i = 0; i < Math.round(T / c.dt); i++) {
        const ph = ((i * c.dt) % period) / period;
        k4.appliedForce = ph < 0.3 ? 12 : 0; // short strokes, as in fast repetition
        c.step();
        strikes += c.drainEvents().filter((e) => e.type === 'strike').length;
      }
      const cycles = Math.round(T * f);
      rates.push(`${f} Hz: ${strikes}/${cycles}`);
      if (strikes >= cycles - 1) maxOk = f;
    }
    console.log('  repetition (12 N strokes, 30 % duty, 1 s):', rates.join(', '));
    s.range('max repetition rate with one strike per cycle', maxOk, 10, 30, 'Hz');
  }
  {
    // backcheck catch distance and no double strike on a fast release after ff
    c.reset(); c.settle(0.2);
    k4.appliedForce = 8; c.step(400);
    const gap = A.crownTop(k4.act.phiStrike) - A.crownTop(c.data.qpos[k4.qHam]);
    s.range('hammer checked distance from string (key held)', gap * 1000, 10, 20, 'mm');
    c.reset(); c.settle(0.2);
    k4.appliedForce = 30; c.step(60); k4.appliedForce = 0; c.step(500);
    const n = c.drainEvents().filter((e) => e.type === 'strike').length;
    s.check('fast release after ff: no double strike', n, '1 strike', n === 1);
  }
  // ---------- force–displacement curve (C4): slow press and release at 2 mm/s, sampled every 0.05 mm ----------
  {
    c.reset(); c.settle(0.2);
    const v = 0.002, D = k4.act.key.dip * 1.02, T = D / v;
    const cf = P.testFingerDamping.v;
    const rows: string[] = ['t_s,dip_mm,force_on_key_g,phase'];
    const down: [number, number][] = [], up: [number, number][] = [];
    for (let i = 0; i < Math.round((2 * T + 0.3) / c.dt); i++) {
      const t = i * c.dt;
      const target = t < T ? v * t : Math.max(0, D - v * (t - T));
      const vKey = c.data.qvel[k4.dKey] * k4.act.key.frontLever, vT = t < T ? v : -v;
      k4.appliedForce = Math.max(0, 15000 * (target - dipOf(c, k4)) + 40 * (vT - vKey) + 0.1);
      c.step();
      // force actually transmitted to the key: the virtual finger's own damping is subtracted
      const Feff = Math.max(0, k4.appliedForce - cf * c.data.qvel[k4.dKey] * k4.act.key.playingLever);
      const d = dipOf(c, k4), Fg = (Feff / G) * 1000;
      if (i % 25 === 0) { rows.push(`${fmt(t)},${fmt(d * 1000)},${fmt(Fg)},${t < T ? 'down' : 'up'}`); (t < T ? down : up).push([d, Fg]); }
    }
    fs.mkdirSync('docs', { recursive: true });
    fs.writeFileSync('docs/touch-curve-C4.csv', rows.join('\n'));
    const at = (arr: [number, number][], mm: number) => { const near = arr.filter((p) => Math.abs(p[0] * 1000 - mm) < 0.15).map((p) => p[1]); return near.length ? near.reduce((x, y) => x + y) / near.length : NaN; };
    const peak = Math.max(...down.filter((p) => p[0] < k4.act.key.frontLever * Math.sin(k4.act.key.thetaLetoff) - 0.00002).map((p) => p[1]));
    const afterLo = at(down, 9.5);
    console.log(`  touch curve (2 mm/s, force on key, g): down@2mm ${fmt(at(down, 2))}, @6mm ${fmt(at(down, 6))}, before notch @8.3mm ${fmt(at(down, 8.3))}, let-off peak ${fmt(peak)}, after let-off @9.5mm ${fmt(afterLo)}; up@6mm ${fmt(at(up, 6))}, @2mm ${fmt(at(up, 2))} → docs/touch-curve-C4.csv`);
    // while the key is moving, MuJoCo's regularised Coulomb friction is a little below its static
    // limit, so the moving down/up weights sit ≈ 2–3 g inside the static DW/UW measured above
    s.range('touch curve: moving down-weight @2 mm (≈ DW − 3 g)', at(down, 2), 45, 54, 'g');
    s.range('touch curve: damper pickup (6 mm − 2 mm)', at(down, 6) - at(down, 2), 4, 14, 'g');
    s.range('touch curve: let-off notch (peak − 8.3 mm)', peak - at(down, 8.3), 5, 15, 'g');
    s.range('touch curve: force drop after let-off', peak - afterLo, 5, 25, 'g');
    s.range('touch curve: moving up-weight @2 mm (≈ UW + 3 g)', at(up, 2), 18, 31, 'g');
    s.check('touch curve: key returns to rest', fmt(dipOf(c, k4) * 1000) + ' mm', '< 0.5 mm', dipOf(c, k4) < 0.0005);
  }
  // ---------- soft-blow velocity map (constant force, 0.1 N steps) ----------
  {
    const forces: number[] = [], vels: number[] = [];
    for (let F = 0.9; F <= 2.01; F += 0.1) {
      const st = press(c, k4, F).find((e) => e.type === 'strike') as StrikeEvent | undefined;
      forces.push(F); vels.push(st && st.keyVel > 0 ? st.hammerVel : 0);
    }
    console.log('  soft blows: ' + forces.map((F, i) => `${fmt(F)}N→${fmt(vels[i])}`).join('  '));
    const sounding = vels.filter((x) => x > 0);
    const steps = sounding.slice(1).map((x, i) => x - sounding[i]);
    s.check('soft blows: velocity rises smoothly once sounding', sounding.map(fmt).join(','), 'monotonic, steps < 0.15 m/s', steps.every((d) => d > 0 && d < 0.15));
  }
  // ---------- pressing further back on the key needs more force (lever law) ----------
  {
    const k = k4, L = k.act.key.playingLever, back = 0.03;
    const dwAt = (lever: number) => {
      let lo = 20, hi = 120;
      for (let i = 0; i < 11; i++) {
        const m = (lo + hi) / 2;
        c.reset(); c.settle(0.2); c.piano.setDampersEnabled(false);
        k.appliedForce = (m / 1000) * G * (lever / L); // same torque as m grams at `lever`
        c.step(5000);
        if (dipOf(c, k) > 0.5 * k.act.key.dip) hi = m; else lo = m;
      }
      c.piano.setDampersEnabled(true);
      return hi;
    };
    const dw0 = dwAt(L), dwB = dwAt(L - back);
    s.range(`DW pressed ${back * 1000} mm further back / at the playing point`, dwB / dw0, 1.08, 1.2, '×');
  }
  // ---------- key-bottom (front-rail punching) compliance: how "pressing into the keybed" feels ----------
  {
    const comp: string[] = [];
    let prev = 0, mono = true;
    for (const F of [5, 10, 20, 40]) {
      c.reset(); c.settle(0.2); k4.appliedForce = F; c.step(600);
      const over = (dipOf(c, k4) - k4.act.key.dip) * 1000;
      comp.push(`${F} N→${fmt(over)} mm`);
      if (over < prev - 1e-4) mono = false; prev = over;
    }
    console.log('  key-bottom felt compression beyond the 10 mm dip (static): ' + comp.join(', '));
    s.check('key-bottom felt: firm, compresses more under more force', comp.join(', '), 'monotonic, ≤ 1 mm at 40 N', mono && prev <= 1.0);
  }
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
    // transient front-rail punching compression under random blows up to 40 N
    s.range('stress: max dip beyond the front rail', maxOver * 1000, -1, 1.25, 'mm');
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
