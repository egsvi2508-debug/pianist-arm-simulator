/** Messages between the main thread and the physics worker. */
import type { PianoEvent } from './piano-action';

export interface SceneSpec {
  xmlUrl: string;
  /** files to place next to the model in MuJoCo's VFS: { vfsPath: url } */
  files: Record<string, string>;
  /** muscle parameters of the elastic-tendon muscles (arm scene) */
  hillUrl?: string;
}

export type ToWorker =
  | { type: 'init'; scene: SceneSpec; wasmUrl: string }
  | { type: 'speed'; value: number }
  | { type: 'pause'; value: boolean }
  | { type: 'step'; n: number }
  | { type: 'keyForce'; midi: number; force: number }
  | { type: 'reset' }
  | { type: 'cmd'; id: number; name: string; args: unknown[] };

export interface BodyInfo { name: string; id: number }
export interface ReadyInfo {
  nbody: number;
  bodies: string[];
  keys: { midi: number; key: number; hammer: number; damper: number }[];
  dt: number;
  extra?: Record<string, unknown>;
}

export interface FrameMsg {
  type: 'frame';
  t: number;
  xpos: Float32Array;
  xquat: Float32Array;
  events: PianoEvent[];
  stats: { stepMs: number; realtime: number; speed: number; paused: boolean };
  extra?: Record<string, unknown>;
}

export type FromWorker =
  | { type: 'ready'; info: ReadyInfo }
  | { type: 'progress'; msg: string; frac: number }
  | FrameMsg
  | { type: 'reply'; id: number; data: unknown }
  | { type: 'error'; message: string };
