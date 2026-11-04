export {};
/** Runs one acceptance suite in its own process (each suite creates many MuJoCo simulations; separate
 *  processes keep the 2 GB WebAssembly heap from fragmenting across suites). */
const loaders: Record<string, () => Promise<{ run: () => Promise<boolean> }>> = {
  phase1: () => import('./phase1-piano.test'),
  phase2: () => import('./phase2-skeleton.test'),
  phase3: () => import('./phase3-muscles.test'),
  phase4: () => import('./phase4-playing.test'),
  stageA: () => import('./stageA-support.test'),
  stageB: () => import('./stageB-mechanics.test'),
  stageBmodel: () => import('./stageB-integrity.test'),
  stageC: () => import('./stageC-posture.test'),
};
const name = process.argv[2];
const load = loaders[name];
if (!load) { console.error(`unknown suite ${name}`); process.exit(2); }
const ok = await (await load()).run();
process.exit(ok ? 0 : 1);

