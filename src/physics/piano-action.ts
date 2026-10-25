/**
 * Per-key grand-action logic that MuJoCo's constraints can't express on their own:
 *  - escapement: the jack trips when the key reaches the let-off depth (switch off the jack tendon limit)
 *  - backcheck: engaged after let-off while the key is in its lower half, released on the way up
 *  - jack reset: when the key has returned to (almost) rest and the hammer is back on the rail
 *  - strike detection: the hammer reaching its string limit; velocity taken from the step before contact
 *  - damper events: note off when a lifted damper falls back on the string
 * Everything here depends only on simulated state → deterministic.
 */
import { DISABLED_LOWER, KeyAction, keyActions, feltImpact } from '../shared/piano-mjcf';
import { actionGeometry } from '../shared/keyboard';
import type { MJ } from './mujoco-loader';
import { SIM } from '../../config/sim.config';

export interface StrikeEvent {
  type: 'strike';
  midi: number;
  t: number; // s, simulated time of first hammer–string contact (interpolated within the step)
  hammerVel: number; // m/s, crown speed just before contact
  keyVel: number; // m/s, key front speed at that moment
  contactMs: number; // felt contact duration
  rebound: number; // rebound speed / impact speed
  peakForce: number; // N, peak felt force on the string
}
export interface DampEvent { type: 'damp'; midi: number; t: number }
export interface LetoffEvent { type: 'letoff'; midi: number; t: number; hammerGap: number; keyDip: number; hammerVel: number; keyVel: number }
export type PianoEvent = StrikeEvent | DampEvent | LetoffEvent;

/** steps a key action must rest before it may be put to sleep */
const PARK_STEPS = 50;

export interface KeyRuntime {
  act: KeyAction;
  midi: number;
  qKey: number; dKey: number; // qpos / dof addresses
  qHam: number; dHam: number;
  qDamp: number; // -1 if undamped
  tJack: number; tBack: number; // tendon ids
  jKey: number; jHam: number; // joint ids
  /** island sleeping: steps at rest so far, and whether the static forces are parked in joint springs */
  still: number; parked: boolean;
  escaped: boolean;
  backcheck: boolean;
  armed: boolean;
  sounding: boolean;
  damperLifted: boolean;
  prevHamVel: number;
  prevKeyVel: number;
  /** externally applied force at the playing point (N, + = down) */
  appliedForce: number;
}

export class PianoAction {
  keys: KeyRuntime[] = [];
  byMidi = new Map<number, KeyRuntime>();
  events: PianoEvent[] = [];
  A = actionGeometry();
  dt = SIM.physics.timestep.v;

  /** island sleeping enabled in the model (idle keys sleep) */
  private sleeping: boolean;
  constructor(private mj: MJ, private model: MJ) {
    this.sleeping = (model.opt.enableflags & mj.mjtEnableBit.mjENBL_SLEEP.value) !== 0;
    const id = (type: number, name: string) => mj.mj_name2id(model, type, name);
    const J = mj.mjtObj.mjOBJ_JOINT.value, T = mj.mjtObj.mjOBJ_TENDON.value;
    for (const act of keyActions()) {
      const m = act.key.midi;
      const jk = id(J, `key_${m}`);
      if (jk < 0) continue; // key not in this model
      const jh = id(J, `hammer_${m}`);
      const jd = id(J, `damper_${m}`);
      const rt: KeyRuntime = {
        act, midi: m,
        qKey: model.jnt_qposadr[jk], dKey: model.jnt_dofadr[jk],
        qHam: model.jnt_qposadr[jh], dHam: model.jnt_dofadr[jh],
        qDamp: jd >= 0 ? model.jnt_qposadr[jd] : -1,
        tJack: id(T, `jack_${m}`), tBack: id(T, `backcheck_${m}`),
        jKey: jk, jHam: jh, still: 0, parked: false,
        escaped: false, backcheck: false, armed: true, sounding: false, damperLifted: false,
        prevHamVel: 0, prevKeyVel: 0, appliedForce: 0,
      };
      this.keys.push(rt);
      this.byMidi.set(m, rt);
    }
  }

