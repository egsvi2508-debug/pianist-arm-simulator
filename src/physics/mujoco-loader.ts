/** Loads the MuJoCo WASM module once, in Node (tests) or in a browser/worker (app). */
import loadMujoco from '@mujoco/mujoco';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type MJ = any;
let cached: Promise<MJ> | null = null;

export function getMujoco(wasmUrl?: string): Promise<MJ> {
  if (!cached) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const load = loadMujoco as unknown as (o?: any) => Promise<MJ>;
    cached = wasmUrl ? load({ locateFile: () => wasmUrl }) : load();
  }
  return cached;
}
