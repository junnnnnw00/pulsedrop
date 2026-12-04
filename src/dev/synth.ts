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

// ---------------------------------------------------------------------------------------------
// Music with a chosen time signature and song form, for meter and structure tests.

export interface Part {
  /** bars in this part */
  bars: number;
  /** units per bar and how they group, e.g. [2,2,3] = 7/8, [1,1,1] = 3/4, [1,1,1,1] = 4/4, [3,2] = 5/4 */
  groups: number[];
  /** units per minute (quarters for x/4, eighths for x/8) */
  unitBpm: number;
  /** label for form tests: parts with the same letter share chords and instrumentation */
  label?: string;
  /** 0..1 */
  level?: number;
}

export function synthForm(parts: Part[], sr = 44100, seed = 3) {
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1;
  const PROG: Record<string, number[]> = {
    A: [220, 174.6, 130.8, 196], B: [146.8, 196, 130.8, 220], C: [164.8, 110, 146.8, 123.5], D: [130.8, 130.8, 174.6, 196],
  };
  let total = 0.4;
  for (const p of parts) total += p.bars * p.groups.reduce((a, b) => a + b, 0) * (60 / p.unitBpm);
  const n = Math.floor((total + 0.5) * sr);
  const x = new Float32Array(n);
  const add = (t0: number, fn: (dt: number) => number, dur: number) => {
    const s0 = Math.floor(t0 * sr);
    for (let i = 0; i < dur * sr && s0 + i < n; i++) if (s0 + i >= 0) x[s0 + i] += fn(i / sr);
  };
  const downbeats: number[] = [], beats: number[] = [], units: number[] = [], bounds: number[] = [], labels: string[] = [], meters: string[] = [];
  let t = 0.4;
  for (const p of parts) {
    const U = 60 / p.unitBpm;
    const N = p.groups.reduce((a, b) => a + b, 0);
    const label = p.label ?? 'A';
    const lv = p.level ?? (label === 'B' ? 1 : label === 'C' ? 0.45 : 0.7);
    const prog = PROG[label] ?? PROG.A;
    bounds.push(t);
    labels.push(label);
    meters.push(`${p.groups.join('+')}`);
    for (let b = 0; b < p.bars; b++) {
      downbeats.push(t);
      let u = 0;
      const root = prog[b % prog.length];
      // pad for the whole bar (timbre differs by part)
      const tri = label === 'B';
      add(t, (d) => 0.07 * lv * [1, 1.26, 1.5].reduce((s, m) => s + (tri ? Math.asin(Math.sin(2 * Math.PI * root * m * d)) * 0.8 : Math.sin(2 * Math.PI * root * m * d)), 0) * Math.min(1, d * 20), N * U);
      p.groups.forEach((g, gi) => {
        const tg = t + u * U;
        beats.push(tg);
        // kick on the bar line (and softer on every other group start), snare on the rest
        if (gi === 0) add(tg, (d) => 0.9 * lv * Math.sin(2 * Math.PI * (50 + 90 * Math.exp(-d * 30)) * d) * Math.exp(-d * 7), 0.3);
        else if (gi % 2 === 0) add(tg, (d) => 0.55 * lv * Math.sin(2 * Math.PI * (50 + 90 * Math.exp(-d * 30)) * d) * Math.exp(-d * 9), 0.25);
        else add(tg, (d) => 0.35 * lv * (rnd() * Math.exp(-d * 18) + 0.4 * Math.sin(2 * Math.PI * 190 * d) * Math.exp(-d * 25)), 0.2);
        // B parts add a lead line an octave up (a chorus usually adds layers)
        if (label === 'B') add(tg, (d) => 0.12 * lv * Math.sin(2 * Math.PI * root * 2 * d) * Math.exp(-d * 3), Math.min(0.5, g * U));
        // bass note per group
        add(tg, (d) => 0.25 * lv * Math.sign(Math.sin(2 * Math.PI * (root / 2) * d)) * Math.exp(-d * 5), Math.min(0.4, g * U));
        // hats on every unit; B parts double them
        for (let k = 0; k < g; k++) {
          units.push(tg + k * U);
          add(tg + k * U, (d) => 0.1 * rnd() * Math.exp(-d * 60), 0.05);
          if (label === 'B') add(tg + (k + 0.5) * U, (d) => 0.07 * rnd() * Math.exp(-d * 70), 0.04);
        }
        u += g;
      });
      t += N * U;
    }
  }
  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(x[i]));
  for (let i = 0; i < n; i++) x[i] /= peak * 1.1;
  return { x, sr, beats, units, downbeats, bounds, labels, meters, duration: n / sr };
}
