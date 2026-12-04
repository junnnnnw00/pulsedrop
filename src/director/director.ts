import type { Library, PresetInfo } from './library';
import type { Engine, Prepared } from '../engine/engine';
import type { MusicEvent, MusicFrame } from '../audio/music';

export type DirectorMode = 'auto' | 'shuffle' | 'locked';
export type TransitionStyle = 'smooth' | 'punchy' | 'classic';

export interface DirectorSettings {
  mode: DirectorMode;
  style: TransitionStyle;
  pace: number; // 0.5 (slow changes) … 2 (fast)
  favoritesOnly: boolean;
  hardCuts: boolean;
}

export interface MusicTarget {
  energy: number;
  brightness: number;
  percussive: number;
}

/** What a preset should look like for a given musical moment (all 0..1 library ranks). */
export function scorePreset(inf: PresetInfo, t: MusicTarget) {
  const tm = 0.12 + 0.78 * t.energy;
  const tl = 0.3 + 0.5 * t.energy;
  const ts = 0.25 + 0.45 * t.energy + 0.2 * t.brightness;
  const td = 0.2 + 0.65 * t.brightness;
  const tr = 0.25 + 0.65 * t.percussive;
  const d =
    1.0 * (inf.motion - tm) ** 2 +
    0.6 * (inf.lum - tl) ** 2 +
    0.45 * (inf.sat - ts) ** 2 +
    0.45 * (inf.detail - td) ** 2 +
    0.7 * (inf.react - tr) ** 2;
  return -d / 0.05;
}

export function pickPreset(
  lib: Library,
  target: MusicTarget,
  opts: { exclude?: Set<number>; recent?: number[]; random?: () => number; temperature?: number; favoritesOnly?: boolean; shuffle?: boolean }
) {
  const rnd = opts.random ?? Math.random;
  const recent = new Set(opts.recent ?? []);
  const T = opts.temperature ?? 1;
  let best = -1, bestS = -Infinity;
  for (let i = 0; i < lib.size; i++) {
    if (!lib.eligible(i, opts.favoritesOnly) || opts.exclude?.has(i)) continue;
    let s = opts.shuffle || !lib.profiled ? 0 : scorePreset(lib.info[i], target);
    if (recent.has(i)) s -= 8;
    if (lib.isFav(i)) s += 1.2;
    // Gumbel noise → softmax sampling (variety without losing the match)
    const g = -Math.log(-Math.log(Math.max(1e-12, rnd())));
    s += g * (opts.shuffle ? 1 : T);
    if (s > bestS) {
      bestS = s;
      best = i;
    }
  }
  if (best < 0 && opts.favoritesOnly) return pickPreset(lib, target, { ...opts, favoritesOnly: false });
  return best;
}

interface Slot {
  idx: number;
  p: Promise<Prepared>;
  prepared?: Prepared;
  target: MusicTarget;
  failed?: boolean;
}

interface Pending {
  blend: number;
  hard: boolean;
  slot: 'main' | 'drop';
  when: 'now' | 'beat' | 'downbeat';
  reason: string;
}

/**
 * Live director: keeps the next preset compiled in the background (plus a high-energy one for drops),
 * and switches on musically meaningful moments — phrase boundaries, section changes, drops —
 * landing exactly on the (predicted) beat.
 */
export class Director {
  settings: DirectorSettings = { mode: 'auto', style: 'smooth', pace: 1, favoritesOnly: false, hardCuts: true };
  current = -1;
  history: number[] = [];
  private histPos = -1;
  private main: Slot | null = null;
  private drop: Slot | null = null;
  private manual: Slot | null = null;
  private pending: Pending | null = null;
  private lastSwitch = -1e9;
  private lastBeatIndex = -1;
  private barsSinceSwitch = 0;
  private now = 0;
  private lastRefresh = 0;
  /** the scene each section of the song was last shown with (section letter → preset) */
  private sectionScene = new Map<string, number>();
  private sectionNow = '';
  onChange?: (idx: number, info: PresetInfo, reason: string) => void;

