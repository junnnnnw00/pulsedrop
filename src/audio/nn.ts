// Main-thread handle on the model worker (nn.worker.ts). The models and onnxruntime's WebAssembly
// are separate files next to the page (models/, ort/). When they cannot be fetched — the single
// HTML file opened from disk — everything falls back to the built-in signal-processing tracker.
import NNWorker from './nn.worker.ts?worker&inline';
import type { LiveBeatModel } from './music';
import type { BeatThisResult } from './beatthis';
import { withGrid, type TrackAnalysis } from './offline';

export type LiveModelName = 'beat_this_live' | 'beat_this_live_zero';

async function bytes(url: string) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.arrayBuffer();
}

export class NN {
  /** the streaming model: one short inference every 20 ms, which must never wait */
  private worker: Worker | null = null;
  /** whole-track jobs, on a thread of their own (next to the live model they ran four times slower) */
  private batch: Worker | null = null;
  private ready: Promise<{ offline: boolean; live: boolean }> | null = null;
  private streamId = 0;
  private jobs = new Map<number, { resolve: (r: any) => void; reject: (e: Error) => void; progress?: (p: number) => void }>();
  private jobId = 0;
  private current: LiveStream | null = null;
  /** average inference time of the live model, ms per 20 ms frame */
  msPerFrame = 0;
  onOverload?: () => void;

  /** fetch everything and start the worker (once). Rejects when the files are not there. */
  load(liveModel: LiveModelName = 'beat_this_live') {
    if (this.ready) return this.ready;
    this.ready = (async () => {
      const base = new URL('.', document.baseURI).href;
      const [wasm, mel, small, live, liveMeta] = await Promise.all([
        bytes(base + 'ort/ort-wasm-simd-threaded.wasm'),
        bytes(base + 'models/mel_spectrogram.onnx'),
        bytes(base + 'models/beat_this_small.onnx'),
        bytes(base + `models/${liveModel}.onnx`),
        fetch(base + `models/${liveModel}.json`).then((r) => r.json()),
      ]);
      const w = new NNWorker();
      const b = new NNWorker();
      this.worker = w;
      this.batch = b;
      return new Promise<{ offline: boolean; live: boolean }>((resolve, reject) => {
        const state = { offline: false, live: false, n: 0 };
        b.onmessage = w.onmessage = (e) => {
          const m = e.data;
          if (m.type === 'ready') {
            state.offline ||= m.offline;
            state.live ||= m.live;
            if (++state.n === 2) resolve({ offline: state.offline, live: state.live });
          } else if (m.type === 'act') {
            if (m.id === this.streamId) this.current?.onFrame?.(m.t, m.beat, m.down);
          } else if (m.type === 'stats') this.msPerFrame = m.msPerFrame;
          else if (m.type === 'overload') {
            if (m.id === this.streamId) this.onOverload?.();
          } else if (m.type === 'progress') this.jobs.get(m.id)?.progress?.(m.p);
          else if (m.type === 'beats') {
            this.jobs.get(m.id)?.resolve({ beats: m.beats, downbeats: m.downbeats, beatAct: m.beatAct, downAct: m.downAct, mono: m.mono });
            this.jobs.delete(m.id);
          } else if (m.type === 'track') {
            this.jobs.get(m.id)?.resolve({ analysis: withGrid(m.data), mono: m.mono });
            this.jobs.delete(m.id);
          } else if (m.type === 'error') {
            const j = this.jobs.get(m.id);
            if (j) {
              j.reject(new Error(m.message));
              this.jobs.delete(m.id);
            } else reject(new Error(m.message));
          }
        };
        b.onerror = w.onerror = (e) => {
          const err = new Error(e.message || 'model worker failed');
          // a job that waits on a dead worker would wait forever
          for (const j of this.jobs.values()) j.reject(err);
          this.jobs.clear();
          reject(err);
        };
        const wasmB = wasm.slice(0);
        w.postMessage({ type: 'init', wasm, live, liveMeta }, [wasm, live]);
        b.postMessage({ type: 'init', wasm: wasmB, mel, small }, [wasmB, mel, small]);
      });
    })();
    this.ready.catch(() => {});
    return this.ready;
  }

  /** a streaming beat model for audio at this sample rate (only one runs at a time) */
  stream(sampleRate: number): LiveBeatModel {
    const id = ++this.streamId;
    this.worker?.postMessage({ type: 'start', id, sampleRate });
    const s = new LiveStream((data) => {
      if (id === this.streamId) this.worker?.postMessage({ type: 'pcm', data }, [data.buffer]);
    });
    this.current = s;
    return s;
  }

  stopStream() {
    this.streamId++;
    this.current = null;
    this.worker?.postMessage({ type: 'stop' });
  }

  /**
   * Everything about a whole track (beats from Beat This!, then tempo map, meter, bars, sections), computed
   * in the worker so the picture keeps its frame rate. The samples are lent like in analyze().
   */
  track(mono: Float32Array, sampleRate: number, progress?: (p: number) => void) {
    return new Promise<{ analysis: TrackAnalysis; mono: Float32Array }>((resolve, reject) => {
      if (!this.batch) return reject(new Error('models not loaded'));
      const id = ++this.jobId;
      this.jobs.set(id, { resolve, reject, progress });
      this.batch.postMessage({ type: 'track', id, mono, sampleRate }, [mono.buffer]);
    });
  }

  /**
   * Beats and downbeats of a whole track (Beat This! small).
   *
   * The samples are handed to the worker, not copied: a long song is hundreds of megabytes, and a
   * second copy of it is what pushed a 22-minute export over the edge. `mono` is therefore empty
   * (detached) while this runs; the same samples come back as `mono` in the result. When the
   * promise rejects after the hand-over they are gone and the caller has to make them again.
   */
  analyze(mono: Float32Array, sampleRate: number, progress?: (p: number) => void) {
    return new Promise<BeatThisResult & { mono: Float32Array }>((resolve, reject) => {
      if (!this.batch) return reject(new Error('models not loaded'));
      const id = ++this.jobId;
      this.jobs.set(id, { resolve, reject, progress });
      this.batch.postMessage({ type: 'analyze', id, mono, sampleRate }, [mono.buffer]);
    });
  }
}

class LiveStream implements LiveBeatModel {
  onFrame?: (t: number, beatLogit: number, downbeatLogit: number) => void;
  constructor(private send: (data: Float32Array) => void) {}
  push(mono: Float32Array) {
    this.send(mono.slice());
  }
}

export const nn = new NN();
