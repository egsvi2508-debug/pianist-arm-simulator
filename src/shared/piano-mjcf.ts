/**
 * MJCF generation for the keyboard and simplified grand action. Pure function of the config;
 * used by tools/build-model.ts for both the piano-only model and the arm scene, so a key
 * behaves identically in both.
 *
 * Every key = 2–3 bodies: key lever (hinge at the balance rail), hammer (hinge at the flange),
 * damper (vertical slide; keys up to F6). The couplings between them are UNILATERAL
 * constraints expressed as limited fixed tendons (linear combinations of joint angles):
 *
 *   jack       φ_h − k_j·θ ≥ 0            hammer rests on the jack; switched off at let-off
 *   backcheck  φ_h − k_b·θ ≥ φ_c − k_b·θ_b  catches the rebounding hammer while the key is down
 *   rest rail  φ_h ≥ φ_rail                 hammer rest rail (0.5 mm below the jack rest)
 *   damper     z_d − c·θ ≥ −c·θ_pick        key tail lifts the damper from ~45 % of the dip
 *   string     φ_h ≤ φ_strike               the hammer's upper joint limit (soft, partly elastic)
 *
 * Unilateral tendon limits produce exactly the constraint forces a contact would (same lever
 * ratios by virtual work: k_j = dφ/dθ), but avoid hundreds of internal contacts, so collision
 * detection only has to deal with fingers touching keys. Switching the jack/backcheck on and
 * off at let-off/reset is done by the physics core (src/physics/piano-action.ts) by editing
 * the tendon's lower range — a documented simplification of the jack tender/let-off button.
 */
import { SIM } from '../../config/sim.config';
import { actionGeometry, buildKeys, KeyGeom, keyboardLeftX } from './keyboard';

const P = SIM.piano;
const f = (x: number) => (Math.abs(x) < 1e-12 ? '0' : Number(x.toPrecision(7)).toString());
const v3 = (a: number, b: number, c: number) => `${f(a)} ${f(b)} ${f(c)}`;

/** Contact bit allocation (contype/conaffinity). Fingers: contype 1. Key/case surfaces: conaffinity 1. */
export const BITS = { finger: 1, keySurface: 1 };

/** Large negative lower range that effectively disables a tendon limit. */
export const DISABLED_LOWER = -100;

interface Part { m: number; c: [number, number, number]; I: [number, number, number] }
/** Composite inertia of parts → mass, CoM and full inertia about the CoM. */
function composite(parts: Part[]) {
  const M = parts.reduce((s, p) => s + p.m, 0);
  const c = [0, 0, 0] as [number, number, number];
  for (const p of parts) for (let i = 0; i < 3; i++) c[i] += (p.m * p.c[i]) / M;
  let ixx = 0, iyy = 0, izz = 0, ixy = 0, ixz = 0, iyz = 0;
  for (const p of parts) {
    const d = [p.c[0] - c[0], p.c[1] - c[1], p.c[2] - c[2]];
    ixx += p.I[0] + p.m * (d[1] * d[1] + d[2] * d[2]);
    iyy += p.I[1] + p.m * (d[0] * d[0] + d[2] * d[2]);
    izz += p.I[2] + p.m * (d[0] * d[0] + d[1] * d[1]);
    ixy -= p.m * d[0] * d[1];
    ixz -= p.m * d[0] * d[2];
    iyz -= p.m * d[1] * d[2];
  }
  return { M, c, full: [ixx, iyy, izz, ixy, ixz, iyz] };
}
const boxI = (m: number, sx: number, sy: number, sz: number): [number, number, number] => [
  (m * (sy * sy + sz * sz)) / 12, (m * (sx * sx + sz * sz)) / 12, (m * (sx * sx + sy * sy)) / 12,
];

