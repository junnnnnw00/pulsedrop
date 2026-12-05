import { HopAnalyzer, MilkdropLevels, arousal, bandPeak, type HopFrame } from './features';
import { LiveBeatTracker } from './beat';
import { NUM_LOG_BANDS } from './features';

export type LevelsMode = 'enhanced' | 'classic';

export interface BeatSource {
  bpm: number;
  confidence: number;
  phaseAt(t: number): { beat: number; phase: number; since: number; index: number; barBeat: number; beatsPerBar: number };
}

export interface MusicFrame {
  t: number;
  bass: number; mid: number; treb: number;
  bass_att: number; mid_att: number; treb_att: number;
  bpm: number;
  beatConf: number;
  beatPhase: number; // 0..1
  beatIndex: number;
  barBeat: number; // 0..beatsPerBar-1 (0 = downbeat)
  beatsPerBar: number; // 3 for a waltz, 4 for common time, 3 for 7/8 counted 2+2+3 …
  beatPulse: number; // 0..1, decays after each (predicted) beat
  barPulse: number; // 0..1 on downbeats only
  flash: number; // 0..1 after drops
  energy: number; // 0..1 overall intensity
  level: number; // 0..1 loudness relative to recent peak
  brightness: number; // 0..1 spectral centroid
  percussive: number; // 0..1
  silence: boolean;
  /** letter of the current section; the same letter comes back when the same material returns */
  section: string;
  /** time signature as text, e.g. "4/4", "7/8" */
  meter: string;
}

/** 'ident': two bars into a new section, which earlier section (if any) it sounds like */
export type MusicEventType = 'section' | 'drop' | 'break' | 'ident' | 'song';
export interface MusicEvent {
  type: MusicEventType;
  t: number;
  strength: number;
  /** section events: a letter that comes back when the same material returns */
  label?: string;
  /** a jump in the sound alone, not confirmed against the bars around it */
  coarse?: boolean;
}

/** what MusicAnalyzer needs from a streaming beat model (see beatlive.ts) */
export interface LiveBeatModel {
  push(mono: Float32Array): void;
  onFrame?: (t: number, beatLogit: number, downbeatLogit: number) => void;
}
const FEAT_RING = 256;

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const ema = (prev: number, x: number, dt: number, tau: number) => prev + (1 - Math.exp(-dt / tau)) * (x - prev);
const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/**
 * Causal music analysis shared by live mode and export:
 * levels (Milkdrop vars), onset detection, beat tracking, energy/brightness, section/drop events.
 */
export class MusicAnalyzer {
  readonly hop: HopAnalyzer;
  readonly levels: MilkdropLevels;
  tracker: LiveBeatTracker;
  beatSource: BeatSource;
  readonly hopSec: number;
  readonly winDelay: number;
  events: MusicEvent[] = [];

  // onset detection
  private odfMean = 0;
  private lowMean = 0;
  private highMean = 0;
  private oMean = 0;
  private oVar = 0.01;
  private oPrev = 0;
  private oPrev2 = 0;
  private lastOnset = -1;
  private onsetTimes: number[] = [];

  // energy / character
  private dbShort = -90;
  private dbMid = -90;
  private dbHi = -30;
  private centroidS = 1500;
  private bassRatioS = 0.3;
  energy = 0;
  level = 0;
  brightness = 0.5;
  percussive = 0;
  private aOdf = 0.008;
  private aHigh = 0.005;
  private aPeak = 1.6;
  private aCen = 1500;
  private flash = 0;
  private flashT = -10;

  // novelty
  private fast = [0, 0, 0, 0];
  private slow = [0, 0, 0, 0];
  private slowVar = [0.02, 0.02, 0.02, 0.02];
  private lastSection = 0;
  private lastDrop = -100;
  private lastBreak = -100;
  private dbSlow = -90;
  private musicStart = -1;
  private bassPeak = -120;
  private bassHist = new Float32Array(18).fill(200);
  private bassHistI = 0;
  private novMean = 0.3;
  private novVar = 0.02;
  private bassShort = 0.3;
  private noveltyPrev = 0;
  private now = 0;

  // ----- learned beat model (optional) -----
  private nn: LiveBeatModel | null = null;
  private nnLastT = -1;
  private nnEnv = 0;
  private nnEnvT = 0;
  private nnChroma = new Float32Array(12);
  private featN = 0;
  private featT = new Float64Array(FEAT_RING);
  private featOdf = new Float32Array(FEAT_RING);
  private featLow = new Float32Array(FEAT_RING);
  private featHigh = new Float32Array(FEAT_RING);
  private featChroma = new Float32Array(FEAT_RING * 12);

