/**
 * Music that is only heard (Spotify, a browser tab, a microphone) has no file to analyse ahead. So it is
 * recorded while it plays, and the recording is read by the whole-song model again and again:
 *
 *  - every 25 s or so, everything heard since the song began is analysed, and the live beat clock is checked
 *    against it: tempo level, on the beat or between beats, bar line, bar length (LiveBeatTracker.guide);
 *  - when the song ends, the analysis of all of it is kept under the player's title and artist;
 *  - when that song plays again, the kept analysis runs the picture from the first bar: every beat, bar and
 *    section known to the end. Where in the song we are is found by laying the onsets heard in the last
 *    seconds over the onsets of the recording, so it does not depend on how exactly the player reports its
 *    position, and a seek is found again within seconds.
 *
 * Only measurements are kept (beat times, sections, an onset curve of a few kilobytes per minute): no audio.
 */
import type { MusicAnalyzer } from './music';
import type { TrackAnalysis, TrackData } from './offline';
import { KnownTrack } from './known';

/**
 * Audio kept for the analysis at the end of the song, 16 bit mono: 5.5 MB a minute at 48 kHz, 44 MB at most.
 * A longer song is remembered up to here. A song whose analysis is already kept is not recorded at all.
 */
const MAX_SEC = 8 * 60;
/** what a check of the live clock reads: the last minute and a half, not the whole song again (17 MB, 2 s of work) */
const GUIDE_SPAN = 90;
const FIRST = 30, EVERY = 25; // s of music before the first re-analysis, and between the following ones
const BLOCK = 1 << 18;

/** a recording of what was heard since a song began: audio (16 bit) and its onset curve */
export class Heard {
  private blocks: Int16Array[] = [];
  private n = 0;
  private env: Float32Array = new Float32Array(4096);
  private envN = 0;
  /** analysis-clock time at which envelope value 0 begins */
  envT0 = NaN;
  /** player position (s) at the first sample, NaN when unknown */
  pos0 = NaN;
  /** false after a pause or a seek: time in the recording is not time in the song any more */
  clean = true;
  /** onsets only, no audio: the song's analysis is kept already */
  mute = false;

  constructor(readonly sr: number, readonly hopSec: number, readonly t0: number) {}

  get seconds() {
    return this.n / this.sr;
  }
  get full() {
    return this.n >= MAX_SEC * this.sr;
  }
  get hops() {
    return this.envN;
  }

  push(mono: Float32Array) {
    if (this.full || this.mute) return;
    for (let i = 0; i < mono.length; i++) {
      const b = this.n >> 18, o = this.n & (BLOCK - 1);
      if (!this.blocks[b]) this.blocks[b] = new Int16Array(BLOCK);
      const v = mono[i] * 32767;
      this.blocks[b][o] = v > 32767 ? 32767 : v < -32768 ? -32768 : v;
      this.n++;
    }
  }

  /** onset strength of the hop that ended at analysis-clock time t */
  hop(odf: number, t: number) {
    if (Number.isNaN(this.envT0)) this.envT0 = t - this.hopSec;
    if (this.envN === this.env.length) {
      const e = new Float32Array(this.env.length * 2);
      e.set(this.env);
      this.env = e;
    }
    this.env[this.envN++] = Math.sqrt(Math.max(0, odf));
  }

  /** the recording as samples: without its last `dropSec` seconds, and only the last `lastSec` of what is left */
  audio(dropSec = 0, lastSec = Infinity) {
    const end = Math.max(0, this.n - Math.round(dropSec * this.sr));
    const start = Math.max(0, end - Math.min(end, Math.round(lastSec * this.sr)));
    const out = new Float32Array(end - start);
    for (let i = start; i < end; i++) out[i - start] = this.blocks[i >> 18][i & (BLOCK - 1)] / 32767;
    return out;
  }

  /** give the audio back (the onset curve stays) */
  release() {
    this.blocks = [];
    this.n = 0;
    this.mute = true;
  }

  /** the onset curve from hop a to hop b */
  curve(a = 0, b = this.envN) {
    return this.env.subarray(Math.max(0, a), Math.min(this.envN, b));
  }

  /** the onset curve in a byte per hop, for keeping */
  packed() {
    const e = this.curve();
    const sorted = Float32Array.from(e).sort();
    const top = sorted[Math.floor(sorted.length * 0.995)] || 1;
    return Uint8Array.from(e, (v) => Math.min(255, Math.round((255 * v) / top)));
  }