  /** Writes the applied key forces into qfrc_applied (call before mj_step). */
  applyForces(data: MJ) {
    const qpos = data.qpos, qfrc = data.qfrc_applied;
    const R = SIM.piano;
    const kS = R.repetitionSpringStiffness.v, cS = R.repetitionSpringDamping.v;
    const qvel = data.qvel;
    const c = SIM.piano.testFingerDamping.v;
    const tol = SIM.physics.sleepTolerance.v;
    for (const k of this.keys) {
      const a = k.act;
      // Island sleeping: MuJoCo freezes a resting key + hammer exactly where they are, but any
      // nonzero applied force keeps them awake. Once an action has rested for PARK_STEPS steps its
      // (then constant) spring forces are handed to stiff-free joint springs that give the very same
      // torque at the frozen pose, so it may sleep; contact with a finger wakes it, and the moment it
      // moves again the forces are computed here as usual.
      if (this.sleeping) {
        const slow = Math.abs(qvel[k.dKey]) < tol && Math.abs(qvel[k.dHam]) < tol && k.appliedForce === 0;
        if (k.parked) {
          if (slow) { qfrc[k.dKey] = 0; qfrc[k.dHam] = 0; continue; }
          this.unpark(k);
        }
        k.still = slow ? k.still + 1 : 0;
      }
      let tauKey = 0, tauHam = 0;
      if (k.appliedForce !== 0) {
        const L = a.key.playingLever;
        // virtual finger: commanded force minus fingertip damping, never pulling the key up
        const F = Math.max(0, k.appliedForce - c * qvel[k.dKey] * L);
        tauKey += F * L * Math.cos(qpos[k.qKey]);
      }
      // Let-off "notch": the jack tender meets the let-off button just before escapement.
      if (!k.escaped) {
        const th = qpos[k.qKey], band = R.letoffBumpTravel.v / a.key.frontLever;
        const u = (th - (a.key.thetaLetoff - band)) / band;
        if (u > 0) tauKey -= Math.min(1, u) * R.letoffBumpWeight.v * SIM.physics.gravity.v * a.key.playingLever;
      }
      // Repetition lever (double escapement). Its top rides with the wippen just above the jack
      // line (φ = k_j·θ + ε) until the drop screw stops it at φ_letoff − drop. The preloaded spring pushes
      // the knuckle up whenever the hammer is below that support, saturating at ~1.3× the hammer
      // weight; the reaction goes into the key through the same lever ratio (virtual work).
      const free = a.kJack * qpos[k.qKey] + a.repHeight < a.phiLetoff - a.repDrop; // lever not yet on its drop screw
      const phiRep = free ? a.kJack * qpos[k.qKey] + a.repHeight : a.phiLetoff - a.repDrop;
      const comp = phiRep - qpos[k.qHam];
      if (comp > 0) {
        // velocity of the hammer relative to the lever (the lever is stationary while on the drop screw)
        const Ld = qvel[k.dHam] - (free ? a.kJack * qvel[k.dKey] : 0);
        const tMax = R.repetitionSpringMaxFactor.v * a.hammerWeightTorque;
        // spring + lever felt damping; the total is bounded (a soft lever cannot kick the hammer back up)
        // lever felt damping (lossy both ways; stronger while the hammer comes down onto the lever)
        const t = Math.max(0, Math.min(1.5 * tMax, Math.min(tMax, kS * comp) - cS * (Ld < 0 ? Ld : 0.35 * Ld)));
        tauHam += t;
        tauKey -= a.kJack * t;
      }
      qfrc[k.dKey] = tauKey;
      qfrc[k.dHam] = tauHam;
      if (this.sleeping && k.still >= PARK_STEPS) { this.park(k, qpos, tauKey, tauHam); qfrc[k.dKey] = 0; qfrc[k.dHam] = 0; }
    }
  }

  /** spring stiffness used to carry a parked constant torque (N·m/rad: ~1e-7 of the action's own) */
  private static readonly PARK_K = 1e-6;
  private park(k: KeyRuntime, qpos: Float64Array, tauKey: number, tauHam: number) {
    const m = this.model, K = PianoAction.PARK_K, st = m.jnt_stiffness, qs = m.qpos_spring;
    // passive spring torque −K·(q − q_ref) equals τ at the current pose
    st[k.jKey] = K; qs[k.qKey] = qpos[k.qKey] + tauKey / K;
    st[k.jHam] = K; qs[k.qHam] = qpos[k.qHam] + tauHam / K;
    k.parked = true;
  }
  private unpark(k: KeyRuntime) {
    const st = this.model.jnt_stiffness;
    st[k.jKey] = 0; st[k.jHam] = 0;
    k.parked = false; k.still = 0;
  }