  // ----- bar-level memory: section changes the fast detectors miss, and sections that come back -----
  private static readonly T = 4 + NUM_LOG_BANDS;
  private barPw = 0;
  private barCen = 0;
  private barBass = 0;
  private barOn = 0;
  private barBands = new Float32Array(NUM_LOG_BANDS);
  private barChroma = new Float32Array(12);
  private barHops = 0;
  private barStartT = 0;
  private lastDownIndex = -1;
  private barVecs: Float32Array[] = []; // per closed bar: z-scored timbre (T) + chroma (12)
  private barRaw: Float32Array[] = [];
  private tMean = new Float32Array(MusicAnalyzer.T);
  private tVar = new Float32Array(MusicAnalyzer.T).fill(1);
  private boundaryBar = 0; // index of the first bar of the current section
  private identAt = -1;
  private barNovPrev = 0;
  private barNovFloor = 0.4;
  private breakHold = 0;
  private fingerprints: { label: string; mean: Float32Array; bars: number }[] = [];
  /** letter of the section playing now ('' until the first one is identified) */
  sectionLabel = '';

  private silentFor = 0;
  private bpmSeen = 0;
  private bpmChanges: number[] = [];
  private playedFor = 0;

  /**
   * Forget what was learned from the previous song — tempo, meter, bar memory, sections, loudness reference —
   * so the next one is heard on its own terms. Called on a gap of silence, and by the app when the player
   * reports a new track.
   */
  newSong() {
    const t = this.hop.time;
    if (t - this.songStart < 5) return;
    this.songStart = t;
    const tr = new LiveBeatTracker(this.nn ? 1 / 50 : this.hopSec);
    tr.learned = !!this.nn;
    tr.onBeat = this.tracker.onBeat;
    if (this.beatSource === this.tracker) this.beatSource = tr;
    this.tracker = tr;
    this.lastDownIndex = -1;
    this.barVecs = [];
    this.barRaw = [];
    this.fingerprints = [];
    this.tMean.fill(0);
    this.tVar.fill(1);
    this.boundaryBar = 0;
    this.identAt = -1;
    this.barNovPrev = 0;
    this.barNovFloor = 0.4;
    this.sectionLabel = '';
    this.barPw = this.barCen = this.barBass = this.barOn = this.barHops = 0;
    this.barBands.fill(0);
    this.barChroma.fill(0);
    this.barStartT = t;
    this.dbHi = this.dbMid;
    this.musicStart = -1;
    this.bpmSeen = 0;
    this.bpmChanges = [];
    this.lastSection = t;
    this.events.push({ type: 'song', t, strength: 1 });
  }
  private songStart = -100;

