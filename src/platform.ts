// Bridge to the desktop app (Tauri, src-tauri/src/lib.rs; macOS and Windows). In the browser `native` is undefined.
import { invoke, Channel } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { getCurrentWindow, LogicalSize } from '@tauri-apps/api/window';

export interface NowPlaying {
  app: 'Music' | 'Spotify';
  state: 'playing' | 'paused' | 'stopped';
  title: string;
  artist: string;
  album: string;
  duration: number; // s
  position: number; // s
  queue?: { i: number; title: string; artist: string; duration: number }[]; // Apple Music: rest of the current playlist
  volume?: number; // 0..100
  shuffle?: boolean;
  repeat?: 'off' | 'one' | 'all'; // Spotify has no 'one'
  loved?: boolean; // Apple Music
  playlist?: string; // Apple Music: name of the playlist that is playing
}

export interface AppPlaylist {
  id: string;
  name: string;
  smart: boolean;
}

export type DragDrop =
  | { type: 'enter' | 'over'; x: number; y: number }
  | { type: 'drop'; x: number; y: number; paths: string[] }
  | { type: 'leave' };

export interface NativeBridge {
  platform: 'tauri';
  /** native open dialog → absolute audio paths (a folder is scanned recursively) */
  pickAudio(kind: 'files' | 'folder'): Promise<string[]>;
  /** expand dropped paths (folders → audio files inside) */
  expandPaths(paths: string[]): Promise<string[]>;
  readFile(path: string): Promise<Uint8Array>;
  saveText(defaultName: string, text: string): Promise<string | null>;
  openText(): Promise<{ path: string; text: string } | null>;
  /** save dialog + write; returns the path or null when cancelled */
  saveBytes(defaultName: string, bytes: Uint8Array): Promise<string | null>;
  /** video export straight to disk: save dialog, then the file is written piece by piece. null when cancelled */
  exportOpen(defaultName: string): Promise<string | null>;
  exportWrite(position: number, bytes: Uint8Array): Promise<void>;
  /** keep = false deletes what was written */
  exportClose(keep: boolean): Promise<void>;
  /** system audio (Core Audio tap). Chunks are de-interleaved stereo. Rejects with PERMISSION / OS_TOO_OLD / CAPTURE_FAILED… */
  startSystemAudio(onChunk: (l: Float32Array, r: Float32Array) => void, onEnd: (reason: string) => void): Promise<{ sampleRate: number }>;
  stopSystemAudio(): Promise<void>;
  openPrivacySettings(pane: 'audio' | 'screen' | 'microphone' | 'automation'): Promise<void>;
  nowPlaying(withQueue: boolean): Promise<NowPlaying[]>;
  control(app: string, cmd: 'playpause' | 'next' | 'previous' | 'stop' | 'play'): Promise<void>;
  playQueueItem(app: string, index: number): Promise<void>;
  /** seek (s), volume (0..100), shuffle / love ('0' | '1'), repeat, playPlaylist / addTo (Apple Music playlist id), playUri (Spotify URI) */
  controlValue(app: string, cmd: 'seek' | 'volume' | 'shuffle' | 'repeat' | 'love' | 'playPlaylist' | 'addTo' | 'playUri', value: string): Promise<void>;
  /** playlists made by the user in Apple Music; empty when it is not running */
  musicPlaylists(): Promise<AppPlaylist[]>;
  /** OS file drags onto the window (the webview gets no HTML5 drop events for them) */
  onDragDrop(cb: (e: DragDrop) => void): void;
  toggleFullscreen(): Promise<void>;
  /** start moving the window with the mouse button that is down */
  startDrag(): void;
  /** always on top, on every Space */
  setPinned(on: boolean): Promise<void>;
  setWindowSize(width: number, height: number): Promise<void>;
  windowSize(): Promise<{ width: number; height: number }>;
}

function tauriBridge(): NativeBridge {
  const win = getCurrentWindow();
  let endUnlisten: (() => void) | null = null;
  return {
    platform: 'tauri',
    pickAudio: (kind) => invoke('pick_audio', { kind }),
    expandPaths: (paths) => invoke('expand_paths', { paths }),
    readFile: async (path) => new Uint8Array(await invoke<ArrayBuffer>('read_file', { path })),
    saveText: (name, text) => invoke('save_text', { name, text }),
    openText: () => invoke('open_text'),
    saveBytes: (name, bytes) => invoke('save_bytes', bytes, { headers: { 'x-name': encodeURIComponent(name) } }),
    exportOpen: (name) => invoke('export_open', { name }),
    exportWrite: (position, bytes) => invoke('export_write', bytes, { headers: { 'x-pos': String(position) } }),
    exportClose: (keep) => invoke('export_close', { keep }),
    async startSystemAudio(onChunk, onEnd) {
      const ch = new Channel<ArrayBuffer>();
      ch.onmessage = (buf) => {
        const f = new Float32Array(buf instanceof ArrayBuffer ? buf : new Uint8Array(buf as any).buffer);
        const n = f.length >> 1;
        const l = new Float32Array(n);
        const r = new Float32Array(n);
        for (let i = 0, j = 0; i < n; i++, j += 2) {
          l[i] = f[j];
          r[i] = f[j + 1];
        }
        onChunk(l, r);
      };
      endUnlisten?.();
      endUnlisten = await listen<string>('system-audio-ended', (e) => onEnd(e.payload));
      const sampleRate = await invoke<number>('start_system_audio', { onChunk: ch });
      return { sampleRate };
    },
    async stopSystemAudio() {
      endUnlisten?.();
      endUnlisten = null;
      await invoke('stop_system_audio');
    },
    openPrivacySettings: (pane) => invoke('open_privacy', { pane }),
    nowPlaying: (withQueue) => invoke('now_playing', { withQueue }),
    control: (app, cmd) => invoke('control', { app, cmd }),
    playQueueItem: (app, index) => invoke('play_queue_item', { app, index }),
    controlValue: (app, cmd, value) => invoke('control_value', { app, cmd, value }),
    musicPlaylists: () => invoke('music_playlists'),
    onDragDrop(cb) {
      getCurrentWebview().onDragDropEvent((e) => {
        const p = e.payload as any;
        const pos = p.position ? { x: p.position.x / devicePixelRatio, y: p.position.y / devicePixelRatio } : { x: 0, y: 0 };
        if (p.type === 'leave') cb({ type: 'leave' });
        else if (p.type === 'drop') cb({ type: 'drop', ...pos, paths: p.paths ?? [] });
        else cb({ type: p.type, ...pos });
      });
    },
    startDrag() {
      win.startDragging().catch(() => {});
    },
    async toggleFullscreen() {
      await win.setFullscreen(!(await win.isFullscreen()));
    },
    setPinned: (on) => invoke('set_pinned', { on }),
    setWindowSize: (width, height) => win.setSize(new LogicalSize(width, height)),
    async windowSize() {
      const s = (await win.innerSize()).toLogical(await win.scaleFactor());
      return { width: Math.round(s.width), height: Math.round(s.height) };
    },
  };
}

export const native: NativeBridge | undefined = '__TAURI_INTERNALS__' in window ? tauriBridge() : undefined;
export const isApp = !!native;
export const isMacApp = isApp && /Mac/i.test(navigator.userAgent);
export const isWinApp = isApp && /Windows/i.test(navigator.userAgent);