  /** a new recording that begins `sec` seconds before the end of this one (a song that began before we knew) */
  tail(sec: number, now: number) {
    const k = Math.min(this.n, Math.round(sec * this.sr)); // (nothing when this recording kept no audio)
    const h = new Heard(this.sr, this.hopSec, now - k / this.sr);
    for (let i = this.n - k; i < this.n; i++) {
      const b = h.n >> 18, o = h.n & (BLOCK - 1);
      if (!h.blocks[b]) h.blocks[b] = new Int16Array(BLOCK);
      h.blocks[b][o] = this.blocks[i >> 18][i & (BLOCK - 1)];
      h.n++;
    }
    const eh = Math.min(this.envN, Math.floor(k / this.sr / this.hopSec));
    if (eh > 0 && !Number.isNaN(this.envT0)) {
      h.envT0 = this.envT0 + (this.envN - eh) * this.hopSec;
      for (let i = this.envN - eh; i < this.envN; i++) h.hop(this.env[i] * this.env[i], 0);
    }
    return h;
  }
}

/** what is kept of a song that was heard to the end (or far enough) */
export interface HeardRecord {
  key: string;
  v: 1;
  title: string;
  artist: string;
  duration: number; // of the song, as the player reports it (0 = unknown)
  seconds: number; // of music the analysis covers
  pos0: number; // player position at the start of the analysis (NaN = unknown)
  hopSec: number;
  envU0: number; // time in the analysis at which env[0] begins
  env: Uint8Array;
  an: TrackData;
  saved: number;
}

export const songKey = (m: { title: string; artist: string; duration: number }) => `${m.artist.trim().toLowerCase()}|${m.title.trim().toLowerCase()}|${Math.round(m.duration)}`;

/**
 * Where does `win` (onsets heard just now) lie in `env` (onsets of the kept recording)? Normalised correlation
 * at every start from `from` to `to`; returns the best start, refined between hops, and how good it is (0..1).
 */
export function locate(env: Uint8Array, win: Float32Array, from: number, to: number) {
  const W = win.length;
  let mw = 0;
  for (let i = 0; i < W; i++) mw += win[i];
  mw /= W;
  let vw = 0;
  const w = new Float32Array(W);
  for (let i = 0; i < W; i++) {
    w[i] = win[i] - mw;
    vw += w[i] * w[i];
  }
  const a = Math.max(0, Math.floor(from)), b = Math.min(env.length - W, Math.ceil(to));
  if (vw <= 0 || b < a) return { at: -1, score: 0 };
  const score = new Float32Array(b - a + 1);
  let best = -1, bi = 0;
  for (let s = a; s <= b; s++) {
    let dot = 0, se = 0, se2 = 0;
    for (let i = 0; i < W; i++) {
      const e = env[s + i];
      dot += w[i] * e;
      se += e;
      se2 += e * e;
    }
    const ve = se2 - (se * se) / W;
    const r = ve > 0 ? dot / Math.sqrt(vw * ve) : 0;
    score[s - a] = r;
    if (r > best) {
      best = r;
      bi = s - a;
    }
  }
  // between hops: the top of a parabola through the best value and its neighbours
  let frac = 0;
  if (bi > 0 && bi < score.length - 1) {
    const l = score[bi - 1], c = score[bi], r = score[bi + 1];
    const d = l - 2 * c + r;
    if (d < 0) frac = Math.max(-0.5, Math.min(0.5, (0.5 * (l - r)) / d));
  }
  return { at: a + bi + frac, score: best };
}

const WIN_SEC = 8; // onsets compared
const GOOD = 0.5; // correlation that counts as "this is the place"

/** follows a kept analysis while its song plays again */
class Follower {
  readonly known: KnownTrack;
  /** analysis-clock time minus time in the kept analysis; NaN until the place is found */
  off = NaN;
  private last: number[] = [];
  private misses = 0;
  private nextTry = 0;
  tries = 0;

  constructor(readonly rec: HeardRecord, an: TrackAnalysis) {
    this.known = new KnownTrack(an);
  }

