/**
 * A song that was analysed before it plays (a file in the playlist): its beats, bars and sections are known
 * to the end, so nothing has to be guessed while it runs. Stands in for the live beat tracker and reports
 * section changes the way the live analyzer does, only exactly and a moment early.
 */
import type { BeatSource, MusicEvent } from './music';
import type { TrackAnalysis, Section } from './offline';

export class KnownTrack implements BeatSource {
  bpm: number;
  confidence = 0.9;
  /** analysis-clock time minus position in the song */
  private off = NaN;
  private pos = 0;
  private announced = -1; // index of the section last announced
  private dropped = -1;

  constructor(readonly an: TrackAnalysis) {
    this.bpm = an.bpm;
  }

  /** once per frame: the analysis clock and the player's position at the same instant */
  sync(tAnalysis: number, tSong: number, paused: boolean) {
    const o = tAnalysis - tSong;
    // a seek or a pause moves the two clocks apart at once; otherwise smooth the player's coarse clock
    if (Number.isNaN(this.off) || paused || Math.abs(o - this.off) > 0.08) this.off = o;
    else this.off += 0.05 * (o - this.off);
    this.pos = tSong;
    const tp = this.an.tempos;
    let k = 0;
    while (k + 1 < tp.length && tp[k + 1].t0 <= tSong) k++;
    this.bpm = tp[k]?.bpm ?? this.an.bpm;
  }

  /** position in the song at analysis-clock time t */
  songTime(t: number) {
    return Number.isNaN(this.off) ? 0 : t - this.off;
  }

  phaseAt(t: number) {
    return this.an.grid.phaseAt(this.songTime(t));
  }

  meterAt(t: number) {
    return this.section(this.songTime(t))?.meter ?? this.an.meter;
  }

  private index(ts: number) {
    const s = this.an.sections;
    for (let i = s.length - 1; i >= 0; i--) if (ts >= s[i].t0) return i;
    return 0;
  }

  section(ts = this.pos): Section | undefined {
    return this.an.sections[this.index(ts)];
  }

  /** true inside a silence of the song (the gap before a hidden track) */
  get silent() {
    return this.section()?.role === 'silence';
  }

  /**
   * Section changes around analysis-clock time t. A change is announced one beat before its bar line, so a
   * scene that is brought in "on the next downbeat" arrives with the section; a drop is announced on the line.
   */
  events(t: number): MusicEvent[] {
    const ts = this.songTime(t);
    const out: MusicEvent[] = [];
    const secs = this.an.sections;
    const lead = 0.75 * (60 / Math.max(40, this.bpm));
    const i = this.index(ts + lead);
    const s = secs[i];
    if (i !== this.announced) {
      const first = this.announced < 0;
      this.announced = i;
      if (s && s.role !== 'silence' && !first) {
        out.push({ type: s.jump < -0.28 ? 'break' : 'section', t, strength: 1 + Math.abs(s.jump) });
      }
      if (s && s.role !== 'silence') out.push({ type: 'ident', t, strength: s.repeat > 0 ? 1 : 0, label: s.label });
    }
    const j = this.index(ts);
    if (j !== this.dropped) {
      const d = secs[j];
      if (this.dropped >= 0 && j === this.dropped + 1 && d.jump > (d.role === 'chorus' ? 0.18 : 0.28)) out.push({ type: 'drop', t, strength: d.jump });
      this.dropped = j;
    }
    return out;
  }
}