export interface KeyAction {
  key: KeyGeom;
  leadMass: number; // kg, placed at leadY (key-local)
  leadY: number;
  keyMass: number;
  keyCom: [number, number, number];
  keyFullInertia: number[];
  keyInertiaAboutPivot: number; // kg m² about the balance-rail axis
  hammerMass: number;
  hammerCom: [number, number];
  hammerInertiaAboutFlange: number;
  frictionTorque: number; // N m
  /** jack ratio dφ/dθ and the hammer angles that matter */
  kJack: number;
  kBack: number;
  backLower: number;
  phiRail: number;
  phiLetoff: number;
  phiStrike: number;
  phiCheck: number;
  /** hammer-felt impact law F = K δ^p (1 + α δ̇) at the crown; m_eff = I/rCrown² */
  felt: { K: number; p: number; alpha: number; mEff: number };
  /** hammer weight torque about the flange (N m) */
  hammerWeightTorque: number;
  /** repetition-lever drop and height above the jack, as hammer angles (rad) */
  repDrop: number;
  repHeight: number;
  /** distance flange → crown centre (crown speed = φ̇·rCrown) */
  rCrown: number;
  damperMass: number;
  damperC: number;
  damperLower: number;
  tailY: number;
  /** reflected mass at the key front from key + hammer (kg) — for reference */
  effectiveMassAtFront: number;
}

export function keyActions(keys = buildKeys()): KeyAction[] {
  const A = actionGeometry();
  const g = SIM.physics.gravity.v;
  return keys.map((k) => {
    const yBal = k.pivot[1];
    const stickW = k.black ? P.blackBaseWidth.v : P.whiteKeyPitch.v - P.keyGap.v;
    const h = P.keyStickHeight.v;
    const yFront = -yBal; // sticks run from the front rail to the key end
    const yBack = P.balanceRailToKeyEnd.v;
    const len = yBack - yFront;
    const stickM = P.woodDensity.v * stickW * h * len;
    const parts: Part[] = [{ m: stickM, c: [0, 0.5 * (yFront + yBack), h / 2], I: boxI(stickM, stickW, len, h) }];
    if (k.black) {
      const bm = 1300 * P.blackBaseWidth.v * P.blackVisibleLength.v * P.blackHeightAboveWhite.v * 0.85; // ebony/phenolic ≈ 1300 kg/m³
      const yc = P.whiteVisibleLength.v - P.blackVisibleLength.v / 2 - yBal;
      parts.push({ m: bm, c: [0, yc, h + P.blackHeightAboveWhite.v / 2], I: boxI(bm, P.blackBaseWidth.v, P.blackVisibleLength.v, P.blackHeightAboveWhite.v) });
    } else {
      const tm = 1190 * (P.whiteKeyPitch.v - P.keyGap.v) * P.whiteVisibleLength.v * P.keyTopThickness.v * 0.8; // acrylic ≈ 1190 kg/m³
      parts.push({ m: tm, c: [0, P.whiteVisibleLength.v / 2 - yBal, h - P.keyTopThickness.v / 2], I: boxI(tm, 0.022, 0.15, 0.003) });
    }
    const dCap = A.yCap - yBal;
    parts.push({ m: P.wippenEquivalentMass.v, c: [0, dCap, h + 0.03], I: [1e-7, 1e-7, 1e-7] });

    // Hammer
    const headM = k.hammerHeadMass;
    const shankM = P.hammerShankMass.v;
    const hamM = headM + shankM;
    const hamCmY = (headM * A.rH + shankM * A.rH * 0.45) / hamM;
    const hamCmZ = (headM * A.crownAbove * 0.6) / hamM;
    const Iham = headM * (A.rH ** 2 + A.crownAbove ** 2) + (shankM * A.rH ** 2) / 3;
    const kJack = A.phiLetoff / k.thetaLetoff; // secant ratio: exact at rest and at let-off
    const tauHammer = hamM * g * hamCmY; // hammer weight torque about its flange
    // Static torque about the balance rail (+ = key front down). Gravity on a part at local y: −m g y.
    let tau = 0;
    for (const p of parts) tau += -p.m * g * p.c[1];
    tau += -kJack * tauHammer; // virtual work: hammer weight reflected through the jack
    const BW = (P.downWeight.v + P.upWeight.v) / 2 + P.balanceAllowance.v;
    const tauLead = -BW * g * k.playingLever - tau;
    const yLeadFront = P.leadPositionFromFront.v - yBal;
    let leadMass: number, leadY: number;
    if (tauLead >= 0) { leadMass = tauLead / (g * -yLeadFront); leadY = yLeadFront; }
    else { leadY = yBack - 0.03; leadMass = -tauLead / (g * leadY); }
    const leadI = (leadMass * 0.019 * 0.019) / 8;
    parts.push({ m: leadMass, c: [0, leadY, h / 2], I: [leadI, leadI, leadI] });
    const comp = composite(parts);
    const Ipivot = comp.full[0] + comp.M * (comp.c[1] ** 2 + comp.c[2] ** 2);

    const F = (P.downWeight.v - P.upWeight.v) / 2 - P.frictionAllowance.v;
    const tailY = yBack - 0.012;
    const damperMass = k.damped ? (P.damperEquivalentMass.v * k.playingLever) / tailY : 0;
    const thetaPick = P.damperLiftFraction.v * k.thetaBottom;
    // backcheck: catch angle moves with the key; ratio = backcheck lever / hammer-tail radius
    const rTail = A.rH + 0.004;
    const kBack = (A.yF + rTail - yBal) / rTail;
    const backLower = A.phiCheck - kBack * k.thetaBottom;
    const phiRail = -P.hammerRestRailGap.v / 0.06; // rail sits 60 mm from the flange
    const rCrown = Math.hypot(A.rH, A.crownAbove); // flange → crown centre
    return {
      key: k, leadMass, leadY, keyMass: comp.M, keyCom: comp.c, keyFullInertia: comp.full,
      keyInertiaAboutPivot: Ipivot, hammerMass: hamM, hammerCom: [hamCmY, hamCmZ], hammerInertiaAboutFlange: Iham,
      frictionTorque: F * g * k.playingLever,
      kJack, kBack, backLower, phiRail, phiLetoff: A.phiLetoff, phiStrike: A.phiStrike, phiCheck: A.phiCheck, rCrown,
      damperMass, damperC: tailY, damperLower: -tailY * thetaPick, tailY,
      felt: feltParams(k.midi, Iham / (rCrown * rCrown)),
      hammerWeightTorque: tauHammer,
      repDrop: P.repetitionDrop.v / Math.hypot(A.rH, A.crownAbove),
      repHeight: P.repetitionLeverHeight.v / Math.hypot(A.rH, A.crownAbove),
      effectiveMassAtFront: (Ipivot + kJack * kJack * Iham) / (k.frontLever * k.frontLever),
    };
  });
}

