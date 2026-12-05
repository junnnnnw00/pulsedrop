/// <reference lib="webworker" />
// Runs the Beat This! models off the main thread, so inference never costs a rendered frame.
//   init    → loads onnxruntime (WebAssembly, one thread) and the models handed over as bytes
//   pcm     → streaming: Beat This! Live, one activation pair back per 20 ms frame
//   analyze → whole track: Beat This! small, beats and downbeats back
//   track   → whole track: beats, then tempo map, meter, bars and sections (offline.ts) back
import * as ort from 'onnxruntime-web/wasm';
import { loadBeatThis, beatThis, type BeatThisModel } from './beatthis';
import { analyzeTrack } from './offline';
import { BeatThisLive, type LiveModelMeta } from './beatlive';

let offline: BeatThisModel | null = null;
let liveSession: ort.InferenceSession | null = null;
let liveMeta: LiveModelMeta | null = null;
let live: BeatThisLive | null = null;
const post = (m: any, transfer: Transferable[] = []) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m, transfer);

// whole-track jobs run one after the other (two of them would share one model session)
let jobs: Promise<unknown> = Promise.resolve();
self.onmessage = (e: MessageEvent) => {
  const m = e.data;
  if (m.type === 'track' || m.type === 'analyze') jobs = jobs.then(() => handle(m));
  else handle(m);
};

async function handle(m: any) {
  try {
    if (m.type === 'init') {
      ort.env.wasm.wasmBinary = m.wasm;
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.proxy = false;
      const opts = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' } as const;
      if (m.mel && m.small) offline = await loadBeatThis(ort as any, new Uint8Array(m.mel), new Uint8Array(m.small), opts);
      if (m.live && m.liveMeta) {
        liveSession = await ort.InferenceSession.create(new Uint8Array(m.live), opts);
        liveMeta = m.liveMeta;
      }
      post({ type: 'ready', offline: !!offline, live: !!liveSession });
    } else if (m.type === 'start') {
      if (!liveSession || !liveMeta) return;
      const id = m.id;
      live = new BeatThisLive(ort as any, liveSession as any, liveMeta, m.sampleRate);
      let n = 0;
      live.onFrame = (t, beat, down) => {
        post({ type: 'act', id, t, beat, down });
        if (++n % 250 === 0) post({ type: 'stats', id, msPerFrame: live?.msPerFrame ?? 0 });
      };
      live.onOverload = () => post({ type: 'overload', id });
    } else if (m.type === 'pcm') {
      live?.push(m.data);
    } else if (m.type === 'stop') {
      live = null;
    } else if (m.type === 'track') {
      // the whole analysis of a song, off the page's thread: beats from the model, then tempo, bars and sections
      const learned = offline ? await beatThis(offline, m.mono, m.sampleRate, (p) => post({ type: 'progress', id: m.id, p: 0.6 * p })) : undefined;
      const { grid: _grid, ...data } = await analyzeTrack(m.mono, m.sampleRate, (p) => post({ type: 'progress', id: m.id, p: learned ? 0.6 + 0.4 * p : p }), learned);
      post({ type: 'track', id: m.id, data, mono: m.mono }, [m.mono.buffer]);
    } else if (m.type === 'analyze') {
      if (!offline) throw new Error('offline model not loaded');
      const r = await beatThis(offline, m.mono, m.sampleRate, (p) => post({ type: 'progress', id: m.id, p }));
      // the samples go back to the page with the result (they were handed over, not copied)
      post({ type: 'beats', id: m.id, beats: r.beats, downbeats: r.downbeats, beatAct: r.beatAct, downAct: r.downAct, mono: m.mono }, [r.beats.buffer, r.downbeats.buffer, r.beatAct.buffer, r.downAct.buffer, m.mono.buffer]);
    }
  } catch (err: any) {
    post({ type: 'error', id: m.id, message: String(err?.message ?? err) });
  }
}
