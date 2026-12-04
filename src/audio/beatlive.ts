/**
 * Beat This! Live (Juhász, Widmer, Schlüter; ISMIR 2026): the causal, streaming sibling of Beat This!.
 * One 20 ms log-mel frame goes in, one beat and one downbeat activation come out, and the model's
 * memory (the tails of its causal convolutions and a 256-frame window of attention keys and values)
 * is carried from call to call as explicit tensors. The network was trained to fire slightly *before*
 * a beat (label shift), which pays for part of the processing delay.
 *
 * The activations replace the hand-made onset function as the input of the beat clock in beat.ts:
 * the network says where beats and bar lines are in any genre, the clock turns that into a steady,
 * predictable pulse.
 */
import { LogMel, Resampler22k, MEL_FPS } from './logmel';
import type { OrtLike, OrtSession } from './beatthis';

export interface LiveModelMeta {
  window: number;
  /** frames; negative = the activation for a beat appears this many frames early */
  labelShift: number;
  state: [string, number[]][];
}

export class BeatThisLive {
  private rs: Resampler22k;
  private mel = new LogMel();
  private queue: { mel: Float32Array; index: number }[] = [];
  private running = false;
  private state: Record<string, any> = {};
  private done = 0;
  private idleWaiters: (() => void)[] = [];
  /** exponential average of the time one frame takes (ms) */
  msPerFrame = 0;
  /** called with the stream time (s) the activations refer to, and the two logits */
  onFrame?: (t: number, beat: number, downbeat: number) => void;
  /** called once if the model cannot keep up with real time */
  onOverload?: () => void;
  private overloaded = false;

  constructor(private ort: OrtLike, private session: OrtSession, private meta: LiveModelMeta, sampleRate: number) {
    this.rs = new Resampler22k(sampleRate);
    for (const [name, shape] of meta.state) {
      this.state[name] = new ort.Tensor('float32', new Float32Array(shape.reduce((a, b) => a * b, 1)), shape);
    }
  }

  /** frames waiting to be processed */
  get backlog() {
    return this.queue.length;
  }

  /** mono samples at the rate given to the constructor */
  push(samples: Float32Array) {
    if (this.overloaded) return;
    this.rs.push(samples, (v) => this.mel.push(v, (mel, index) => this.queue.push({ mel, index })));
    // more than 1.5 s behind: this machine cannot run the model in real time
    if (this.queue.length > 1.5 * MEL_FPS) {
      this.overloaded = true;
      this.queue.length = 0;
      this.onOverload?.();
      return;
    }
    if (!this.running && this.queue.length) void this.run();
  }

  /** resolves when everything pushed so far has been processed */
  idle() {
    return this.running || this.queue.length ? new Promise<void>((r) => this.idleWaiters.push(r)) : Promise.resolve();
  }

  private async run() {
    this.running = true;
    const O = this.ort as any;
    try {
      while (this.queue.length && !this.overloaded) {
        const { mel, index } = this.queue.shift()!;
        const t0 = performance.now();
        const feeds: Record<string, any> = {
          frame: new this.ort.Tensor('float32', mel, [1, 1, 128]),
          valid: new O.Tensor('int64', BigInt64Array.from([BigInt(Math.min(this.done, this.meta.window))]), []),
          pos: new O.Tensor('float64', Float64Array.from([this.done]), []),
          ...this.state,
        };
        const out = await this.session.run(feeds);
        for (const [name] of this.meta.state) this.state[name] = out['n_' + name];
        this.done++;
        const ms = performance.now() - t0;
        this.msPerFrame += (this.msPerFrame ? 0.05 : 1) * (ms - this.msPerFrame);
        this.onFrame?.((index - this.meta.labelShift) / MEL_FPS, out.beat.data[0], out.downbeat.data[0]);
      }
    } finally {
      this.running = false;
      for (const r of this.idleWaiters.splice(0)) r();
    }
  }
}