  constructor(private lib: Library, private engine: Engine) {}

  get holdSeconds() {
    return this.now - this.lastSwitch;
  }

  get upcoming() {
    return this.main?.idx ?? -1;
  }

  private prepare(idx: number, target: MusicTarget): Slot {
    if (idx < 0) idx = 0;
    const slot: Slot = { idx, target, p: this.engine.prepare(idx, this.lib.preset(idx)) };
    slot.p.then(
      (pr) => (slot.prepared = pr),
      (e) => {
        console.warn('preset failed', this.lib.info[idx]?.name, e);
        slot.failed = true;
      }
    );
    return slot;
  }

  private release(s: Slot | null) {
    if (!s) return;
    if (s.prepared) this.engine.discard(s.prepared);
    else s.p.then((pr) => this.engine.discard(pr), () => {});
  }

  private targetOf(m: MusicFrame): MusicTarget {
    return { energy: m.energy, brightness: m.brightness, percussive: m.percussive };
  }

  private pick(target: MusicTarget) {
    const exclude = new Set<number>([this.current, this.main?.idx ?? -1, this.drop?.idx ?? -1]);
    return pickPreset(this.lib, target, {
      exclude,
      recent: this.history.slice(-40),
      favoritesOnly: this.settings.favoritesOnly,
      shuffle: this.settings.mode === 'shuffle',
      temperature: 1.1,
    });
  }

  /** Start with a preset immediately (first frame). */
  async start(m: MusicFrame) {
    for (let attempt = 0; attempt < 5 && this.current < 0; attempt++) {
      const idx = this.pick(this.targetOf(m));
      try {
        const pr = await this.prepare(idx, this.targetOf(m)).p;
        if (this.engine.commit(pr, 0)) {
          this.lastSwitch = this.now;
          this.current = pr.idx;
          this.history.push(pr.idx);
          this.histPos = 0;
          this.onChange?.(pr.idx, this.lib.info[pr.idx], 'start');
        } else this.lib.markBroken(idx);
      } catch {
        this.lib.markBroken(idx);
      }
    }
  }

  /** the running preset threw: drop it for this session and cut away */
  presetFailed() {
    if (this.current < 0) return;
    this.lib.markBroken(this.current);
    this.pending = null;
    this.hardCut();
  }

  private switchTo(pr: Prepared, blend: number, reason: string, fromHistory = false) {
    if (!this.engine.commit(pr, blend)) {
      this.lib.markBroken(pr.idx);
      this.main = null;
      this.hardCut();
      return;
    }
    this.current = pr.idx;
    // a change of scene inside a section becomes that section's scene
    if (this.sectionNow && ['phrase', 'time', 'manual', 'manual-cut', 'select', 'classic-cut'].includes(reason)) this.sectionScene.set(this.sectionNow, pr.idx);
    if (!fromHistory) {
      this.history = this.history.slice(0, this.histPos + 1);
      this.history.push(pr.idx);
      if (this.history.length > 200) this.history.shift();
      this.histPos = this.history.length - 1;
    }
    this.lastSwitch = this.now;
    this.barsSinceSwitch = 0;
    this.onChange?.(pr.idx, this.lib.info[pr.idx], reason);
  }

  private blendFor(m: MusicFrame, kind: 'phrase' | 'section' | 'manual' | 'timeout') {
    const beat = m.bpm > 0 && m.beatConf > 0.3 ? 60 / m.bpm : 0.5;
    const st = this.settings.style;
    if (st === 'classic') return 2.7; // Milkdrop's default blend time
    let beats: number;
    if (st === 'punchy') beats = m.energy > 0.6 ? 1 : m.energy > 0.35 ? 2 : 4;
    else beats = m.energy > 0.7 ? 4 : m.energy > 0.4 ? 8 : 16;
    if (kind === 'manual') beats = Math.min(beats, 4);
    if (m.beatConf < 0.3) return st === 'punchy' ? 1.5 : 5;
    return Math.max(0.4, Math.min(12, beats * beat));
  }

