// Main-thread handle on the model worker (nn.worker.ts). The models and onnxruntime's WebAssembly
// are separate files next to the page (models/, ort/). When they cannot be fetched — the single
// HTML file opened from disk — everything falls back to the built-in signal-processing tracker.
import NNWorker from './nn.worker.ts?worker&inline';
import type { LiveBeatModel } from './music';
import type { BeatThisResult } from './beatthis';

export type LiveModelName = 'beat_this_live' | 'beat_this_live_zero';

async function bytes(url: string) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.arrayBuffer();
}

export class NN {
  private worker: Worker | null = null;
  private ready: Promise<{ offline: boolean; live: boolean }> | null = null;
  private streamId = 0;
  private jobs = new Map<number, { resolve: (r: BeatThisResult) => void; reject: (e: Error) => void; progress?: (p: number) => void }>();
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
      this.worker = w;
      return new Promise<{ offline: boolean; live: boolean }>((resolve, reject) => {
        w.onmessage = (e) => {
          const m = e.data;
          if (m.type === 'ready') resolve({ offline: m.offline, live: m.live });
          else if (m.type === 'act') {
            if (m.id === this.streamId) this.current?.onFrame?.(m.t, m.beat, m.down);
          } else if (m.type === 'stats') this.msPerFrame = m.msPerFrame;
          else if (m.type === 'overload') {
            if (m.id === this.streamId) this.onOverload?.();
          } else if (m.type === 'progress') this.jobs.get(m.id)?.progress?.(m.p);
          else if (m.type === 'beats') {
            this.jobs.get(m.id)?.resolve({ beats: m.beats, downbeats: m.downbeats, beatAct: m.beatAct, downAct: m.downAct });
            this.jobs.delete(m.id);
          } else if (m.type === 'error') {
            const j = this.jobs.get(m.id);
            if (j) {
              j.reject(new Error(m.message));
              this.jobs.delete(m.id);
            } else reject(new Error(m.message));
          }
        };
        w.onerror = (e) => reject(new Error(e.message || 'model worker failed'));
        w.postMessage({ type: 'init', wasm, mel, small, live, liveMeta }, [wasm, mel, small, live]);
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

  /** beats and downbeats of a whole track (Beat This! small) */
  analyze(mono: Float32Array, sampleRate: number, progress?: (p: number) => void) {
    return new Promise<BeatThisResult>((resolve, reject) => {
      if (!this.worker) return reject(new Error('models not loaded'));
      const id = ++this.jobId;
      this.jobs.set(id, { resolve, reject, progress });
      const copy = mono.slice();
      this.worker.postMessage({ type: 'analyze', id, mono: copy, sampleRate }, [copy.buffer]);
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
