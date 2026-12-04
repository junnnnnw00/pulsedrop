// Bridge to the macOS app (desktop/preload.cjs). In the browser `native` is undefined.

export interface NowPlaying {
  app: 'Music' | 'Spotify';
  state: 'playing' | 'paused' | 'stopped';
  title: string;
  artist: string;
  album: string;
  duration: number; // s
  position: number; // s
  queue?: { i: number; title: string; artist: string; duration: number }[]; // Apple Music: rest of the current playlist
}

export interface NativeBridge {
  platform: string;
  /** native open dialog (files and folders, folders are scanned recursively) → absolute paths */
  pickAudio(): Promise<string[]>;
  /** expand dropped paths (folders → audio files inside) */
  expandPaths(paths: string[]): Promise<string[]>;
  readFile(path: string): Promise<Uint8Array>;
  saveText(defaultName: string, text: string): Promise<string | null>;
  openText(): Promise<{ path: string; text: string } | null>;
  /** next getDisplayMedia() call: system audio only, or with a screen video track (fallback) */
  setCaptureMode(mode: 'audio-only' | 'with-video'): Promise<void>;
  captureStatus(): Promise<{ screen: string; mic: string }>;
  openPrivacySettings(pane: 'screen' | 'microphone' | 'automation'): Promise<void>;
  nowPlaying(withQueue: boolean): Promise<NowPlaying[]>;
  control(app: string, cmd: 'playpause' | 'next' | 'previous' | 'stop' | 'play'): Promise<void>;
  playQueueItem(app: string, index: number): Promise<void>;
  pathForFile(file: File): string;
}

export const native: NativeBridge | undefined = (window as any).pulsedropNative;
export const isMacApp = !!native;