  /** User actions */
  next() {
    if (!this.main || this.main.failed) this.main = this.prepare(this.pick({ energy: 0.5, brightness: 0.5, percussive: 0.5 }), { energy: 0.5, brightness: 0.5, percussive: 0.5 });
    this.pending = { blend: -1, hard: false, slot: 'main', when: 'beat', reason: 'manual' };
  }

  hardCut() {
    if (!this.main || this.main.failed) this.main = this.prepare(this.pick({ energy: 0.7, brightness: 0.5, percussive: 0.6 }), { energy: 0.7, brightness: 0.5, percussive: 0.6 });
    this.pending = { blend: 0, hard: true, slot: 'main', when: 'now', reason: 'manual-cut' };
  }

  select(idx: number, blend = 1.5, reason = 'select') {
    this.release(this.manual);
    this.manual = this.prepare(idx, { energy: 0.5, brightness: 0.5, percussive: 0.5 });
    const slot = this.manual;
    slot.p.then(async (pr) => {
      await this.whenReady(pr);
      if (this.manual !== slot) return;
      this.manual = null;
      this.switchTo(pr, blend, reason);
    }, () => {});
  }

  private async whenReady(pr: Prepared) {
    const t0 = performance.now();
    while (!this.engine.isReady(pr) && performance.now() - t0 < 8000) await new Promise((r) => setTimeout(r, 16));
  }

  back() {
    if (this.histPos <= 0) return;
    this.histPos--;
    const idx = this.history[this.histPos];
    this.engine.prepare(idx, this.lib.preset(idx)).then(async (pr) => {
      await this.whenReady(pr);
      this.switchTo(pr, 1, 'back', true);
    }, () => {});
  }

  forward() {
    if (this.histPos >= this.history.length - 1) return this.next();
    this.histPos++;
    const idx = this.history[this.histPos];
    this.engine.prepare(idx, this.lib.preset(idx)).then(async (pr) => {
      await this.whenReady(pr);
      this.switchTo(pr, 1, 'forward', true);
    }, () => {});
  }

