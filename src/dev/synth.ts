// Synthetic test music with known beat grid.
export interface SynthOpts { bpm: number; seconds: number; sr?: number; swing?: number; dropAt?: number; introQuiet?: boolean; offset?: number; seed?: number }
export function synth(o: SynthOpts) {
  const sr = o.sr ?? 44100;
  const n = Math.floor(o.seconds * sr);
  const x = new Float32Array(n);
  const P = 60 / o.bpm;
  const off = o.offset ?? 0.37;
  let seed = o.seed ?? 1;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1;
  const beats: number[] = [];
  for (let t = off; t < o.seconds - 0.2; t += P) beats.push(t);
  const add = (t0: number, fn: (dt: number) => number, dur: number) => {
    const s0 = Math.floor(t0 * sr);
    for (let i = 0; i < dur * sr && s0 + i < n; i++) if (s0 + i >= 0) x[s0 + i] += fn(i / sr);
  };
  const drop = o.dropAt ?? 1e9;
  beats.forEach((t, i) => {
    const loud = t >= drop || !o.introQuiet;
    const g = loud ? 1 : 0.25;
    // kick
    if (loud || i % 4 === 0) add(t, (d) => g * 0.9 * Math.sin(2 * Math.PI * (50 + 90 * Math.exp(-d * 30)) * d) * Math.exp(-d * 7), 0.35);
    // snare on 2 & 4
    if (i % 2 === 1) add(t, (d) => g * 0.35 * (rnd() * Math.exp(-d * 18) + 0.4 * Math.sin(2 * Math.PI * 190 * d) * Math.exp(-d * 25)), 0.25);
    // hats 8ths (with swing)
    for (const h of [0, 0.5 + (o.swing ?? 0)]) add(t + h * P, (d) => 0.12 * rnd() * Math.exp(-d * 60) * (h ? 0.7 : 1), 0.06);
    // chord pad changes every bar
    if (i % 4 === 0) {
      const root = [220, 196, 174.6, 164.8][(i / 4) % 4];
      add(t, (d) => (loud ? 0.08 : 0.05) * [1, 1.26, 1.5].reduce((s, m) => s + Math.sin(2 * Math.PI * root * m * d), 0) * Math.min(1, d * 20), P * 4);
    }
    // bass on 8ths after drop
    if (loud && t >= drop) for (const h of [0, 0.5]) add(t + h * P, (d) => 0.3 * Math.sign(Math.sin(2 * Math.PI * 55 * d)) * Math.exp(-d * 6), P / 2);
  });
  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(x[i]));
  for (let i = 0; i < n; i++) x[i] /= peak * 1.1;
  return { x, sr, beats, downbeats: beats.filter((_, i) => i % 4 === 0) };
}
