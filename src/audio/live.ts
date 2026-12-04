import { MusicAnalyzer } from './music';
import { native } from '../platform';

export type SourceKind = 'display' | 'device' | 'file' | 'none';

const WORKLET = `
class PcmTap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.size = 512;
    this.l = new Float32Array(this.size);
    this.r = new Float32Array(this.size);
    this.n = 0;
  }
  process(inputs) {
    const inp = inputs[0];
    if (!inp || inp.length === 0) return true;
    const a = inp[0];
    const b = inp[1] || inp[0];
    for (let i = 0; i < a.length; i++) {
      this.l[this.n] = a[i];
      this.r[this.n] = b[i];
      if (++this.n === this.size) {
        this.port.postMessage({ l: this.l, r: this.r }, [this.l.buffer, this.r.buffer]);
        this.l = new Float32Array(this.size);
        this.r = new Float32Array(this.size);
        this.n = 0;
      }
    }
    return true;
  }
}
registerProcessor('pcm-tap', PcmTap);
`;

const RING = 4096;

/**
 * Live audio input: system / tab audio (screen-share picker), any input device
 * (mic, BlackHole/Loopback, audio interface), or a local file played through the page.
 * PCM is tapped by an AudioWorklet and analysed on the main thread at a fixed hop,
 * independent of the render frame rate.
 */
export class LiveAudio {
  ctx: AudioContext | null = null;
  analyzer: MusicAnalyzer | null = null;
  kind: SourceKind = 'none';
  label = '';
  private tap: AudioWorkletNode | null = null;
  private sink: GainNode | null = null;
  private src: AudioNode | null = null;
  private stream: MediaStream | null = null;
  media: HTMLAudioElement | null = null;
  private ringL = new Float32Array(RING);
  private ringR = new Float32Array(RING);
  private w = 0;
  private lastChunkPerf = 0;
  private peak = 0.1;
  readonly waveL = new Float32Array(1024);
  readonly waveR = new Float32Array(1024);
  /** seconds to shift visuals relative to the analysed audio (+ = earlier) */
  autoOffset = 0;
  onEnded?: () => void;
  onTrack?: (title: string) => void;