/**
 * Hammer–felt impact against a rigid string: m ẍ = −K x^p (1 + α ẋ), x = felt compression.
 * Integrated with small fixed substeps. Returns contact time, rebound speed, peak force.
 */
export function feltImpact(v0: number, mEff: number, K: number, p: number, alpha: number) {
  let x = 0, v = Math.max(v0, 1e-4), t = 0, Fmax = 0, xmax = 0;
  const h = 2e-6;
  for (let i = 0; i < 200000; i++) {
    const a1 = -(K * Math.pow(Math.max(x, 0), p) * (1 + alpha * v)) / mEff;
    const vMid = v + 0.5 * h * a1, xMid = x + 0.5 * h * v;
    const a2 = -(K * Math.pow(Math.max(xMid, 0), p) * (1 + alpha * vMid)) / mEff;
    v += h * a2; x += h * vMid; t += h;
    const F = K * Math.pow(Math.max(x, 0), p) * (1 + alpha * v);
    if (F > Fmax) Fmax = F;
    if (x > xmax) xmax = x;
    if (x <= 0 && t > h) break;
  }
  return { T: t, v1: v, Fmax, xmax }; // v1 < 0: moving away from the string
}

/** Per-key felt law: exponent graded by register, K calibrated to the target contact time at 2 m/s. */
export function feltParams(midi: number, mEff: number) {
  const lo = P.lowestMidi.v, hi = P.highestMidi.v, u = (midi - lo) / (hi - lo);
  const p = P.feltExponentBass.v + (P.feltExponentTreble.v - P.feltExponentBass.v) * u;
  const Tt = P.contactTimeBass.v * Math.pow(P.contactTimeTreble.v / P.contactTimeBass.v, u);
  const alpha = P.feltHysteresis.v;
  let a = 1, b = 1e16; // bisection on log K
  for (let i = 0; i < 60; i++) {
    const K = Math.sqrt(a * b);
    if (feltImpact(2.0, mEff, K, p, alpha).T > Tt) a = K; else b = K;
  }
  return { K: Math.sqrt(a * b), p, alpha, mEff };
}

export interface PianoXml { defaults: string; asset: string; worldbody: string; tendon: string }