  /** look for the place; `coarse` is the offset the player's own position suggests (NaN = none) */
  seek(h: Heard, now: number, coarse: number) {
    if (now < this.nextTry || Number.isNaN(h.envT0)) return;
    const W = Math.round(WIN_SEC / h.hopSec);
    if (h.hops < W + 2) return;
    this.nextTry = now + (Number.isNaN(this.off) ? 1 : 2);
    this.tries++;
    const win = h.curve(h.hops - W - 1, h.hops - 1); // the newest hop may still be filling
    const tWin = h.envT0 + (h.hops - W - 1) * h.hopSec; // analysis-clock time at which the window begins
    const idx = (off: number) => (tWin - off - this.rec.envU0) / this.rec.hopSec;
    const env = this.rec.env;
    let r: { at: number; score: number };
    if (!Number.isNaN(this.off)) r = locate(env, win, idx(this.off) - 0.5 / h.hopSec, idx(this.off) + 0.5 / h.hopSec);
    else if (!Number.isNaN(coarse)) r = locate(env, win, idx(coarse) - 2.5 / h.hopSec, idx(coarse) + 2.5 / h.hopSec);
    else r = locate(env, win, 0, env.length);
    // the player's position was off by more than was searched (or there was none): look through the whole song
    if (r.score < GOOD && Number.isNaN(this.off) && !Number.isNaN(coarse) && this.tries % 4 === 0) r = locate(env, win, 0, env.length);
    if (r.score >= GOOD) {
      const off = tWin - (this.rec.envU0 + r.at * this.rec.hopSec);
      this.misses = 0;
      if (Number.isNaN(this.off)) {
        // twice the same answer before it is believed
        if (this.last.length && Math.abs(this.last[this.last.length - 1] - off) < 0.03) this.off = off;
        this.last = [off];
      } else {
        this.last.push(off);
        if (this.last.length > 3) this.last.shift();
        this.off = this.last.slice().sort((x, y) => x - y)[this.last.length >> 1];
      }
    } else if (!Number.isNaN(this.off) && ++this.misses >= 4) {
      // lost: a seek, a pause, another version of the song
      this.off = NaN;
      this.last = [];
      this.misses = 0;
    }
  }

  /** the kept analysis, set to analysis-clock time t; null while the place is unknown or outside what was kept */
  at(t: number) {
    if (Number.isNaN(this.off)) return null;
    const u = t - this.off;
    if (u < 0 || u > this.rec.seconds - 1.5) return null;
    this.known.sync(t, u, false);
    return this.known;
  }
}

export interface HeardDeps {
  /** run the whole-song analysis (off the main thread); null when it cannot run now */
  analyse(mono: Float32Array, sr: number): Promise<TrackAnalysis | null>;
  load(key: string): Promise<HeardRecord | undefined>;
  save(rec: HeardRecord): Promise<void>;
  /** rebuild a kept analysis */
  revive(d: TrackData): TrackAnalysis;
  /** strip what cannot be kept */
  strip(a: TrackAnalysis): TrackData;
}

type Meta = { title: string; artist: string; duration: number };

/** one per audio source: records, re-analyses, remembers, and follows songs it has heard before */
export class HeardSession {
  private h: Heard | null = null;
  private an: MusicAnalyzer | null = null;
  private sr = 0;
  private meta: Meta | null = null;
  private busy = false;
  private nextAt = FIRST;
  private follower: Follower | null = null;
  private coarse = NaN;
  private lastPos = NaN;
  private lastPosT = 0;
  private paused = false;
  /** for the status line and tests */
  stats = { readings: 0, saved: 0, followed: false, covered: 0 };

  constructor(private deps: HeardDeps) {}

  attach(an: MusicAnalyzer, sr: number) {
    this.detach();
    this.an = an;
    this.sr = sr;
    this.h = new Heard(sr, an.hopSec, an.time);
    an.onAudio = (mono) => this.audio(mono);
    an.onHop = (f, _a, odf) => this.h?.hop(odf, f.t);
  }

  detach() {
    if (this.an) this.an.onAudio = this.an.onHop = undefined;
    this.an = null;
    this.h = null;
    this.meta = null;
    this.follower = null;
    this.stats.followed = false;
  }

