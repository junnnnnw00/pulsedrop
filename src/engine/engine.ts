// Butterchurn (Milkdrop 2 for WebGL) wrapper: our analysis drives the Milkdrop audio vars,
// beat modifiers are layered on top of each preset's own per-frame equations,
// and presets are compiled ahead of time so transitions never hitch.
// @ts-ignore vendored JS
import butterchurn from '../vendor/butterchurn.js';
import type { MusicFrame } from '../audio/music';
import type { TouchState } from './touch';

export interface Prepared {
  idx: number;
  preset: any; // butterchurn-prepared preset
}

export interface EngineOptions {
  width: number;
  height: number;
  meshWidth?: number;
  meshHeight?: number;
  preserveDrawingBuffer?: boolean;
  fixedFps?: number;
}

export interface BeatFxSettings {
  boost: number; // 0 = authentic Milkdrop, 1 = strong
}

const NEUTRAL: MusicFrame = {
  t: 0, bass: 1, mid: 1, treb: 1, bass_att: 1, mid_att: 1, treb_att: 1,
  bpm: 0, beatConf: 0, beatPhase: 0, beatIndex: 0, barBeat: 0, beatsPerBar: 4, beatPulse: 0, barPulse: 0,
  flash: 0, energy: 0, level: 0, brightness: 0.5, percussive: 0, silence: true, section: '', meter: '4/4',
};

export class Engine {
  readonly canvas: HTMLCanvasElement;
  readonly viz: any;
  readonly gl: WebGL2RenderingContext;
  frame: MusicFrame = NEUTRAL;
  fx: BeatFxSettings = { boost: 0.6 };
  /** pointer/touch state (see touch.ts); applied on top of every preset */
  touch: TouchState | null = null;
  width: number;
  height: number;
  meshW: number;
  meshH: number;
  private levels: any;
  private bytes = {
    timeByteArray: new Uint8Array(1024),
    timeByteArrayL: new Uint8Array(1024),
    timeByteArrayR: new Uint8Array(1024),
  };

  constructor(canvas: HTMLCanvasElement, o: EngineOptions) {
    this.canvas = canvas;
    this.width = o.width;
    this.height = o.height;
    this.meshW = o.meshWidth ?? 48;
    this.meshH = o.meshHeight ?? 36;
    this.viz = butterchurn.createVisualizer(null, canvas, {
      width: o.width,
      height: o.height,
      meshWidth: this.meshW,
      meshHeight: this.meshH,
      pixelRatio: 1,
      textureRatio: 1,
      directCanvas: true,
      preserveDrawingBuffer: !!o.preserveDrawingBuffer,
    });
    this.gl = this.viz.gl;
    if (o.fixedFps) this.viz.renderer.fixedFps = o.fixedFps;

    // Our analysis replaces butterchurn's AudioLevels (bass/mid/treb + _att)
    const self = this;
    this.levels = {
      updateAudioLevels() {},
      get bass() { return self.frame.bass; },
      get mid() { return self.frame.mid; },
      get treb() { return self.frame.treb; },
      get bass_att() { return self.frame.bass_att; },
      get mid_att() { return self.frame.mid_att; },
      get treb_att() { return self.frame.treb_att; },
    };
    this.viz.renderer.audioLevels = this.levels;
    this.viz.renderer.frameHook = (f: any) => this.beatFx(f);
  }

  get parallelCompile() {
    return !!this.viz.parallelCompile;
  }

  loadImages(images: Record<string, { data: string; width: number; height: number }>) {
    this.viz.loadExtraImages(images);
  }

  async prepare(idx: number, presetJson: any): Promise<Prepared> {
    const preset = await this.viz.preparePreset(presetJson);
    return { idx, preset };
  }

  isReady(p: Prepared) {
    return this.viz.isPresetReady(p.preset);
  }

  /** after isReady(): false if a warp/comp shader failed to compile (that preset would render black) */
  linkOk(p: Prepared) {
    const gl = this.gl;
    return [p.preset.__pendingWarp, p.preset.__pendingComp].every((x: any) => !x || gl.getProgramParameter(x.program, gl.LINK_STATUS));
  }

  /** what the GPU said about a preset whose shaders did not compile */
  shaderLog(p: Prepared) {
    const gl = this.gl;
    const out: string[] = [];
    for (const [k, x] of [['warp', p.preset.__pendingWarp], ['comp', p.preset.__pendingComp]] as const) {
      if (x && !gl.getProgramParameter(x.program, gl.LINK_STATUS)) {
        const shaders = gl.getAttachedShaders(x.program) ?? [];
        const log = shaders.map((sh) => gl.getShaderInfoLog(sh) || '').join('\n').trim() || gl.getProgramInfoLog(x.program) || '';
        out.push(`${k}: ${log.split('\n').slice(0, 4).join(' / ')}`);
      }
    }
    return out.join('\n');
  }