  /**
   * Check the live beat clock against a whole-song analysis of the audio heard since analysis-clock time t0
   * (the offline model run over the recording so far, see heard.ts and LiveBeatTracker.guide).
   */
  guide(an: { beats: ArrayLike<number>; grid: BeatSource }, t0: number) {
    const n = an.beats.length;
    const beats = new Float64Array(n), pos = new Int32Array(n), perBar = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      const p = an.grid.phaseAt(an.beats[i] + 1e-3);
      beats[i] = an.beats[i] + t0;
      pos[i] = p.barBeat;
      perBar[i] = p.beatsPerBar;
    }
    this.tracker.guide(beats, pos, perBar);
  }

  onHop?: (f: HopFrame, a: MusicAnalyzer, odf: number, low: number, high: number) => void;

  constructor(sampleRate: number) {
    this.hop = new HopAnalyzer(sampleRate);
    this.hopSec = this.hop.hopSec;
    this.winDelay = 1024 / sampleRate;
    this.levels = new MilkdropLevels(this.hopSec);
    this.tracker = new LiveBeatTracker(this.hopSec);
    this.beatSource = this.tracker;
  }

  /** true while a learned model drives the beat clock */
  get learned() {
    return !!this.nn;
  }

  get time() {
    return this.hop.time;
  }

  /** every chunk of audio as it arrives (the recorder of heard.ts listens here) */
  onAudio?: (mono: Float32Array) => void;

  push(mono: Float32Array) {
    this.onAudio?.(mono);
    this.hop.push(mono, (f) => this.process(f));
    this.nn?.push(mono);
  }

  /**
   * Let a learned streaming model (Beat This! Live) drive the beat clock. Its beat activation replaces
   * the onset function for tempo and phase, its downbeat activation leads the bar-line decision, and
   * the accent, low-end and harmony features keep describing the meter. Pass null to go back.
   */
  useLiveModel(nn: LiveBeatModel | null) {
    if (this.nn) this.nn.onFrame = undefined;
    this.nn = nn;
    this.tracker = new LiveBeatTracker(nn ? 1 / 50 : this.hopSec);
    this.tracker.learned = !!nn;
    this.beatSource = this.tracker;
    this.lastDownIndex = -1;
    this.nnLastT = -1;
    if (nn) nn.onFrame = (t, beat, down) => this.onModelFrame(t, beat, down);
  }

  private onModelFrame(t: number, beatLogit: number, downLogit: number) {
    // hop features that arrived since the previous model frame
    let low = 0, high = 0, odf = 0, cnt = 0;
    const chroma = this.nnChroma;
    chroma.fill(0);
    const n = Math.min(this.featN, FEAT_RING);
    for (let i = 1; i <= n; i++) {
      const r = (((this.featN - i) % FEAT_RING) + FEAT_RING) % FEAT_RING;
      const ft = this.featT[r];
      if (ft <= this.nnLastT) break;
      if (ft > t) continue;
      low = Math.max(low, this.featLow[r]);
      high = Math.max(high, this.featHigh[r]);
      odf = Math.max(odf, this.featOdf[r]);
      for (let q = 0; q < 12; q++) chroma[q] += this.featChroma[r * 12 + q];
      cnt++;
    }
    this.nnLastT = t;
    const sig = (x: number) => 1 / (1 + Math.exp(-x));
    const act = sig(beatLogit);
    // envelope of the raw activation: what the visuals pulse on when the clock has no steady tempo to predict from
    this.nnEnv = Math.max(act, this.nnEnv * Math.exp(-(t - this.nnEnvT) / 0.09));
    this.nnEnvT = t;
    this.tracker.push(act, low, t, cnt ? chroma : undefined, high, odf, sig(downLogit));
  }

  private process(f: HopFrame) {
    const dt = this.hopSec;
    const t = f.t;
    this.now = t;
    this.levels.update(f);

    // ----- onset detection function -----
    const raw = 0.5 * f.flux + 0.35 * f.fluxLow + 0.15 * f.fluxHigh;
    this.odfMean = ema(this.odfMean, raw, dt, 0.5);
    const odf = Math.max(0, raw - this.odfMean);
    this.lowMean = ema(this.lowMean, f.fluxLow, dt, 0.5);
    const low = Math.max(0, f.fluxLow - this.lowMean);
    // onsets peak when they reach the centre of the analysis window → report beat times there
    this.highMean = ema(this.highMean, f.fluxHigh, dt, 0.5);
    const high = Math.max(0, f.fluxHigh - this.highMean);
    if (this.nn) {
      // a learned model supplies the beat activation, a little later: keep this hop's features until then
      const r = this.featN++ % FEAT_RING;
      this.featT[r] = t - this.winDelay;
      this.featOdf[r] = odf;
      this.featLow[r] = low;
      this.featHigh[r] = high;
      this.featChroma.set(f.chroma, r * 12);
    } else this.tracker.push(odf, low, t - this.winDelay, f.chroma, high);

    // peak picking (one hop delay)
    const dev = this.oPrev - this.oMean;
    if (
      this.oPrev > this.oPrev2 && this.oPrev >= odf &&
      dev > 1.5 * Math.sqrt(this.oVar) && t - this.lastOnset > 0.09
    ) {
      this.lastOnset = t - dt;
      this.onsetTimes.push(t - dt);
    }
    const a = 1 - Math.exp(-dt / 2);
    const d = odf - this.oMean;
    this.oMean += a * d;
    this.oVar += a * (d * d - this.oVar);
    this.oPrev2 = this.oPrev;
    this.oPrev = odf;
    while (this.onsetTimes.length && this.onsetTimes[0] < t - 4) this.onsetTimes.shift();
    const rate = this.onsetTimes.length / 4;

    // ----- energy & character -----
    const db = 20 * Math.log10(f.rms + 1e-9);
    this.dbShort = ema(this.dbShort, db, dt, 0.3);
    this.dbMid = ema(this.dbMid, db, dt, 2);
    if (this.dbMid > this.dbHi) this.dbHi = this.dbMid;
    else this.dbHi -= dt / 30; // release 1 dB / 30 s: a quiet passage stays quiet against the loud ones of the same song
    if (this.dbHi < -60) this.dbHi = -60;
    // loudness: relative to the recent peak (adapts to any volume) blended with absolute level
    const rel = clamp01((this.dbMid - (this.dbHi - 18)) / 18);
    const abs = clamp01((this.dbMid + 40) / 28); // −40 dBFS → 0, −12 dBFS → 1
    this.level = 0.55 * rel + 0.45 * abs;
    const silent = this.dbShort < -58;
    // a real gap of silence between two stretches of music is a new song: start listening afresh
    if (silent) this.silentFor += dt;
    else {
      if (this.silentFor > 0.7 && this.playedFor > 20) this.newSong();
      if (this.silentFor > 0.7) this.playedFor = 0;
      this.silentFor = 0;
      this.playedFor += dt;
    }
    // what the music is made of, over the last few seconds (see arousal() in features.ts)
    if (!silent) {
      this.aOdf = ema(this.aOdf, odf, dt, 3);
      this.aHigh = ema(this.aHigh, high, dt, 3);
      this.aPeak = ema(this.aPeak, bandPeak(f.logBands), dt, 3);
      this.aCen = ema(this.aCen, Math.max(50, f.centroid), dt, 3);
    }
    const ar = arousal(this.aOdf, this.aHigh, this.aPeak, this.aCen);
    // intensity of the music, moved by where this moment sits in the song's own dynamics
    this.energy = silent ? 0 : clamp01(ar.value * (0.6 + 0.4 * rel) * 1.15);
    if (f.centroid > 0) this.centroidS = ema(this.centroidS, f.centroid, dt, 1.5);
    this.brightness = clamp01((Math.log2(this.centroidS) - Math.log2(500)) / (Math.log2(5000) - Math.log2(500)));
    this.bassRatioS = ema(this.bassRatioS, f.bassRatio, dt, 1.5);
    // drums, not the number of notes (a string quartet plays many notes)
    this.percussive = clamp01(0.75 * ar.drums + 0.25 * clamp01((rate - 0.8) / 5)) * (0.5 + 0.5 * this.beatSource.confidence);

    // ----- novelty → section / drop / break -----
    const v = [this.level, this.brightness, this.bassRatioS, clamp01(rate / 6)];
    let nov = 0;
    for (let i = 0; i < 4; i++) {
      this.fast[i] = ema(this.fast[i], v[i], dt, 1.2);
      const ds = this.fast[i] - this.slow[i];
      this.slow[i] = ema(this.slow[i], v[i], dt, 10);
      this.slowVar[i] = ema(this.slowVar[i], ds * ds, dt, 20);
      nov += Math.abs(ds) / Math.sqrt(this.slowVar[i] + 0.004);
    }
    nov /= 4;
    // bass peak envelope (slow release) with a short delay line for the drop detector
    const bassDb = 20 * Math.log10(f.bass + 1e-6);
    this.bassPeak = Math.max(bassDb, this.bassPeak - dt * 0.8);
    this.bassHist[this.bassHistI] = this.bassPeak;
    this.bassHistI = (this.bassHistI + 1) % this.bassHist.length;
    const bassRef = this.bassHist[this.bassHistI]; // oldest ≈ 0.2 s ago
    // adaptive threshold on novelty
    const nd = nov - this.novMean;
    this.novMean = ema(this.novMean, nov, dt, 30);
    this.novVar = ema(this.novVar, nd * nd, dt, 30);
    const novThr = Math.max(0.55, this.novMean + 2.5 * Math.sqrt(this.novVar));
    this.bassShort = ema(this.bassShort, f.bassRatio, dt, 0.4);
    if (silent) this.musicStart = -1;
    else if (this.musicStart < 0) this.musicStart = t;
    if (this.musicStart >= 0 && t - this.musicStart < 2.5) this.dbSlow = this.dbShort;
    if (this.musicStart >= 0 && t - this.musicStart > 6) {
      if (nov > novThr && this.noveltyPrev <= novThr && t - this.lastSection > 7) {
        this.lastSection = t;
        this.events.push({ type: 'section', t, strength: nov / novThr, coarse: true });
      }
      // drop, fast path: the first kick that lands far above the recent bass peaks (bass returning after a
      // build-up/breakdown). Compared with the peak envelope from ~0.2 s ago, so it fires on that very kick.
      const bassJump = bassDb - bassRef;
      // drop, slow path: overall loudness jump with more bass
      const jumpDb = this.dbShort - this.dbSlow;
      const dropScore = jumpDb / 6 + Math.max(0, this.bassShort - this.bassRatioS) * 3;
      if (((bassJump > 8 && this.dbShort > -45) || (dropScore > 1 && jumpDb > 3 && low > 0)) && t - this.lastDrop > 8) {
        this.lastDrop = t;
        this.lastSection = t;
        this.flash = 1;
        this.flashT = t;
        this.events.push({ type: 'drop', t, strength: dropScore });
      }
      // a break is a drop in level that lasts, not the gap before the next phrase
      this.breakHold = jumpDb < -7 ? this.breakHold + dt : 0;
      if (this.breakHold > 0.45 && t - this.lastBreak > 8) {
        this.lastBreak = t;
        this.events.push({ type: 'break', t, strength: -jumpDb / 6 });
      }
    }
    this.noveltyPrev = nov;
    this.dbSlow = this.dbSlow < -80 ? this.dbShort : ema(this.dbSlow, this.dbShort, dt, 3);

    // a tempo that keeps being re-decided is not a tempo (free time, strings, ambient): remember the changes
    const bpmNow = this.tracker.bpm;
    if (bpmNow > 0 && this.bpmSeen > 0 && Math.abs(bpmNow / this.bpmSeen - 1) > 0.04) this.bpmChanges.push(t);
    if (bpmNow > 0) this.bpmSeen = bpmNow;
    while (this.bpmChanges.length && this.bpmChanges[0] < t - 20) this.bpmChanges.shift();

    this.trackBars(f, odf, t, silent);

    this.onHop?.(f, this, odf, low, high);
  }

  /** Build the per-render-frame state at visual time `t` (may be slightly ahead of analysis time). */
  frameAt(t: number, mode: LevelsMode, out?: MusicFrame): MusicFrame {
    const L = this.levels;
    const bs = this.beatSource;
    const ph = bs.phaseAt(t);
    const conf = bs.confidence;
    // with the clock unsettled, pulse on what is heard instead of on what is predicted
    const c = smoothstep(0.2, 0.55, conf) * (bs !== this.tracker ? 1 : this.bpmChanges.length >= 3 ? 0.25 : this.bpmChanges.length === 2 ? 0.6 : 1);
    const period = bs.bpm > 0 ? 60 / bs.bpm : 0.5;
    const tau = Math.min(0.13, 0.28 * period);
    const predicted = bs.bpm > 0 && ph.since >= 0 ? Math.exp(-ph.since / tau) : 0;
    // no confident clock: follow the beats as they are heard (the model's activation, or the low-end onsets)
    const heard = this.nn ? this.nnEnv * Math.exp(-Math.max(0, t - this.nnEnvT) / 0.09) : L.env[0];
    const beatPulse = c * predicted + (1 - c) * heard;
    const flash = this.flash * Math.exp(-Math.max(0, t - this.flashT) / 0.35);

    const enhanced = mode === 'enhanced';
    let bass = enhanced ? L.enh[0] : L.val[0];
    if (enhanced) bass = Math.min(4, bass + 0.55 * c * predicted * (0.4 + 0.6 * this.energy));
    const o = out ?? ({} as MusicFrame);
    o.t = t;
    o.bass = bass;
    o.mid = enhanced ? L.enh[1] : L.val[1];
    o.treb = enhanced ? L.enh[2] : L.val[2];
    o.bass_att = enhanced ? L.enhAtt[0] : L.att[0];
    o.mid_att = enhanced ? L.enhAtt[1] : L.att[1];
    o.treb_att = enhanced ? L.enhAtt[2] : L.att[2];
    o.bpm = bs.bpm;
    o.beatConf = conf;
    o.beatPhase = ph.phase;
    o.beatIndex = ph.index;
    o.barBeat = ph.barBeat;
    o.beatsPerBar = ph.beatsPerBar;
    o.beatPulse = beatPulse;
    o.barPulse = ph.barBeat === 0 ? beatPulse : 0;
    o.flash = flash;
    o.energy = this.energy;
    o.level = this.level;
    o.brightness = this.brightness;
    o.percussive = this.percussive;
    o.silence = this.dbShort < -58;
    o.section = this.sectionLabel;
    o.meter = this.beatSource === this.tracker ? this.tracker.meter : (this.beatSource as any).meterAt?.(t) ?? '4/4';
    return o;
  }

  // ------------------------------------------------------------------ bars and sections
  private trackBars(f: HopFrame, odf: number, t: number, silent: boolean) {
    this.barPw += f.rms * f.rms;
    this.barCen += Math.log2(Math.max(50, f.centroid));
    this.barBass += f.bassRatio;
    this.barOn += odf;
    for (let q = 0; q < NUM_LOG_BANDS; q++) this.barBands[q] += f.logBands[q];
    for (let q = 0; q < 12; q++) this.barChroma[q] += f.chroma[q];
    this.barHops++;
    // a boundary reported by the fast detectors this hop starts a new section at the bar being recorded
    for (let i = this.events.length - 1; i >= 0 && this.events[i].t === t; i--) {
      const e = this.events[i];
      if (e.type !== 'ident') this.markBoundary(this.barVecs.length, e);
    }
    // bar line? (without a beat: every 2 s, so beatless music still gets sections)
    const ph = this.tracker.phaseAt(t - this.winDelay);
    const beatOk = this.tracker.confidence > 0.25 && this.tracker.bpm > 0;
    let close = false;
    if (beatOk) {
      if (ph.barBeat === 0 && ph.index !== this.lastDownIndex && t - this.barStartT > 0.8) {
        close = true;
        this.lastDownIndex = ph.index;
      } else if (t - this.barStartT > 6) close = true;
    } else if (t - this.barStartT > 2) close = true;
    if (!close) return;
    const n = this.barHops;
    const T = MusicAnalyzer.T;
    if (n > 8 && !silent) {
      const raw = new Float32Array(T + 12);
      raw[0] = 10 * Math.log10(this.barPw / n + 1e-12);
      raw[1] = this.barCen / n;
      raw[2] = this.barBass / n;
      raw[3] = this.barOn / n;
      let bm = 0;
      for (let q = 0; q < NUM_LOG_BANDS; q++) bm += this.barBands[q] / n;
      bm /= NUM_LOG_BANDS;
      for (let q = 0; q < NUM_LOG_BANDS; q++) raw[4 + q] = this.barBands[q] / n - bm;
      let cn = 0;
      for (let q = 0; q < 12; q++) cn += this.barChroma[q] ** 2;
      cn = Math.sqrt(cn) || 1;
      for (let q = 0; q < 12; q++) raw[T + q] = this.barChroma[q] / cn;
      // running normalisation of the timbre part (so "different" means different for *this* music)
      const k = this.barRaw.length + 1;
      const a = Math.max(1 / 96, 1 / k);
      for (let d = 0; d < T; d++) {
        const dv = raw[d] - this.tMean[d];
        this.tMean[d] += a * dv;
        this.tVar[d] += a * (dv * dv - this.tVar[d]);
      }
      this.barRaw.push(raw);
      this.barVecs.push(this.normBar(raw));
      if (this.barRaw.length > 400) {
        // keep indices stable: drop nothing, just stop growing memory for very long sessions
        this.barRaw.splice(0, 200);
        this.barVecs.splice(0, 200);
        this.boundaryBar = Math.max(0, this.boundaryBar - 200);
        if (this.identAt >= 0) this.identAt = Math.max(0, this.identAt - 200);
      }
      this.onBarClosed(t);
    }
    this.barPw = this.barCen = this.barBass = this.barOn = 0;
    this.barBands.fill(0);
    this.barChroma.fill(0);
    this.barHops = 0;
    this.barStartT = t;
  }

  private normBar(raw: Float32Array) {
    const T = MusicAnalyzer.T;
    const v = new Float32Array(T + 12);
    for (let d = 0; d < T; d++) v[d] = (raw[d] - this.tMean[d]) / Math.sqrt(this.tVar[d] + 1e-6);
    v[0] *= 2; // loudness and brightness are what a listener hears first
    v[1] *= 1.5;
    for (let q = 0; q < 12; q++) v[T + q] = raw[T + q];
    return v;
  }

  private meanBars(a: number, b: number) {
    const T = MusicAnalyzer.T;
    const m = new Float32Array(T + 12);
    const cnt = Math.max(1, b - a);
    // re-normalise from the raw values with today's statistics (early bars were scaled with little data)
    for (let i = a; i < b; i++) {
      const v = this.normBar(this.barRaw[i]);
      for (let d = 0; d < T + 12; d++) m[d] += v[d] / cnt;
    }
    return m;
  }

  /** distance between two bar-group means: timbre in standard deviations plus harmony */
  private static dist(x: Float32Array, y: Float32Array) {
    const T = MusicAnalyzer.T;
    let d2 = 0, dot = 0, na = 0, nb = 0;
    for (let d = 0; d < T; d++) d2 += (x[d] - y[d]) ** 2;
    for (let q = T; q < T + 12; q++) {
      dot += x[q] * y[q];
      na += x[q] * x[q];
      nb += y[q] * y[q];
    }
    return Math.sqrt(d2 / T) + 2 * (1 - (na > 0 && nb > 0 ? dot / Math.sqrt(na * nb) : 0));
  }

  private markBoundary(bar: number, e: MusicEvent) {
    if (bar - this.boundaryBar < 2 && this.identAt >= 0) return; // same boundary seen twice
    this.closeSection(bar);
    this.boundaryBar = bar;
    this.identAt = bar + 2;
    // first guess: sections tend to alternate, so expect the one that followed this one last time
    if (!e.label) {
      const cur = this.sectionLabel;
      const order = this.fingerprints.map((x) => x.label);
      const i = order.lastIndexOf(cur, order.length - 2);
      if (cur && i >= 0 && i + 1 < order.length) e.label = order[i + 1];
    }
  }

  private static letter(n: number) {
    return n < 26 ? String.fromCharCode(65 + n) : String.fromCharCode(65 + (n % 26)) + Math.floor(n / 26);
  }

  private closeSection(endBar: number) {
    if (endBar - this.boundaryBar < 2 || !this.sectionLabel) return;
    const mean = this.meanBars(Math.min(endBar - 1, this.boundaryBar + 1), endBar);
    this.fingerprints.push({ label: this.sectionLabel, mean, bars: endBar - this.boundaryBar });
    if (this.fingerprints.length > 64) this.fingerprints.shift();
  }

  private onBarClosed(t: number) {
    const b = this.barVecs.length; // bars closed so far
    // ----- change between the 4 bars before the last two and the last two -----
    if (b >= 9 && b - 2 - this.boundaryBar >= 3) {
      const nov = MusicAnalyzer.dist(this.meanBars(b - 6, b - 2), this.meanBars(b - 2, b));
      // running ~30th percentile = how much this music changes from bar to bar anyway
      this.barNovFloor += nov < this.barNovFloor ? -0.021 : 0.009;
      const thr = Math.max(0.7, 1.25 * this.barNovFloor + 0.2);
      if (nov > thr && nov >= this.barNovPrev && this.identAt < 0) {
        const recent = t - Math.max(this.lastSection, this.lastDrop, this.lastBreak) < 2 * (t - this.barStartT) + 1;
        const e: MusicEvent = { type: 'section', t, strength: nov / thr };
        this.markBoundary(b - 2, e);
        this.identAt = b; // the two bars after the boundary are already here
        if (!recent) {
          this.lastSection = t;
          this.events.push(e);
        }
      }
      this.barNovPrev = nov;
    }
    // ----- two bars into a section: have we heard this before? -----
    if (this.identAt >= 0 && b >= this.identAt) {
      this.identAt = -1;
      const from = Math.min(b - 1, this.boundaryBar);
      const cur = this.meanBars(from, b);
      let best = '', bd = Infinity;
      for (const fp of this.fingerprints) {
        const d = MusicAnalyzer.dist(cur, fp.mean);
        if (d < bd) {
          bd = d;
          best = fp.label;
        }
      }
      const known = bd < Math.max(0.62, 1.1 * this.barNovFloor);
      const label = known ? best : MusicAnalyzer.letter(new Set(this.fingerprints.map((x) => x.label).concat(this.sectionLabel ? [this.sectionLabel] : [])).size);
      this.sectionLabel = label;
this.events.push({ type: 'ident', t, strength: known ? 1 - bd : 0, label });
    } else if (!this.sectionLabel && b >= 2) {
      this.sectionLabel = 'A';
      this.events.push({ type: 'ident', t, strength: 0, label: 'A' });
    }
  }

  drainEvents() {
    const e = this.events;
    this.events = [];
    return e;
  }
}
