/** npm test — runs every phase's acceptance suite and prints the measured numbers. */
import { execSync } from 'node:child_process';
const only = process.argv[2];
const suites: [string, () => Promise<{ run: () => Promise<boolean> }>][] = [
  ['phase1', () => import('./phase1-piano.test')],
  ['phase2', () => import('./phase2-skeleton.test')],
  ['phase3', () => import('./phase3-muscles.test')],
  ['phase4', () => import('./phase4-playing.test')],
];
execSync('npx tsx tools/build-model.ts', { stdio: 'inherit' });
let ok = true;
for (const [name, load] of suites) {
  if (only && name !== only) continue;
  const t0 = Date.now();
  const pass = await (await load()).run();
  console.log(`(${name}: ${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  ok = ok && pass;
}
console.log(ok ? '\nALL SUITES PASSED' : '\nSOME CHECKS FAILED');
process.exit(ok ? 0 : 1);
