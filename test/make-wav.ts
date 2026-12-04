import { synth } from '../src/dev/synth';
import { writeFileSync } from 'node:fs';
const [, , out, secs, bpm, drop] = process.argv;
const s = synth({ bpm: +(bpm || 126), seconds: +(secs || 60), dropAt: +(drop || 16), introQuiet: true, sr: 44100 });
const n = s.x.length;
const buf = Buffer.alloc(44 + n * 4);
buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 4, 4); buf.write('WAVE', 8); buf.write('fmt ', 12);
buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22); buf.writeUInt32LE(44100, 24);
buf.writeUInt32LE(44100 * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 4, 40);
for (let i = 0; i < n; i++) {
  const v = Math.max(-1, Math.min(1, s.x[i])) * 32767;
  // slight stereo difference so L/R waveforms differ
  buf.writeInt16LE(Math.round(v), 44 + i * 4);
  buf.writeInt16LE(Math.round(v * 0.9), 46 + i * 4);
}
writeFileSync(out, buf);
console.log('wrote', out, (n / 44100).toFixed(1) + 's', 'beats', s.beats.length);
