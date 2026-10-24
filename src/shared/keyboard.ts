/**
 * Keyboard layout and grand-action geometry, derived purely from config/sim.config.ts.
 * Shared by the MJCF builder (tools/build-model.ts), the physics core and the renderer,
 * so all three agree to the micrometre.
 *
 * Frame: z up, x bass→treble, +y away from the player, white-key front edge at y = 0.
 */
import { SIM } from '../../config/sim.config';

const P = SIM.piano;
export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const WHITE_CLASSES = [0, 2, 4, 5, 7, 9, 11];

export function noteName(midi: number): string {
  return NOTE_NAMES[midi % 12] + (Math.floor(midi / 12) - 1);
}
export function midiFromName(name: string): number {
  const m = /^([A-G]#?)(-?\d)$/.exec(name);
  if (!m) throw new Error(`bad note ${name}`);
  return NOTE_NAMES.indexOf(m[1]) + (Number(m[2]) + 1) * 12;
}
export function isBlack(midi: number): boolean {
  return !WHITE_CLASSES.includes(midi % 12);
}

export interface KeyGeom {
  midi: number;
  name: string;
  black: boolean;
  /** x of the key's centre line (head centre for white keys, body centre for black keys) */
  xCenter: number;
  /** white: head [x0,x1] spans the full pitch minus gap; tail [x0,x1] between black neighbours */
  head?: { x0: number; x1: number; y0: number; y1: number };
  tail: { x0: number; x1: number; y0: number; y1: number };
  /** black key top width / base width etc. come from config */
  topZ: number;
  /** pivot (balance rail) position in world */
  pivot: [number, number, number];
  /** distance from pivot to the key's playing point (touchweight point) along -y */
  playingLever: number;
  /** distance from pivot to the key's front edge along -y */
  frontLever: number;
  /** key angle at the bottom of the dip (rad) */
  thetaBottom: number;
  /** key angle at let-off (rad) */
  thetaLetoff: number;
  /** dip at the front edge (m) */
  dip: number;
  hammerHeadMass: number;
  damped: boolean;
}

export const whiteCount = (): number => {
  let n = 0;
  for (let m = P.lowestMidi.v; m <= P.highestMidi.v; m++) if (!isBlack(m)) n++;
  return n;
};

/** Left edge of the keyboard so that the 52 white keys are centred on x = 0. */
export const keyboardLeftX = (): number => -(whiteCount() * P.whiteKeyPitch.v) / 2;

/** Index of a white key counted from A0 = 0. */
function whiteIndex(midi: number): number {
  let n = 0;
  for (let m = P.lowestMidi.v; m < midi; m++) if (!isBlack(m)) n++;
  return n;
}

/**
 * Black-key slot positions inside an octave group, "equal tails" layout: within C–E the three
 * white tails are equal, within F–B the four white tails are equal. This is how real
 * keyboards are cut (black keys are not centred on the white-key gaps).
 * Returns [slotLeft, slotRight] relative to the left edge of the group.
 */
function blackSlot(cls: number): { group: 'CE' | 'FB'; s0: number; s1: number } {
  const p = P.whiteKeyPitch.v;
  const slot = P.blackBaseWidth.v + P.keyGap.v;
  if (cls === 1 || cls === 3) {
    const t = (3 * p - 2 * slot) / 3;
    const k = cls === 1 ? 0 : 1;
    return { group: 'CE', s0: t + k * (t + slot), s1: t + k * (t + slot) + slot };
  }
  const t = (4 * p - 3 * slot) / 4;
  const k = cls === 6 ? 0 : cls === 8 ? 1 : 2;
  return { group: 'FB', s0: t + k * (t + slot), s1: t + k * (t + slot) + slot };
}

/** Left edge (x) of the C or F group that contains midi. */
function groupLeft(midi: number, group: 'CE' | 'FB'): number {
  const cls = midi % 12;
  const root = midi - cls + (group === 'CE' ? 0 : 5);
  // root may be below A0 for the lowest group (A0, A#0, B0 belong to the F–B group starting at F-1).
  const p = P.whiteKeyPitch.v;
  const wi = whiteIndexSigned(root);
  return keyboardLeftX() + wi * p;
}
function whiteIndexSigned(midi: number): number {
  if (midi >= P.lowestMidi.v) return whiteIndex(midi);
  let n = 0;
  for (let m = midi; m < P.lowestMidi.v; m++) if (!isBlack(m)) n--;
  return n;
}

/** The fixed action geometry shared by all keys (hammer row, capstan line, strings). */
export function actionGeometry() {
  const H = P.keyTopHeightAboveFloor.v;
  const pivotZ = H - P.keyStickHeight.v;
  const yBalW = P.keyFrontToBalanceRail.v;
  const yCap = yBalW + P.balanceRailToCapstan.v;
  const zF = H + P.hammerFlangeHeight.v;
  const rH = P.hammerStrikeRadius.v;
  const hk = P.knuckleDrop.v;
  const rho = P.knuckleRadius.v;
  const crownR = 0.006; // radius of the hammer crown (capsule) — visual/contact shape
  const crownAbove = P.hammerHeadHeight.v * 0.62 - crownR; // crown centre above shank line
  const crownTopRest = zF + crownAbove + crownR;
  const stringZ = crownTopRest + P.blowDistance.v; // bottom of string
  // White-key let-off angle and corresponding hammer angle:
  const dipW = P.keyDip.v;
  const leverW = yBalW; // front edge lever (front edge at y = 0)
  const thetaBottomW = Math.asin(dipW / leverW);
  const thetaLetoffW = Math.asin((dipW - P.aftertouch.v) / leverW);
  // Hammer angle at which the crown top is letOffDistance below the string:
  const crownTop = (phi: number) => zF + rH * Math.sin(phi) + (crownAbove) * Math.cos(phi) + crownR;
  const solve = (f: (x: number) => number, target: number, lo: number, hi: number) => {
    for (let i = 0; i < 80; i++) {
      const mid = 0.5 * (lo + hi);
      if (f(mid) < target) lo = mid; else hi = mid;
    }
    return 0.5 * (lo + hi);
  };
  const phiLetoff = solve(crownTop, stringZ - P.letOffDistance.v, 0, 0.8);
  const phiStrike = solve(crownTop, stringZ, 0, 0.9);
  const phiCheck = solve(crownTop, stringZ - P.checkingDistance.v, 0, 0.8);
  // Jack top rise at white-key let-off (jack is a post on the key at the capstan line):
  const dCap = yCap - yBalW;
  // jack top point relative to pivot: (dCap, zJack - pivotZ); rotating by theta raises it by:
  const zJackRel = zF - hk - rho - pivotZ; // at rest the knuckle bottom sits on the jack top
  const jackRise = (theta: number) => dCap * Math.sin(theta) + zJackRel * (Math.cos(theta) - 1);
  // Knuckle bottom rise for hammer angle phi, knuckle centre at (rK, -hk) in shank frame:
  // z_c = zF + rK sin(phi) - hk cos(phi); bottom = z_c - rho
  // Solve rK so knuckle bottom rise == jack rise at let-off.
  const rise = jackRise(thetaLetoffW);
  const rK = (rise + hk * (Math.cos(phiLetoff) - 1)) / Math.sin(phiLetoff);
  const yF = yCap - rK; // knuckle centre sits over the jack at rest
  return {
    crownTop,
    H, pivotZ, yBalW, yCap, zF, yF, rH, rK, hk, rho, crownR, crownAbove, crownTopRest, stringZ,
    thetaBottomW, thetaLetoffW, phiLetoff, phiStrike, phiCheck, zJackRel, dCap,
    actionRatio: P.blowDistance.v / P.keyDip.v,
  };
}

export function buildKeys(): KeyGeom[] {
  const A = actionGeometry();
  const p = P.whiteKeyPitch.v;
  const g = P.keyGap.v;
  const yBlackFront = P.whiteVisibleLength.v - P.blackVisibleLength.v;
  const keys: KeyGeom[] = [];
  const lo = P.lowestMidi.v, hi = P.highestMidi.v;
  for (let m = lo; m <= hi; m++) {
    const black = isBlack(m);
    const frac = (m - lo) / (hi - lo);
    const hammerHeadMass = P.hammerHeadMassBass.v + (P.hammerHeadMassTreble.v - P.hammerHeadMassBass.v) * frac;
    const damped = m <= P.highestDampedMidi.v;
    if (!black) {
      const x0 = keyboardLeftX() + whiteIndex(m) * p;
      const x1 = x0 + p;
      // tail: bounded by black neighbour slots (if any)
      let t0 = x0 + g / 2, t1 = x1 - g / 2;
      const cls = m % 12;
      const left = m - 1, right = m + 1;
      if (left >= lo && isBlack(left)) {
        const s = blackSlot(left % 12);
        t0 = groupLeft(left, s.group) + s.s1 + g / 2 - g / 2; // slot already includes the gap
      }
      if (right <= hi && isBlack(right)) {
        const s = blackSlot(right % 12);
        t1 = groupLeft(right, s.group) + s.s0;
      }
      void cls;
      const thetaBottom = A.thetaBottomW;
      keys.push({
        midi: m, name: noteName(m), black: false, xCenter: 0.5 * (x0 + x1),
        head: { x0: x0 + g / 2, x1: x1 - g / 2, y0: 0, y1: yBlackFront },
        tail: { x0: t0, x1: t1, y0: yBlackFront, y1: P.whiteVisibleLength.v },
        topZ: A.H,
        pivot: [0.5 * (x0 + x1), A.yBalW, A.pivotZ],
        playingLever: A.yBalW - P.playingPointFromFront.v,
        frontLever: A.yBalW,
        thetaBottom, thetaLetoff: A.thetaLetoffW,
        dip: P.keyDip.v,
        hammerHeadMass, damped,
      });
    } else {
      const s = blackSlot(m % 12);
      const gx = groupLeft(m, s.group);
      const x0 = gx + s.s0 + g / 2, x1 = gx + s.s1 - g / 2;
      const yBal = A.yBalW + P.blackBalanceRailOffset.v;
      const dCapB = A.yCap - yBal;
      // same jack rise as white keys at the same hammer state → scale the key angle
      const thetaBottom = Math.asin(Math.min(1, A.dCap * Math.sin(A.thetaBottomW) / dCapB));
      const thetaLetoff = Math.asin(Math.min(1, A.dCap * Math.sin(A.thetaLetoffW) / dCapB));
      const frontLever = yBal - yBlackFront;
      keys.push({
        midi: m, name: noteName(m), black: true, xCenter: 0.5 * (x0 + x1),
        tail: { x0, x1, y0: yBlackFront, y1: P.whiteVisibleLength.v },
        topZ: A.H + P.blackHeightAboveWhite.v,
        pivot: [0.5 * (x0 + x1), yBal, A.pivotZ],
        playingLever: frontLever - P.playingPointFromFront.v,
        frontLever,
        thetaBottom, thetaLetoff,
        dip: frontLever * Math.sin(thetaBottom),
        hammerHeadMass, damped,
      });
    }
  }
  return keys;
}
