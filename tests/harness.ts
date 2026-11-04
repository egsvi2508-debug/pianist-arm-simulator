/** Minimal test harness: named checks with measured numbers, printed as a table. */
import { KNOWN_FAILURES } from './known-failures';
export interface Check { name: string; value: string; expected: string; pass: boolean }

export class Suite {
  checks: Check[] = [];
  constructor(public title: string) {}
  check(name: string, value: number | string | boolean, expected: string, pass: boolean) {
    const v = typeof value === 'number' ? fmt(value) : String(value);
    this.checks.push({ name, value: v, expected, pass });
  }
  range(name: string, value: number, lo: number, hi: number, unit = '') {
    this.check(name, `${fmt(value)} ${unit}`.trim(), `[${fmt(lo)}, ${fmt(hi)}] ${unit}`.trim(), value >= lo && value <= hi && Number.isFinite(value));
  }
  print(): boolean {
    console.log(`\n=== ${this.title} ===`);
    const w = Math.max(...this.checks.map((c) => c.name.length), 10);
    let failed = 0, xfail = 0, xpass = 0;
    for (const c of this.checks) {
      const known = KNOWN_FAILURES[c.name];
      const tag = known ? (c.pass ? 'XPASS' : 'XFAIL') : c.pass ? ' PASS' : ' FAIL';
      console.log(`${tag}  ${c.name.padEnd(w)}  ${c.value.padEnd(22)}  expected ${c.expected}`);
      if (known) console.log(`       ↳ known failure (owner: ${known.owner}): ${known.reason}${c.pass ? ' — NOW PASSES: remove it from tests/known-failures.ts' : ''}`);
      if (known) { if (c.pass) { xpass++; failed++; } else xfail++; }
      else if (!c.pass) failed++;
    }
    const passed = this.checks.length - failed - xfail;
    console.log(`--- ${passed}/${this.checks.length} passed${xfail ? `, ${xfail} expected failure(s)` : ''}${xpass ? `, ${xpass} UNEXPECTED PASS(ES)` : ''}`);
    return failed === 0;
  }
}

export function fmt(x: number): string {
  if (!Number.isFinite(x)) return String(x);
  const a = Math.abs(x);
  if (a !== 0 && (a < 1e-3 || a >= 1e5)) return x.toExponential(3);
  return Number(x.toPrecision(4)).toString();
}

/** Deterministic PRNG (mulberry32) — tests must not depend on Math.random. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
