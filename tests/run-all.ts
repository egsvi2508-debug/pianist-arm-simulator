/** npm test — runs every phase's acceptance suite (each in its own process) and prints the measured numbers. */
import { execSync } from 'node:child_process';
const only = process.argv[2];
const suites = ['phase1', 'phase2', 'phase3', 'phase4', 'stageA', 'stageB', 'stageBmodel', 'stageC'];
execSync('npx tsx tools/build-model.ts', { stdio: 'inherit' });
let ok = true;
for (const name of suites) {
  if (only && name !== only) continue;
  const t0 = Date.now();
  let pass = true;
  try { execSync(`npx tsx tests/run-one.ts ${name}`, { stdio: 'inherit' }); } catch { pass = false; }
  console.log(`(${name}: ${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  ok = ok && pass;
}
console.log(ok ? '\nALL SUITES PASSED' : '\nSOME CHECKS FAILED');
process.exit(ok ? 0 : 1);