  private async ensureContext() {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      // data: URL works even when the page is opened from a file (blob: URLs get an opaque origin there)
      try {
        await this.ctx.audioWorklet.addModule('data:text/javascript;base64,' + btoa(WORKLET));
      } catch {
        const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
        await this.ctx.audioWorklet.addModule(url);
        URL.revokeObjectURL(url);
      }
    }
    if (this.ctx.state !== 'running') await this.ctx.resume();
    return this.ctx;
  }

  private async attach(node: AudioNode, kind: SourceKind, label: string) {
    const ctx = await this.ensureContext();
    this.detach();
    this.kind = kind;
    this.label = label;
    this.src = node;
    this.analyzer = new MusicAnalyzer(ctx.sampleRate);
    this.tap = new AudioWorkletNode(ctx, 'pcm-tap', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
    this.tap.port.onmessage = (e) => this.onChunk(e.data.l, e.data.r);
    this.sink = ctx.createGain();
    this.sink.gain.value = 0; // keeps the worklet pulled without making sound
    node.connect(this.tap);
    this.tap.connect(this.sink).connect(ctx.destination);
    const outLat = (ctx.outputLatency || 0) + (ctx.baseLatency || 0);
    // file: analysis runs ahead of the speakers → delay visuals by output latency
    // capture: audio was already played before we got it → predict slightly ahead
    this.autoOffset = kind === 'file' ? -Math.min(0.12, outLat || 0.025) : 0.035;
  }

  detach() {
    try {
      this.src?.disconnect();
      this.tap?.disconnect();
      this.sink?.disconnect();
    } catch {
      /* already disconnected */
    }
    if (this.tap) this.tap.port.onmessage = null;
    this.tap = null;
    this.src = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    if (this.media) {
      this.media.pause();
      URL.revokeObjectURL(this.media.src);
      this.media = null;
    }
    this.kind = 'none';
  }

  /** System audio (whole screen + "Share system audio") or a tab/window with its audio.
   *  In the macOS app there is no picker: the main process hands back system audio directly. */
  async startDisplay() {
    const md = navigator.mediaDevices as any;
    if (!md?.getDisplayMedia) throw new Error('이 브라우저는 화면 공유 오디오 캡처를 지원하지 않아요 (Chrome/Edge 권장).');
    if (native) return this.startNativeSystemAudio();
    const stream: MediaStream = await md.getDisplayMedia({
      video: { frameRate: { ideal: 1, max: 5 }, width: { max: 640 }, height: { max: 360 } },
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, suppressLocalAudioPlayback: false },
      systemAudio: 'include',
      windowAudio: 'system',
      selfBrowserSurface: 'exclude',
      surfaceSwitching: 'include',
      monitorTypeSurfaces: 'include',
    });
    const audio = stream.getAudioTracks();
    if (!audio.length) {
      stream.getTracks().forEach((t) => t.stop());
      throw new Error('공유 창에서 "오디오 공유"(시스템 오디오/탭 오디오)를 켜야 소리를 받을 수 있어요.');
    }
    stream.getVideoTracks().forEach((t) => (t.enabled = false));
    const ctx = await this.ensureContext();
    const node = ctx.createMediaStreamSource(new MediaStream(audio));
    await this.attach(node, 'display', audio[0].label || '시스템 오디오');
    this.stream = stream;
    audio[0].addEventListener('ended', () => this.onEnded?.());
  }

  private async startNativeSystemAudio() {
    let stream: MediaStream | null = null;
    for (const mode of ['audio-only', 'with-video'] as const) {
      try {
        await native!.setCaptureMode(mode);
        stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
        const a = stream.getAudioTracks();
        if (a.length) break;
        stream.getTracks().forEach((t) => t.stop());
        stream = null;
      } catch (e) {
        stream = null;
        if (mode === 'with-video') throw e;
      }
    }
    if (!stream) throw new Error('시스템 오디오를 받지 못했어요.');
    const audio = stream.getAudioTracks();
    stream.getVideoTracks().forEach((t) => t.stop());
    if (audio[0].readyState === 'ended') {
      // macOS hands out an already-ended track when the permission is missing
      stream.getTracks().forEach((t) => t.stop());
      const err = new Error('NO_SYSTEM_AUDIO_PERMISSION');
      err.name = 'NoSystemAudioPermission';
      throw err;
    }
    const ctx = await this.ensureContext();
    const node = ctx.createMediaStreamSource(new MediaStream(audio));
    await this.attach(node, 'display', '시스템 오디오');
    this.autoOffset = 0.02; // CoreAudio tap: very little capture latency
    this.stream = stream;
    audio[0].addEventListener('ended', () => this.onEnded?.());
  }

  static async listInputs() {
    const devs = await navigator.mediaDevices.enumerateDevices();
    return devs.filter((d) => d.kind === 'audioinput');
  }

  /** Microphone / line-in / virtual loopback device (BlackHole, Loopback, VB-Cable…) */
  async startDevice(deviceId?: string) {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: deviceId ? { exact: deviceId } : undefined,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: { ideal: 2 },
      },
    });
    const ctx = await this.ensureContext();
    const node = ctx.createMediaStreamSource(stream);
    const tr = stream.getAudioTracks()[0];
    await this.attach(node, 'device', tr?.label || '입력 장치');
    this.stream = stream;
    tr?.addEventListener('ended', () => this.onEnded?.());
  }

  /** Play a file through the page. Consecutive files reuse the same element and analyser (beat lock carries over). */
  async startFile(file: File, title?: string) {
    if (this.kind === 'file' && this.media) {
      const el = this.media;
      URL.revokeObjectURL(el.src);
      el.src = URL.createObjectURL(file);
      this.label = file.name;
      await el.play();
      this.onTrack?.(title ?? file.name.replace(/\.[^.]+$/, ''));
      return;
    }
    const ctx = await this.ensureContext();
    const el = new Audio();
    el.src = URL.createObjectURL(file);
    el.crossOrigin = 'anonymous';
    const node = ctx.createMediaElementSource(el);
    await this.attach(node, 'file', file.name);
    node.connect(ctx.destination); // audible
    this.media = el;
    el.addEventListener('ended', () => this.onEnded?.());
    await el.play();
    this.onTrack?.(title ?? file.name.replace(/\.[^.]+$/, ''));
  }

  private onChunk(l: Float32Array, r: Float32Array) {
    const n = l.length;
    const mono = new Float32Array(n);
    let pk = 0;
    for (let i = 0; i < n; i++) {
      this.ringL[this.w] = l[i];
      this.ringR[this.w] = r[i];
      this.w = (this.w + 1) & (RING - 1);
      mono[i] = 0.5 * (l[i] + r[i]);
      const a = Math.abs(mono[i]);
      if (a > pk) pk = a;
    }
    // waveform AGC peak follower (fast attack, ~3 s release)
    this.peak = pk > this.peak ? pk : this.peak * Math.pow(0.5, n / ((this.ctx?.sampleRate ?? 48000) * 1.5));
    this.analyzer?.push(mono);
    this.lastChunkPerf = performance.now();
  }

  /** Analysis-clock time of "now", plus offset. */
  visualTime(userOffsetSec: number) {
    if (!this.analyzer) return 0;
    const since = Math.min(0.08, (performance.now() - this.lastChunkPerf) / 1000);
    return this.analyzer.time + since + this.autoOffset + userOffsetSec;
  }

  /** latest 1024 samples into waveL/waveR; returns suggested waveform gain */
  waveform() {
    let p = (this.w - 1024 + RING) & (RING - 1);
    for (let i = 0; i < 1024; i++) {
      this.waveL[i] = this.ringL[p];
      this.waveR[i] = this.ringR[p];
      p = (p + 1) & (RING - 1);
    }
    return Math.max(1, Math.min(6, 0.55 / Math.max(this.peak, 0.01)));
  }

  set volume(v: number) {
    if (this.media) this.media.volume = Math.max(0, Math.min(1, v));
  }

  get active() {
    return this.kind !== 'none';
  }
}
