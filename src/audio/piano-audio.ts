/**
 * Sampled grand piano (Salamander Grand Piano V3, Alexander Holm, CC-BY 3.0).
 * 30 notes (every minor third) × 5 velocity layers. A note starts only when the simulated
 * hammer reaches the string; hammer velocity selects/crossfades the velocity layers and sets
 * the gain; the note ends when the simulated damper falls back on the string.
 */
import { SIM } from '../../config/sim.config';

const SAMPLE_NOTES = ['A0', 'C1', 'D#1', 'F#1', 'A1', 'C2', 'D#2', 'F#2', 'A2', 'C3', 'D#3', 'F#3', 'A3', 'C4', 'D#4', 'F#4', 'A4', 'C5', 'D#5', 'F#5', 'A5', 'C6', 'D#6', 'F#6', 'A6', 'C7', 'D#7', 'F#7', 'A7', 'C8'];
const LAYERS = [2, 6, 10, 13, 16];
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const midiOf = (n: string) => NAMES.indexOf(n.slice(0, -1)) + (Number(n.slice(-1)) + 1) * 12;

interface Voice { src: AudioBufferSourceNode[]; gain: GainNode; midi: number }

export class PianoAudio {
  ctx: AudioContext | null = null;
  private buffers = new Map<string, AudioBuffer>();
  private master!: GainNode;
  private voices = new Map<number, Voice[]>();
  loaded = 0;
  total = SAMPLE_NOTES.length * LAYERS.length;
  enabled = false;
  onProgress: (frac: number) => void = () => {};

  /** Must be called from a user gesture (browser autoplay policy). */
  async enable() {
    if (this.ctx) { await this.ctx.resume(); this.enabled = true; return; }
    this.ctx = new AudioContext({ latencyHint: 'interactive' });
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.9;
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -10; comp.ratio.value = 3; comp.attack.value = 0.003; comp.release.value = 0.25;
    this.master.connect(comp).connect(this.ctx.destination);
    this.enabled = true;
    await this.loadAll();
  }

  private async loadAll() {
    const ctx = this.ctx!;
    const jobs: Promise<void>[] = [];
    // load middle register first so the keys near the hand are ready soonest
    const order = [...SAMPLE_NOTES].sort((a, b) => Math.abs(midiOf(a) - 64) - Math.abs(midiOf(b) - 64));
    for (const n of order) for (const v of LAYERS) {
      const file = `${n.replace('#', 's')}v${v}`;
      jobs.push(fetch(`/audio/salamander/${file}.m4a`).then((r) => r.arrayBuffer()).then((b) => ctx.decodeAudioData(b)).then((buf) => {
        this.buffers.set(file, buf);
        this.loaded++;
        this.onProgress(this.loaded / this.total);
      }).catch(() => { this.loaded++; }));
    }
    await Promise.all(jobs);
  }

  /** Hammer velocity (m/s) → continuous layer position 0..LAYERS.length-1 and gain. */
  static velocityMap(v: number): { pos: number; gain: number } {
    const vLo = SIM.piano.hammerVelocitySoft.v * 0.6, vHi = SIM.piano.hammerVelocityLoud.v;
    const u = Math.log(Math.max(v, 1e-3) / vLo) / Math.log(vHi / vLo);
    const pos = Math.max(0, Math.min(1, u)) * (LAYERS.length - 1);
    // below the softest layer, keep attenuating (≈ 6 dB per halving of hammer speed)
    const gain = v < vLo ? Math.max(0, v / vLo) : 1;
    return { pos, gain };
  }

  noteOn(midi: number, hammerVel: number) {
    if (!this.ctx || !this.enabled) return;
    const ctx = this.ctx;
    // nearest sampled note
    let best = SAMPLE_NOTES[0], bd = 1e9;
    for (const n of SAMPLE_NOTES) { const d = Math.abs(midiOf(n) - midi); if (d < bd) { bd = d; best = n; } }
    const rate = Math.pow(2, (midi - midiOf(best)) / 12);
    const { pos, gain } = PianoAudio.velocityMap(hammerVel);
    const i0 = Math.floor(pos), i1 = Math.min(LAYERS.length - 1, i0 + 1), w = pos - i0;
    const g = ctx.createGain();
    g.gain.value = gain;
    g.connect(this.master);
    const srcs: AudioBufferSourceNode[] = [];
    for (const [li, lw] of [[i0, Math.cos((w * Math.PI) / 2)], [i1, Math.sin((w * Math.PI) / 2)]] as const) {
      if (lw < 0.02) continue;
      const buf = this.buffers.get(`${best.replace('#', 's')}v${LAYERS[li]}`);
      if (!buf) continue;
      const s = ctx.createBufferSource();
      s.buffer = buf; s.playbackRate.value = rate;
      const lg = ctx.createGain(); lg.gain.value = lw;
      s.connect(lg).connect(g);
      s.start();
      srcs.push(s);
    }
    // a re-struck note: damp the previous voice quickly (same string)
    const prev = this.voices.get(midi);
    if (prev) for (const vv of prev) this.release(vv, 0.04);
    this.voices.set(midi, [{ src: srcs, gain: g, midi }]);
  }

  /** Damper back on the string. */
  noteOff(midi: number) {
    const vs = this.voices.get(midi);
    if (!vs) return;
    // dampers stop bass strings more slowly than treble strings
    const tau = 0.04 + 0.16 * Math.max(0, Math.min(1, (72 - midi) / 50));
    for (const v of vs) this.release(v, tau);
    this.voices.delete(midi);
  }

  private release(v: Voice, tau: number) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    v.gain.gain.cancelScheduledValues(t);
    v.gain.gain.setValueAtTime(v.gain.gain.value, t);
    v.gain.gain.setTargetAtTime(0, t, tau);
    for (const s of v.src) s.stop(t + tau * 8);
  }
}