/** Generates the MJCF fragments for the keys in [lo, hi]. */
export function pianoMjcf(lo: number, hi: number): PianoXml {
  const A = actionGeometry();
  const acts = keyActions().filter((a) => a.key.midi >= lo && a.key.midi <= hi);
  const h = P.keyStickHeight.v;
  const [frT, frD] = P.frontRailFelt.v;
  const [brT, brD] = P.backRailFelt.v;
  const [jT, jD] = P.jackContact.v;
  const [sT, sD] = P.stringContact.v;
  const [bT, bD] = P.backcheckContact.v;
  void brT; void brD;
  const defaults = `
    <default class="piano">
      <geom contype="0" conaffinity="0" condim="3" group="2" rgba="0.9 0.9 0.85 1"/>
      <joint limited="true" armature="0" solimplimit="0.95 0.99 0.0005 0.5 2"/>
      <tendon limited="true" solimplimit="0.95 0.99 0.0005 0.5 2" width="0.0005" rgba="0.3 0.3 0.8 1"/>
      <default class="keysurf"><geom conaffinity="${BITS.keySurface}" condim="3" friction="0.7 0.005 0.0001" solref="0.002 1" solimp="0.95 0.99 0.0005 0.5 2" priority="1" group="1"/></default>
      <default class="keyjoint"><joint solreflimit="${f(frT)} ${f(frD)}" solreffriction="${f(P.bushingFrictionStiffness.v[0])} ${f(P.bushingFrictionStiffness.v[1])}" solimpfriction="0.95 0.99 0.0001 0.5 2"/></default>
      <default class="hammerjoint"><joint solreflimit="${f(sT)} ${f(sD)}" solreffriction="0.002 1" solimpfriction="0.95 0.99 0.0001 0.5 2"/></default>
      <default class="damperjoint"><joint solreflimit="0.004 1"/></default>
      <default class="jack"><tendon solreflimit="${f(jT)} ${f(jD)}"/></default>
      <default class="backcheck"><tendon solreflimit="${f(bT)} ${f(bD)}" solreffriction="0.002 1" solimpfriction="0.95 0.99 0.0001 0.5 2"/></default>
      <default class="restrail"><tendon solreflimit="0.004 0.7"/></default>
      <default class="damperlift"><tendon solreflimit="0.003 1"/></default>
    </default>`;

  const assets: string[] = [];
  const bodies: string[] = [];
  const tendons: string[] = [];
  for (const a of acts) {
    const k = a.key;
    const yBal = k.pivot[1];
    const name = `${k.midi}`;
    const [px, py, pz] = k.pivot;
    // ---------- key lever ----------
    const geoms: string[] = [];
    if (!k.black) {
      const hd = k.head!, tl = k.tail;
      geoms.push(`<geom name="keyhead_${name}" class="keysurf" type="box" pos="${v3((hd.x0 + hd.x1) / 2 - px, (hd.y0 + hd.y1) / 2 - yBal, h - 0.006)}" size="${v3((hd.x1 - hd.x0) / 2, (hd.y1 - hd.y0) / 2, 0.006)}"/>`);
      geoms.push(`<geom name="keytail_${name}" class="keysurf" type="box" pos="${v3((tl.x0 + tl.x1) / 2 - px, (tl.y0 + tl.y1) / 2 - yBal, h - 0.006)}" size="${v3((tl.x1 - tl.x0) / 2, (tl.y1 - tl.y0) / 2, 0.006)}"/>`);
    } else {
      // tapered prism with a sloped front (convex mesh)
      const tl = k.tail;
      const hb = (tl.x1 - tl.x0) / 2, ht = P.blackTopWidth.v / 2;
      const y0 = tl.y0 - yBal, y1 = tl.y1 - yBal, yb = y0 + P.blackFrontBevel.v;
      const z0 = h - 0.002, z1 = h + P.blackHeightAboveWhite.v;
      const verts = [
        [-hb, y0, z0], [hb, y0, z0], [-hb, y1, z0], [hb, y1, z0],
        [-ht, yb, z1], [ht, yb, z1], [-ht, y1, z1], [ht, y1, z1],
      ];
      assets.push(`<mesh name="blackkey_${name}" vertex="${verts.map((p) => v3(p[0], p[1], p[2])).join('  ')}"/>`);
      geoms.push(`<geom name="keyblack_${name}" class="keysurf" type="mesh" mesh="blackkey_${name}"/>`);
    }
    bodies.push(`
    <body name="key_${name}" pos="${v3(px, py, pz)}" childclass="piano">
      <inertial pos="${v3(a.keyCom[0], a.keyCom[1], a.keyCom[2])}" mass="${f(a.keyMass)}" fullinertia="${a.keyFullInertia.map(f).join(' ')}"/>
      <joint name="key_${name}" class="keyjoint" type="hinge" axis="1 0 0" range="0 ${f(k.thetaBottom)}" frictionloss="${f(a.frictionTorque)}" damping="${f(P.keyJointDamping.v)}"/>
      ${geoms.join('\n      ')}
    </body>`);
    // ---------- hammer ----------
    const Icm = Math.max(1e-8, a.hammerInertiaAboutFlange - a.hammerMass * (a.hammerCom[0] ** 2 + a.hammerCom[1] ** 2));
    bodies.push(`
    <body name="hammer_${name}" pos="${v3(px, A.yF, A.zF)}" childclass="piano">
      <inertial pos="${v3(0, a.hammerCom[0], a.hammerCom[1])}" mass="${f(a.hammerMass)}" diaginertia="${f(Icm)} ${f(Icm)} ${f(Icm * 0.05)}"/>
      <joint name="hammer_${name}" class="hammerjoint" type="hinge" axis="1 0 0" range="-0.3 ${f(a.phiStrike + 0.06)}" damping="${f(P.hammerFlangeDamping.v)}"/>
    </body>`);
    tendons.push(`<fixed name="jack_${name}" class="jack" range="0 10"><joint joint="hammer_${name}" coef="1"/><joint joint="key_${name}" coef="${f(-a.kJack)}"/></fixed>`);
    tendons.push(`<fixed name="backcheck_${name}" class="backcheck" range="${f(DISABLED_LOWER)} 10"><joint joint="hammer_${name}" coef="1"/><joint joint="key_${name}" coef="${f(-a.kBack)}"/></fixed>`);
    tendons.push(`<fixed name="restrail_${name}" class="restrail" range="${f(a.phiRail)} 10"><joint joint="hammer_${name}" coef="1"/></fixed>`);
    // ---------- damper ----------
    if (k.damped) {
      bodies.push(`
    <body name="damper_${name}" pos="${v3(px, yBal + a.tailY, A.stringZ + 0.01)}" childclass="piano">
      <inertial pos="0 0 0" mass="${f(a.damperMass)}" diaginertia="2e-6 2e-6 1e-6"/>
      <joint name="damper_${name}" class="damperjoint" type="slide" axis="0 0 1" range="0 ${f(P.damperTravelLimit.v)}" stiffness="${f(P.damperSpringRate.v)}" springref="0"/>
    </body>`);
      tendons.push(`<fixed name="damperlift_${name}" class="damperlift" range="${f(a.damperLower)} 10"><joint joint="damper_${name}" coef="1"/><joint joint="key_${name}" coef="${f(-a.damperC)}"/></fixed>`);
    }
  }
  const xL = keyboardLeftX(), xR = -xL;
  const fixed = `
    <body name="case_front" childclass="piano">
      <geom name="keyslip" class="keysurf" type="box" pos="${v3(0, -0.012, A.H - 0.004 - P.keySlipHeight.v / 2)}" size="${v3(xR + P.cheekBlockWidth.v, 0.01, P.keySlipHeight.v / 2)}"/>
      <geom name="fallboard" class="keysurf" type="box" pos="${v3(0, P.fallboardFrontY.v + 0.01, A.H + 0.06)}" size="${v3(xR, 0.01, 0.06)}"/>
      <geom name="cheek_l" class="keysurf" type="box" pos="${v3(xL - P.cheekBlockWidth.v / 2, 0.08, A.H + 0.01)}" size="${v3(P.cheekBlockWidth.v / 2, 0.1, 0.035)}"/>
      <geom name="cheek_r" class="keysurf" type="box" pos="${v3(xR + P.cheekBlockWidth.v / 2, 0.08, A.H + 0.01)}" size="${v3(P.cheekBlockWidth.v / 2, 0.1, 0.035)}"/>
    </body>`;
  return { defaults, asset: assets.join('\n    '), worldbody: bodies.join('') + fixed, tendon: tendons.join('\n    ') };
}
