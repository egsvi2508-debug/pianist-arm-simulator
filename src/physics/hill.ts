/**
 * Hill-type musculotendon unit with an ELASTIC tendon, damped-equilibrium formulation
 * (Millard, Uchida, Seth & Delp 2013, J. Biomech. Eng. 135: "damped equilibrium" model), with the
 * Thelen (2003) curve shapes:
 *   excitation u → activation a (first order, τ_act / τ_deact)
 *   fibre: F = F0·[a·fL(l̃)·fV(ṽ) + fPE(l̃) + β·ṽ]·cos α     (α from constant fibre-belly width)
 *   tendon: F = F0·fT(ε)                                     (exponential toe, then linear)
 *   equilibrium F_fibre·cos α = F_tendon solved for the fibre velocity ṽ each step,
 *   fibre length integrated explicitly.
 * Pure functions + a small class; no MuJoCo dependency (used by the physics core and by tests).
 */
import { SIM } from '../../config/sim.config';

const M = SIM.muscles;

export interface HillParams {
  name: string;
  F0: number; // N
  L0: number; // optimal fibre length, m
  alpha0: number; // pennation at L0, rad
  Ls: number; // tendon slack length, m
}

const gamma = M.activeFLWidth.v;
const kPE = 4, e0M = M.passiveFiberStrainAtF0.v;
const e0T = M.tendonStrainAtFmax.v;
// Thelen 2003 tendon curve: toe region up to ε_toe = 0.609 ε0 where F̃ = 0.333, then linear
const epsToe = 0.609 * e0T, Ftoe = 0.333, kToe = 3, kLin = 1.712 / e0T;

export const fL = (l: number) => Math.exp(-((l - 1) * (l - 1)) / gamma);
export const fPE = (l: number) => (l <= 1 ? 0 : (Math.exp((kPE * (l - 1)) / e0M) - 1) / (Math.exp(kPE) - 1));
/** force–velocity; ṽ < 0 shortening (−1 = v_max), > 0 lengthening (asymptote 1.8) */
export const fV = (v: number) => {
  if (v <= 0) { const vv = Math.max(v, -1); return (1 + vv) / (1 - vv / 0.25); }
  return 1 + (0.8 * v) / (v + 0.12);
};
export const fT = (eps: number) => {
  if (eps <= 0) return 0;
  if (eps < epsToe) return (Ftoe / (Math.exp(kToe) - 1)) * (Math.exp((kToe * eps) / epsToe) - 1);
  return Ftoe + kLin * (eps - epsToe);
};

export class HillMuscle {
  a = 0.01; // activation
  lM: number; // fibre length (m)
  F = 0; // tendon force (N)
  vM = 0; // fibre velocity (m/s)
  private h: number; // fibre-belly height L0·sin α0 (constant)
  constructor(public p: HillParams) {
    this.h = p.L0 * Math.sin(p.alpha0);
    this.lM = p.L0;
  }

  pennation(lM: number) { return Math.asin(Math.min(0.95, this.h / lM)); }

  /** Sets the fibre length so fibre and tendon are in static equilibrium at MTU length L. */
  equilibrate(L: number) {
    const { p } = this;
    let lo = 0.3 * p.L0, hi = 2.0 * p.L0;
    for (let i = 0; i < 60; i++) {
      const lM = 0.5 * (lo + hi), al = this.pennation(lM);
      const lT = L - lM * Math.cos(al);
      const ft = fT((lT - p.Ls) / p.Ls);
      const ff = (this.a * fL(lM / p.L0) + fPE(lM / p.L0)) * Math.cos(al);
      if (ft > ff) lo = lM; else hi = lM; // tendon too stretched → fibre must be longer
    }
    this.lM = 0.5 * (lo + hi);
    this.F = p.F0 * fT((L - this.lM * Math.cos(this.pennation(this.lM)) - p.Ls) / p.Ls);
  }

  /** Advances activation and fibre state by dt for excitation u and MTU length L; returns tendon force. */
  step(dt: number, u: number, L: number): number {
    const { p } = this;
    // activation dynamics (Thelen 2003)
    const uu = Math.min(1, Math.max(0, u));
    const tau = uu > this.a ? M.activationTime.v * (0.5 + 1.5 * this.a) : M.deactivationTime.v / (0.5 + 1.5 * this.a);
    this.a += ((uu - this.a) / tau) * dt;
    this.a = Math.min(1, Math.max(0.005, this.a));
    // tendon force from the current fibre length
    const al = this.pennation(this.lM), ca = Math.cos(al);
    const lT = L - this.lM * ca;
    const FtN = fT((lT - p.Ls) / p.Ls);
    // damped equilibrium: a·fL·fV(ṽ) + fPE + β·ṽ = F̃_T / cos α, solved for ṽ (monotonic in ṽ)
    const l = this.lM / p.L0;
    const A = this.a * fL(l), P = fPE(l), target = FtN / ca, beta = M.fiberDamping.v;
    let lo = -1.5, hi = 1.5;
    for (let i = 0; i < 26; i++) { // 3·2⁻²⁶ ≈ 4e-8 in normalised fibre velocity
      const v = 0.5 * (lo + hi);
      if (A * fV(v) + P + beta * v < target) lo = v; else hi = v;
    }
    const vt = 0.5 * (lo + hi);
    this.vM = vt * M.maxShorteningVelocity.v * p.L0;
    this.lM = Math.min(2.0 * p.L0, Math.max(0.3 * p.L0, this.lM + this.vM * dt));
    this.F = FtN * p.F0;
    return this.F;
  }

  /** Isometric force per unit activation at the current state (for the posture optimizer). */
  activeGain(): number {
    const al = this.pennation(this.lM);
    return this.p.F0 * fL(this.lM / this.p.L0) * Math.cos(al);
  }
  passiveForce(): number {
    const al = this.pennation(this.lM);
    return this.p.F0 * fPE(this.lM / this.p.L0) * Math.cos(al);
  }
}