  private audio(mono: Float32Array) {
    const h = this.h, an = this.an;
    if (!h || !an) return;
    h.push(mono);
    const complete = this.follower && this.follower.rec.duration > 0 && this.follower.rec.seconds > this.follower.rec.duration - 6;
    // a song that is kept whole needs neither checks nor another recording
    if (complete && !h.mute) h.release();
    if (this.busy || h.full || h.mute || !h.clean || h.seconds < this.nextAt) return;
    this.busy = true;
    const part = h.audio(0, GUIDE_SPAN);
    const from = h.t0 + h.seconds - part.length / h.sr;
    this.deps.analyse(part, h.sr).then((a) => {
      // only if this is still the recording that was sent
      if (a && this.h === h && this.an === an) {
        an.guide(a, from);
        this.stats.readings++;
      }
    }).catch(() => undefined).finally(() => {
      this.busy = false;
      this.nextAt = Math.max(this.nextAt, (this.h?.seconds ?? 0) + EVERY);
    });
  }

  /** the song that just ended: analyse all of it and keep it (if it was heard cleanly and far enough) */
  private keep(h: Heard, meta: Meta | null, dropSec: number) {
    if (!meta || !h.clean || h.mute || h.seconds - dropSec < 45) return;
    const key = songKey(meta);
    const seconds = h.seconds - dropSec;
    const env = h.packed(), envU0 = h.envT0 - h.t0, pos0 = h.pos0, hopSec = h.hopSec;
    this.deps.load(key).then((old) => {
      // a kept analysis that covers more of the song stays
      if (old && old.seconds >= seconds - 5) return;
      return this.deps.analyse(h.audio(dropSec), h.sr).then((a) => {
        if (!a) return;
        this.stats.saved++;
        return this.deps.save({ key, v: 1, title: meta.title, artist: meta.artist, duration: meta.duration, seconds, pos0, hopSec, envU0, env, an: this.deps.strip(a), saved: Date.now() });
      });
    }).catch(() => undefined);
  }

  /**
   * The player reports another song (meta), or the analyzer heard one begin (null). `position` is how far into
   * the song the player is right now, NaN when unknown.
   */
  song(meta: Meta | null, position = NaN) {
    const an = this.an, old = this.h;
    if (!an) return;
    // the new song began `position` seconds ago, before anyone told us: its start is at the end of the old recording
    const lead = position >= 0 && position < 6 ? position + 0.3 : 0;
    if (old) this.keep(old, this.meta, lead);
    this.h = old && lead > 0 ? old.tail(lead, an.time) : new Heard(this.sr, an.hopSec, an.time);
    this.h.pos0 = Number.isNaN(position) ? NaN : position - this.h.seconds;
    this.meta = meta;
    this.nextAt = FIRST;
    this.follower = null;
    this.coarse = NaN;
    this.lastPos = NaN;
    this.paused = false;
    this.stats.followed = false;
    this.stats.covered = 0;
    if (meta) {
      const h = this.h;
      this.deps.load(songKey(meta)).then((rec) => {
        if (!rec || rec.v !== 1 || this.h !== h) return;
        this.follower = new Follower(rec, this.deps.revive(rec.an));
        this.stats.covered = rec.seconds;
      }).catch(() => undefined);
    }
  }

  /** the player's position and state, whenever it is asked */
  position(pos: number, playing: boolean) {
    const an = this.an, h = this.h;
    if (!an || !h) return;
    const now = an.time;
    const jumped = !Number.isNaN(this.lastPos) && Math.abs(pos - (this.lastPos + (now - this.lastPosT))) > 2.5;
    if (!playing) {
      // paused: the recording no longer runs with the song
      this.paused = true;
      h.clean = false;
      if (this.follower) this.follower.off = NaN;
    } else if (jumped || this.paused) {
      // playing again, or moved to another place: record from here
      this.paused = false;
      const fresh = (this.h = new Heard(this.sr, an.hopSec, now));
      fresh.pos0 = pos;
      this.nextAt = FIRST;
      if (this.follower) this.follower.off = NaN;
    }
    this.lastPos = pos;
    this.lastPosT = now;
    const r = this.follower?.rec;
    this.coarse = r && !Number.isNaN(r.pos0) ? now - (pos - r.pos0) : NaN;
  }

  /**
   * Once per frame, with the analysis-clock time the frame is drawn for: the kept analysis of this song, in
   * place, or null when the song is new (or the place in it is not found yet).
   */
  frame(t: number): KnownTrack | null {
    const f = this.follower, h = this.h, an = this.an;
    if (!f || !h || !an) return null;
    f.seek(h, an.time, this.coarse);
    const k = f.at(t);
    this.stats.followed = !!k;
    return k;
  }
}
