// Analyze any audio file from the command line: tempo, meter, bars, sections.
//   npm run analyze -- song.mp3 [more files…] [--model] [--live] [--json]
// Decoding uses ffmpeg (must be on PATH). --model feeds the analysis from Beat This! as video export
// does (without it: the built-in tracker). --live also runs the real-time analyzer and reports what
// the app would have known while the song played.
import { spawnSync } from 'node:child_process';
import { basename } from 'node:path';
import { analyzeTrack } from '../src/audio/offline';
import { MusicAnalyzer } from '../src/audio/music';
import { loadBeatThis, beatThis, type BeatThisModel } from '../src/audio/beatthis';
import { readFileSync } from 'node:fs';

let bt: BeatThisModel | null = null;
async function model() {
  if (!bt) {
    const ort = await import('onnxruntime-web');
    bt = await loadBeatThis(ort as any, readFileSync('public/models/mel_spectrogram.onnx'), readFileSync('public/models/beat_this_small.onnx'));
  }
  return bt;
}

export function decode(file: string, sr = 44100): Float32Array {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-i', file, '-ac', '1', '-ar', String(sr), '-f', 'f32le', '-'], { maxBuffer: 1 << 30 });
  if (r.status !== 0) throw new Error(`ffmpeg failed on ${file}: ${r.stderr}`);
  return new Float32Array(r.stdout.buffer, r.stdout.byteOffset, r.stdout.byteLength >> 2);
}
const mmss = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;

export async function report(file: string, live: boolean, json: boolean, useModel = false) {
  const sr = 44100;
  const x = decode(file, sr);
  const an = await analyzeTrack(x, sr, undefined, useModel ? await beatThis(await model(), x, sr) : undefined);
  if (an.tempos.length > 1) console.log('tempo map: ' + an.tempos.map((x) => `${Math.floor(x.t0 / 60)}:${String(Math.floor(x.t0 % 60)).padStart(2, '0')} ${x.bpm.toFixed(0)}`).join(' | '));
  if (json) {
  console.log(JSON.stringify({ file, bpm: an.bpm, meter: an.meter, meterConfidence: an.meterConfidence, offbeat: an.offbeat, bars: Array.from(an.bars), beats: Array.from(an.beats), pulses: Array.from(an.pulses), sections: an.sections }));
    return an;
  }
  console.log(`\n${basename(file)}  ${mmss(an.duration)}  ${an.bpm.toFixed(1)} BPM  meter ${an.meter} (conf ${an.meterConfidence.toFixed(2)})  ${an.bars.length} bars`);
  console.log(`  form: ${an.sections.map((s) => s.label).join(' ')}`);
  for (const s of an.sections) {
    console.log(`  ${mmss(s.t0).padStart(7)}  ${s.label} ${s.role.padEnd(7)} ${String(s.bars).padStart(3)} bars  ${s.meter.padEnd(5)} energy ${s.energy.toFixed(2)} ${'#'.repeat(Math.round(s.energy * 20))}`);
  }
  if (live) {
    const a = new MusicAnalyzer(sr);
    const ev: string[] = [];
    let lastMeter = '';
    for (let i = 0; i < x.length; i += 512) {
      a.push(x.subarray(i, i + 512));
      for (const e of a.drainEvents()) ev.push(`${e.type}@${mmss(e.t)}${e.label ? '=' + e.label : ''}`);
      const m = a.tracker.meter;
      if (m !== lastMeter && a.tracker.confidence > 0.2) {
        ev.push(`meter ${m}@${mmss(i / sr)}`);
        lastMeter = m;
      }
    }
    console.log(`  live: ${a.tracker.bpm.toFixed(1)} BPM, meter ${a.tracker.meter}\n  live events: ${ev.join('  ')}`);
  }
  return an;
}

if (process.argv[1]?.endsWith('analyze.ts')) {
  const args = process.argv.slice(2);
  const files = args.filter((a) => !a.startsWith('--'));
  if (!files.length) {
    console.log('usage: npm run analyze -- <audio files…> [--model] [--live] [--json]');
    process.exit(1);
  }
  (async () => {
    for (const f of files) await report(f, args.includes('--live'), args.includes('--json'), args.includes('--model'));
  })();
}
