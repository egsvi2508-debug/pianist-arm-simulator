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
    // Fibre velocity by BACKWARD Euler: find ṽ such that, at the end-of-step fibre length
    // l(ṽ) = lM + ṽ·v_max·L0·dt, the fibre force a·fL·fV(ṽ) + fPE + β·ṽ balances the tendon force at
    // that length. With an inactive fibre the explicit update has a time constant (β·F0/(v_max·L0)) /
    // k_tendon ≈ 1 ms ≈ dt and rings; the implicit one is unconditionally stable. g(ṽ) is monotonic
    // (longer fibre: more fibre force, less tendon force), so bisection is exact.
    const vScale = M.maxShorteningVelocity.v * p.L0, beta = M.fiberDamping.v, a = this.a;
    const lMin = 0.3 * p.L0, lMax = 2.0 * p.L0;
    const g = (v: number) => {
      const lm = Math.min(lMax, Math.max(lMin, this.lM + v * vScale * dt));
      const ca = Math.cos(this.pennation(lm));
      const ftn = fT((L - lm * ca - p.Ls) / p.Ls);
      const l = lm / p.L0;
      return a * fL(l) * fV(v) + fPE(l) + beta * v - ftn / ca;
    };
    // root of the monotonic g on [−1.5, 1.5]: bracket around last step's ṽ, then Illinois regula
    // falsi (same root as bisection to 1e-9, in ~5 evaluations instead of 30)
    let lo = -1.5, hi = 1.5, glo = NaN, ghi = NaN;
    const v0 = Math.min(1.5, Math.max(-1.5, this.vM / vScale));
    const g0 = g(v0);
    if (g0 === 0) { lo = hi = v0; glo = ghi = 0; }
    else {
      const dir = g0 < 0 ? 1 : -1; // root lies above v0 if g(v0) < 0
      let step = 0.02, prev = v0, gp = g0, found = false;
      for (let i = 0; i < 8; i++) {
        const v = Math.min(1.5, Math.max(-1.5, prev + dir * step)), gv = g(v);
        if ((gv < 0) !== (g0 < 0) || gv === 0) { if (dir > 0) { lo = prev; glo = gp; hi = v; ghi = gv; } else { lo = v; glo = gv; hi = prev; ghi = gp; } found = true; break; }
        if (v === 1.5 || v === -1.5) break;
        prev = v; gp = gv; step *= 3;
      }
      if (!found) { if (dir > 0) { lo = prev; glo = gp; hi = 1.5; ghi = g(1.5); } else { lo = -1.5; glo = g(-1.5); hi = prev; ghi = gp; } }
      if (glo > 0) { hi = lo; ghi = glo; lo = -1.5; glo = g(lo); } // safety: keep g(lo) ≤ 0 ≤ g(hi)
      if (ghi < 0) { lo = hi; glo = ghi; hi = 1.5; ghi = g(hi); }
    }
    let side = 0;
    for (let i = 0; i < 40 && hi - lo > 1e-9; i++) {
      let v = ghi !== glo ? (lo * ghi - hi * glo) / (ghi - glo) : 0.5 * (lo + hi);
      if (!(v > lo && v < hi)) v = 0.5 * (lo + hi);
      const gv = g(v);
      if (gv === 0) { lo = hi = v; break; }
      if (gv < 0) { lo = v; glo = gv; if (side === -1) ghi *= 0.5; side = -1; }
      else { hi = v; ghi = gv; if (side === 1) glo *= 0.5; side = 1; }
      if (Math.abs(gv) < 1e-12) { lo = hi = v; break; }
    }
    const vt = 0.5 * (lo + hi);
    this.vM = vt * vScale;
    this.lM = Math.min(lMax, Math.max(lMin, this.lM + this.vM * dt));
    // tendon force consistent with the new fibre length
    this.F = p.F0 * fT((L - this.lM * Math.cos(this.pennation(this.lM)) - p.Ls) / p.Ls);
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