  /** returns false if the preset failed to initialise */
  commit(p: Prepared, blendSeconds: number) {
    try {
      this.viz.commitPreset(p.preset, Math.max(0, blendSeconds));
      return true;
    } catch (e) {
      console.warn('preset init failed', e);
      return false;
    }
  }

  discard(p: Prepared | null | undefined) {
    if (p) this.viz.discardPreset(p.preset);
  }

  resize(width: number, height: number) {
    width = Math.max(16, Math.round(width));
    height = Math.max(16, Math.round(height));
    if (width === this.width && height === this.height) return;
    this.width = width;
    this.height = height;
    this.viz.setRendererSize(width, height, { pixelRatio: 1, textureRatio: 1 });
  }

  setMesh(w: number, h: number) {
    if (w === this.meshW && h === this.meshH) return;
    this.meshW = w;
    this.meshH = h;
    this.viz.setInternalMeshSize(w, h);
  }

  songTitle(text: string) {
    this.viz.launchSongTitleAnim(text);
  }

  /** Copy the latest 1024 samples (L, R) into Milkdrop's byte waveform arrays, with gentle AGC. */
  setWaveform(left: Float32Array, right: Float32Array, gain = 1) {
    const { timeByteArray: m, timeByteArrayL: l, timeByteArrayR: r } = this.bytes;
    const n = 1024;
    const offL = left.length - n, offR = right.length - n;
    for (let i = 0; i < n; i++) {
      const a = left[offL + i] * gain;
      const b = right[offR + i] * gain;
      l[i] = clampByte(128 + a * 128);
      r[i] = clampByte(128 + b * 128);
      m[i] = clampByte(128 + (a + b) * 64);
    }
  }

  /** called when a preset throws while running (bad equations, WASM traps); the app swaps it out */
  onError?: (e: unknown) => void;

  render(frame: MusicFrame, elapsedTime?: number) {
    this.frame = frame;
    try {
      this.viz.render({ audioLevels: this.bytes, elapsedTime });
    } catch (e) {
      this.onError?.(e);
    }
  }

  get blending() {
    return this.viz.renderer.blending as boolean;
  }

  /** Touch: steer the preset's warp centre, drift, spin and zoom from the pointer. */
  private touchFx(f: any) {
    const t = this.touch;
    if (!t || (t.mix < 0.002 && t.burst < 0.002 && Math.abs(t.pinch) < 0.002 && Math.abs(t.twist) < 0.0005)) return;
    const m = t.mix;
    if (typeof f.cx === 'number') f.cx += (t.x - f.cx) * m;
    if (typeof f.cy === 'number') f.cy += (t.y - f.cy) * m;
    if (typeof f.dx === 'number') f.dx += clamp(t.vx * 0.006, 0.03) * m;
    if (typeof f.dy === 'number') f.dy += clamp(t.vy * 0.006, 0.03) * m;
    if (typeof f.rot === 'number') f.rot += clamp(t.vx * 0.03, 0.08) * m + t.twist;
    if (typeof f.zoom === 'number') f.zoom *= 1 + 0.09 * t.burst + 0.07 * t.pinch;
    if (typeof f.gammaadj === 'number') f.gammaadj *= 1 + 0.35 * t.burst;
    if (typeof f.wave_x === 'number') f.wave_x += (t.x - f.wave_x) * m;
    if (typeof f.wave_y === 'number') f.wave_y += (1 - t.y - f.wave_y) * m;
  }

  /** Beat modifiers on top of the preset's own per-frame equations. boost 0 = untouched Milkdrop. */
  private beatFx(f: any) {
    this.touchFx(f);
    const k = this.fx.boost;
    if (k <= 0) return;
    const m = this.frame;
    const p = m.beatPulse;
    const bar = m.barPulse;
    const fl = m.flash;
    const e = 0.4 + 0.6 * m.energy;
    const dir = Math.floor(m.beatIndex / 4) % 2 === 0 ? 1 : -1;
    if (typeof f.zoom === 'number') f.zoom *= 1 + k * (0.05 * p + 0.035 * bar) * e;
    if (typeof f.rot === 'number') f.rot += k * 0.014 * p * dir * e;
    if (typeof f.warp === 'number') f.warp = f.warp * (1 + k * 0.9 * p) + k * 0.04 * p;
    if (typeof f.wave_a === 'number') f.wave_a *= 1 + k * 0.8 * p;
    if (typeof f.gammaadj === 'number') f.gammaadj *= 1 + k * (0.45 * fl + 0.12 * bar * m.energy);
  }
}

const clamp = (v: number, a: number) => (v < -a ? -a : v > a ? a : v);

function clampByte(v: number) {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}