  /** Called every render frame. */
  update(m: MusicFrame, events: MusicEvent[]) {
    this.now = m.t;
    if (this.current < 0) return;
    const S = this.settings;
    const auto = S.mode !== 'locked';
    const target = this.targetOf(m);
    const hold = this.holdSeconds;

    // bar counting
    const newBeat = m.beatIndex !== this.lastBeatIndex;
    const isDownbeat = newBeat && m.barBeat === 0 && m.beatConf > 0.3;
    if (isDownbeat) this.barsSinceSwitch++;
    this.lastBeatIndex = m.beatIndex;

    // keep candidates compiled in the background
    if (auto) {
      if (this.main?.failed) this.main = null;
      if (this.drop?.failed) this.drop = null;
      if (!this.main && hold > 1) this.main = this.prepare(this.pick(target), target);
      // refresh the candidate if the music drifted away from what it was chosen for
      if (this.main?.prepared && !this.pending && m.t - this.lastRefresh > 4) {
        this.lastRefresh = m.t;
        const drift = Math.abs(this.main.target.energy - target.energy) + 0.5 * Math.abs(this.main.target.brightness - target.brightness);
        if (drift > 0.3 && S.mode === 'auto') {
          this.release(this.main);
          this.main = this.prepare(this.pick(target), target);
        }
      }
      if (S.hardCuts && !this.drop && hold > 2 && m.energy < 0.75) {
        const dt = { energy: 0.95, brightness: Math.max(0.5, target.brightness), percussive: 0.9 };
        this.drop = this.prepare(this.pick(dt), dt);
      }
    }

    // sections that come back bring their scene back
    for (const e of events) {
      if (e.type !== 'ident' || !e.label) continue;
      this.sectionNow = e.label;
      const remembered = this.sectionScene.get(e.label);
      if (auto && S.mode === 'auto' && remembered !== undefined && remembered !== this.current && !this.pending && e.strength > 0 && !this.lib.isBanned(remembered)) {
        this.select(remembered, this.blendFor(m, 'section'), 'return');
      } else if (remembered === undefined) this.sectionScene.set(e.label, this.current);
    }
    if (this.sectionScene.size > 40) this.sectionScene.clear();

    // decide when to switch
    const minHold = (S.style === 'classic' ? 14 : 22 - 10 * m.energy) / S.pace;
    const maxHold = minHold * 2.4;
    if (auto && !this.pending) {
      for (const e of events) {
        if (e.type === 'drop' && S.hardCuts && hold > 4) {
          // a ~0.2 s blend still reads as a cut, but carries the old image so a slow-building preset never flashes black
          this.pending = { blend: S.style === 'smooth' ? 0.25 : 0.15, hard: true, slot: this.drop?.prepared ? 'drop' : 'main', when: 'now', reason: 'drop' };
        } else if ((e.type === 'section' || e.type === 'break') && hold > minHold * 0.45) {
          this.pending = { blend: this.blendFor(m, 'section'), hard: false, slot: 'main', when: m.beatConf > 0.35 ? 'downbeat' : 'now', reason: e.type };
        }
      }
      if (!this.pending) {
        const phraseBars = m.energy > 0.55 ? 8 : 16;
        if (m.beatConf > 0.4 && isDownbeat && hold > minHold && this.barsSinceSwitch % phraseBars === 0) {
          this.pending = { blend: this.blendFor(m, 'phrase'), hard: false, slot: 'main', when: 'now', reason: 'phrase' };
        } else if (S.style === 'classic' && hold > minHold && m.bass > 1.6 && m.beatPulse > 0.8 && Math.random() < 0.08) {
          this.pending = { blend: 0, hard: true, slot: 'main', when: 'now', reason: 'classic-cut' }; // Milkdrop-style hard cut on a loud beat
        } else if (hold > maxHold || (m.beatConf < 0.25 && hold > minHold * 1.3)) {
          this.pending = { blend: this.blendFor(m, 'timeout'), hard: false, slot: 'main', when: m.beatConf > 0.35 ? 'downbeat' : 'now', reason: 'time' };
        }
        if (m.silence && this.pending?.reason !== 'drop') this.pending = null; // hold still during silence
      }
    }

    // execute
    const p = this.pending;
    if (!p) return;
    const slot = p.slot === 'drop' ? this.drop : this.main;
    if (!slot || slot.failed) {
      this.pending = null;
      return;
    }
    const ready = slot.prepared && this.engine.isReady(slot.prepared);
    if (!ready) return; // wait (still compiling) — will fire on a later beat
    if (!this.engine.linkOk(slot.prepared!)) {
      // shader didn't compile on this GPU: drop it, a fresh candidate is prepared next frame
      this.lib.markBroken(slot.idx);
      this.release(slot);
      if (p.slot === 'drop') this.drop = null;
      else this.main = null;
      if (p.slot === 'drop') p.slot = 'main';
      return;
    }
    const onTime =
      p.when === 'now' ||
      (p.when === 'beat' && (newBeat || m.beatConf < 0.3)) ||
      (p.when === 'downbeat' && (isDownbeat || m.beatConf < 0.3));
    if (!onTime) return;
    const blend = p.blend < 0 ? this.blendFor(m, 'manual') : p.blend;
    this.switchTo(slot.prepared!, blend, p.reason);
    if (p.slot === 'drop') this.drop = null;
    else this.main = null;
    this.pending = null;
  }
}
