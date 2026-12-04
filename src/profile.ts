// Headless preset profiler (dev tool). Renders each preset against a synthetic 120 BPM groove
// and measures how it looks and moves, so the director can match presets to music.
import { Library } from './director/library';
import { Engine } from './engine/engine';
import { MusicAnalyzer, type MusicFrame } from './audio/music';
import { synth } from './dev/synth';

const W = 192, H = 108, FPS = 30, WARM = 30, MEASURE = 60;
const lib = new Library();
let engine: Engine;
const frames: MusicFrame[] = [];
const waves: Float32Array[] = [];

async function init() {
  await lib.load();
  const canvas = document.getElementById('c') as HTMLCanvasElement;
  engine = new Engine(canvas, { width: W, height: H, fixedFps: FPS });
  engine.loadImages(lib.images);
  engine.fx.boost = 0.6;
  // synthetic groove: quiet first, then full (so reactivity is visible)
  const s = synth({ bpm: 120, seconds: 12, dropAt: 2, introQuiet: true, sr: 44100 });
  const an = new MusicAnalyzer(s.sr);
  const spf = s.sr / FPS;
  for (let f = 0; f < (12 - 0.5) * FPS; f++) {
    const end = Math.floor((f + 1) * spf);
    an.push(s.x.subarray(Math.floor(f * spf), end));
    const fr = an.frameAt(end / s.sr, 'enhanced');
    frames.push({ ...fr });
    const w = new Float32Array(1024);
    w.set(s.x.subarray(Math.max(0, end - 1024), end), Math.max(0, 1024 - end));
    waves.push(w);
  }
  (window as any).__ready = true;
  (window as any).__count = lib.size;
}

const px = new Uint8Array(W * H * 4);

async function profileOne(i: number) {
  const prepared = await engine.prepare(i, lib.preset(i));
  const t0 = performance.now();
  while (!engine.isReady(prepared) && performance.now() - t0 < 20000) await new Promise((r) => setTimeout(r, 5));
  engine.commit(prepared, 0);
  const gl = engine.gl;
  let lumS = 0, satS = 0, hx = 0, hy = 0, motionS = 0, detailS = 0, dark = 0;
  let onBeat = 0, onBeatN = 0, offBeat = 0, offBeatN = 0;
  let prev: Float32Array | null = null;
  const G = 48, GH = 27;
  const grid = new Float32Array(G * GH);
  const startF = 60; // after the "drop" in the synthetic track
  for (let f = 0; f < WARM + MEASURE; f++) {
    const fr = frames[startF + f];
    engine.setWaveform(waves[startF + f], waves[startF + f], 1.5);
    engine.render(fr, 1 / FPS);
    if (f < WARM) continue;
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
    let lum = 0, sat = 0;
    grid.fill(0);
    for (let y = 0; y < H; y += 2) {
      for (let x = 0; x < W; x += 2) {
        const o = (y * W + x) * 4;
        const r = px[o] / 255, g = px[o + 1] / 255, b = px[o + 2] / 255;
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
        const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        lum += l;
        const s = mx > 0.02 ? (mx - mn) / mx : 0;
        sat += s * mx;
        if (mx - mn > 0.05) {
          let h = 0;
          if (mx === r) h = ((g - b) / (mx - mn)) % 6;
          else if (mx === g) h = (b - r) / (mx - mn) + 2;
          else h = (r - g) / (mx - mn) + 4;
          const a = (h / 6) * Math.PI * 2;
          hx += Math.cos(a) * s * mx;
          hy += Math.sin(a) * s * mx;
        }
        grid[Math.floor((y / H) * GH) * G + Math.floor((x / W) * G)] += l;
      }
    }
    const n = (W / 2) * (H / 2);
    lum /= n;
    sat /= n;
    lumS += lum;
    satS += sat;
    if (lum < 0.02) dark++;
    let det = 0;
    for (let y = 0; y < GH - 1; y++)
      for (let x = 0; x < G - 1; x++) {
        const v = grid[y * G + x];
        det += Math.abs(v - grid[y * G + x + 1]) + Math.abs(v - grid[(y + 1) * G + x]);
      }
    detailS += det / (G * GH * 4);
    if (prev) {
      let d = 0;
      for (let k = 0; k < grid.length; k++) d += Math.abs(grid[k] - prev[k]);
      d /= grid.length * 4;
      motionS += d;
      if (fr.beatPulse > 0.5) {
        onBeat += d;
        onBeatN++;
      } else {
        offBeat += d;
        offBeatN++;
      }
    }
    prev = Float32Array.from(grid);
  }
  const M = MEASURE;
  const hue = (Math.atan2(hy, hx) / (2 * Math.PI) + 1) % 1;
  const react = onBeatN && offBeatN ? onBeat / onBeatN / (offBeat / offBeatN + 1e-4) : 1;
  return {
    i,
    lum: lumS / M,
    sat: satS / M,
    hue,
    hueStrength: Math.hypot(hx, hy),
    motion: motionS / (M - 1),
    detail: detailS / M,
    react,
    dark: dark / M,
    compileMs: 0,
  };
}

(window as any).runProfile = async (a: number, b: number) => {
  const out: any[] = [];
  for (let i = a; i < Math.min(b, lib.size); i++) {
    try {
      out.push(await profileOne(i));
    } catch (e) {
      out.push({ i, error: String(e) });
    }
  }
  return out;
};

init();