  /** Runs the escapement/backcheck/strike logic (call after mj_step). */
  update(data: MJ, t: number) {
    const qpos = data.qpos, qvel = data.qvel;
    const range = this.model.tendon_range, frictionloss = this.model.dof_frictionloss;
    for (const k of this.keys) {
      const a = k.act;
      const th = qpos[k.qKey], ph = qpos[k.qHam];
      const thB = a.key.thetaBottom;
      // escapement
      if (!k.escaped && th >= a.key.thetaLetoff) {
        k.escaped = true;
        range[2 * k.tJack] = DISABLED_LOWER;
        // the trip is detected at the end of the step; report the state interpolated back to the
        // instant the key actually crossed the let-off depth
        const w = Math.max(qvel[k.dKey], 1e-6), back = Math.min(this.dt, (th - a.key.thetaLetoff) / w);
        const phAt = ph - qvel[k.dHam] * back, thAt = th - w * back;
        const crownGap = this.A.crownTop(a.phiStrike) - this.A.crownTop(phAt);
        this.events.push({ type: 'letoff', midi: k.midi, t: t - back, hammerGap: crownGap, keyDip: a.key.frontLever * Math.sin(thAt), hammerVel: qvel[k.dHam] * a.rCrown, keyVel: qvel[k.dKey] * a.key.frontLever });
      }
      // backcheck: catches the hammer while the key is (nearly) down; the hammer is released as
      // soon as the key rises ~1.5 mm because the backcheck moves away with the key's back end
      if (k.escaped && !k.backcheck && th >= 0.85 * thB && ph - a.kBack * th >= a.backLower) {
        k.backcheck = true;
        range[2 * k.tBack] = a.backLower;
      } else if (k.backcheck && th < 0.85 * thB) {
        k.backcheck = false;
        range[2 * k.tBack] = DISABLED_LOWER;
      }
      // the hammer tail is held by friction only while it actually rests on the backcheck leather
      const onCheck = k.backcheck && ph - a.kBack * th - a.backLower < 0.01;
      frictionloss[k.dHam] = onCheck ? SIM.piano.backcheckFriction.v : 0;
      // jack reset
      // jack reset (double escapement): once the key has risen above the let-off point and the
      // repetition lever holds the knuckle above the jack top, the jack slips back under it.
      if (k.escaped && !k.backcheck && th <= a.key.thetaLetoff - 0.05 * thB && ph - a.kJack * th >= 0.0005) {
        k.escaped = false;
        range[2 * k.tJack] = 0;
      }
      // Hammer reaches the string: resolve the felt impact (nonlinear felt law with hysteresis,
      // integrated in microsecond substeps), put the hammer back on the string line moving away
      // with the rebound speed. Contact time and peak force are reported with the strike.
      if (ph >= a.phiStrike && qvel[k.dHam] > 0) {
        const w0 = Math.max(k.prevHamVel, qvel[k.dHam]);
        const v0 = w0 * a.rCrown;
        const imp = feltImpact(v0, a.felt.mEff, a.felt.K, a.felt.p, a.felt.alpha);
        const tCross = t - Math.min(this.dt, (ph - a.phiStrike) / Math.max(w0, 1e-6));
        qpos[k.qHam] = a.phiStrike - 1e-5;
        qvel[k.dHam] = imp.v1 / a.rCrown;
        if (k.armed) {
          k.armed = false;
          k.sounding = true;
          this.events.push({
            type: 'strike', midi: k.midi, t: tCross, hammerVel: v0, keyVel: k.prevKeyVel * a.key.frontLever,
            contactMs: imp.T * 1000, rebound: -imp.v1 / v0, peakForce: imp.Fmax,
          });
        }
      } else if (!k.armed && ph < a.phiStrike - 0.02) {
        k.armed = true;
      }
      // dampers
      if (k.qDamp >= 0) {
        const z = qpos[k.qDamp];
        if (!k.damperLifted && z > 0.0006) k.damperLifted = true;
        else if (k.damperLifted && z < 0.0002) {
          k.damperLifted = false;
          if (k.sounding) { k.sounding = false; this.events.push({ type: 'damp', midi: k.midi, t }); }
        }
      }
      k.prevHamVel = qvel[k.dHam];
      k.prevKeyVel = qvel[k.dKey];
    }
  }

  /** Restores every key's latch state and tendon ranges (after mj_resetData). */
  resetState() {
    const range = this.model.tendon_range;
    for (const k of this.keys) {
      k.escaped = false; k.backcheck = false; k.armed = true; k.sounding = false; k.damperLifted = false;
      k.prevHamVel = 0; k.prevKeyVel = 0; k.appliedForce = 0;
      if (k.parked) this.unpark(k);
      k.still = 0;
      range[2 * k.tJack] = 0;
      range[2 * k.tBack] = DISABLED_LOWER;
      this.model.dof_frictionloss[k.dHam] = 0;
    }
    this.events = [];
  }

  /** Disables all dampers (as with the sustain pedal down) — used by touchweight tests. */
  setDampersEnabled(enabled: boolean) {
    const range = this.model.tendon_range;
    const T = this.mj.mjtObj.mjOBJ_TENDON.value;
    for (const k of this.keys) {
      if (k.qDamp < 0) continue;
      const tid = this.mj.mj_name2id(this.model, T, `damperlift_${k.midi}`);
      range[2 * tid] = enabled ? k.act.damperLower : DISABLED_LOWER;
    }
  }
}
