// Winamp-style playlist: local files (web: File objects, mac app: paths that persist).
import { native } from '../platform';
import { t as tr } from '../i18n';

export interface Track {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number; // s, 0 = unknown
  path?: string; // desktop app
  file?: File; // browser (or a cached read)
  tagged?: boolean;
}

export type Repeat = 'off' | 'all' | 'one';
export const AUDIO_EXT = /\.(mp3|m4a|aac|wav|aiff?|flac|ogg|oga|opus|webm|alac|caf)$/i;

let seq = 0;
const newId = () => `t${Date.now().toString(36)}${(seq++).toString(36)}`;

export function titleFromName(name: string) {
  const base = name.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '');
  const m = base.match(/^(?:\d+[\s.\-_]+)?(.+?)\s+-\s+(.+)$/); // "01 Artist - Title"
  return m ? { artist: m[1].trim(), title: m[2].trim() } : { artist: '', title: base.replace(/^\d+[\s.\-_]+/, '') };
}

export function fmtTime(s: number) {
  if (!isFinite(s) || s <= 0) return '';
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
}

export function displayName(t: Track) {
  return t.artist ? `${t.artist} - ${t.title}` : t.title;
}

const STORE = 'pulsedrop.playlist.v1';

const MIME: Record<string, string> = {
  mp3: 'audio/mpeg', m4a: 'audio/mp4', alac: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', aif: 'audio/aiff', aiff: 'audio/aiff',
  flac: 'audio/flac', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', webm: 'audio/webm', caf: 'audio/x-caf',
};
/** WebKit's <audio> is happier with a typed Blob */
export function mimeFor(path: string) {
  return MIME[path.replace(/^.*\./, '').toLowerCase()] ?? '';
}

export class Playlist {
  tracks: Track[] = [];
  current = -1; // index into tracks
  shuffle = false;
  repeat: Repeat = 'all';
  private order: number[] = []; // shuffle order (indices)
  onChange?: () => void;

  constructor() {
    if (native) this.restore();
  }

  get track(): Track | undefined {
    return this.tracks[this.current];
  }

  get totalTime() {
    return this.tracks.reduce((s, t) => s + (t.duration || 0), 0);
  }

  addFiles(files: File[]) {
    const added: Track[] = [];
    for (const f of files) {
      if (!AUDIO_EXT.test(f.name) && !f.type.startsWith('audio/')) continue;
      const { artist, title } = titleFromName(f.name);
      added.push({ id: newId(), title, artist, album: '', duration: 0, file: f });
    }
    return this.insert(added);
  }

  addPaths(paths: string[]) {
    const added = paths
      .filter((p) => AUDIO_EXT.test(p))
      .map((p) => {
        const { artist, title } = titleFromName(p);
        return { id: newId(), title, artist, album: '', duration: 0, path: p } as Track;
      });
    return this.insert(added);
  }

  private insert(added: Track[]) {
    if (!added.length) return [];
    this.tracks.push(...added);
    this.reshuffle();
    this.changed();
    return added;
  }

  remove(ids: Set<string>) {
    const cur = this.track;
    this.tracks = this.tracks.filter((t) => !ids.has(t.id));
    this.current = cur ? this.tracks.indexOf(cur) : -1;
    this.reshuffle();
    this.changed();
  }

  clear() {
    this.tracks = [];
    this.current = -1;
    this.order = [];
    this.changed();
  }

  /** move the tracks with these ids so they start at position `to` */
  move(ids: string[], to: number) {
    const cur = this.track;
    const moving = this.tracks.filter((t) => ids.includes(t.id));
    const before = this.tracks.slice(0, to).filter((t) => !ids.includes(t.id)).length;
    const rest = this.tracks.filter((t) => !ids.includes(t.id));
    rest.splice(before, 0, ...moving);
    this.tracks = rest;
    this.current = cur ? this.tracks.indexOf(cur) : -1;
    this.reshuffle();
    this.changed();
  }

  sortBy(key: 'title' | 'artist' | 'path') {
    const cur = this.track;
    const k = (t: Track) => (key === 'path' ? t.path ?? t.title : key === 'artist' ? `${t.artist} ${t.album} ${t.title}` : t.title).toLowerCase();
    this.tracks.sort((a, b) => k(a).localeCompare(k(b)));
    this.current = cur ? this.tracks.indexOf(cur) : -1;
    this.changed();
  }

  setShuffle(on: boolean) {
    this.shuffle = on;
    this.reshuffle();
    this.changed();
  }

  private reshuffle() {
    const n = this.tracks.length;
    this.order = Array.from({ length: n }, (_, i) => i);
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [this.order[i], this.order[j]] = [this.order[j], this.order[i]];
    }
    // keep the current track first so "next" walks through everything else
    const c = this.order.indexOf(this.current);
    if (c > 0) [this.order[0], this.order[c]] = [this.order[c], this.order[0]];
  }

  /** index to play after the current one; -1 = stop. `auto` = the track ended by itself */
  nextIndex(auto: boolean) {
    const n = this.tracks.length;
    if (!n) return -1;
    if (auto && this.repeat === 'one' && this.current >= 0) return this.current;
    if (this.current < 0) return this.shuffle ? this.order[0] : 0;
    if (this.shuffle) {
      const p = this.order.indexOf(this.current);
      if (p + 1 < n) return this.order[p + 1];
      if (this.repeat === 'off' && auto) return -1;
      this.reshuffle();
      return this.order[0] === this.current && n > 1 ? this.order[1] : this.order[0];
    }
    if (this.current + 1 < n) return this.current + 1;
    return this.repeat === 'off' && auto ? -1 : 0;
  }

  prevIndex() {
    const n = this.tracks.length;
    if (!n) return -1;
    if (this.shuffle) {
      const p = this.order.indexOf(this.current);
      return this.order[(p - 1 + n) % n];
    }
    return (this.current - 1 + n) % n;
  }

  /** the next few tracks in play order (for the "up next" hint) */
  upcoming(count: number) {
    const out: number[] = [];
    let saveCur = this.current;
    for (let k = 0; k < count; k++) {
      const save = this.current;
      this.current = saveCur;
      const nx = this.nextIndex(false);
      this.current = save;
      if (nx < 0 || out.includes(nx)) break;
      out.push(nx);
      saveCur = nx;
    }
    return out;
  }

  async load(t: Track): Promise<File> {
    if (t.file) return t.file;
    if (t.path && native) {
      const bytes = await native.readFile(t.path);
      return new File([bytes as BlobPart], t.path.replace(/^.*[\\/]/, ''), { type: mimeFor(t.path) });
    }
    throw new Error(tr('파일을 다시 불러와야 해요 (브라우저는 새로고침하면 목록의 파일에 접근할 수 없습니다).'));
  }

  /** read tags (title/artist/album/duration) in the background */
  async tagAll(onEach?: () => void) {
    const { parseBlob } = await import('music-metadata');
    for (const t of this.tracks) {
      if (t.tagged) continue;
      t.tagged = true;
      try {
        const f = t.file ?? (t.path && native ? await this.load(t) : null);
        if (!f) continue;
        const md = await parseBlob(f, { duration: false, skipCovers: true });
        if (md.common.title) t.title = md.common.title;
        if (md.common.artist) t.artist = md.common.artist;
        if (md.common.album) t.album = md.common.album;
        if (md.format.duration) t.duration = md.format.duration;
        onEach?.();
      } catch {
        /* untaggable: keep the file name */
      }
    }
    this.persist();
  }

  toM3U() {
    const lines = ['#EXTM3U'];
    for (const t of this.tracks) {
      lines.push(`#EXTINF:${Math.round(t.duration || -1)},${displayName(t)}`);
      lines.push(t.path ?? t.file?.name ?? t.title);
    }
    return lines.join('\n') + '\n';
  }

  /** M3U → paths (mac app). Relative entries resolve against the playlist's folder. */
  static parseM3U(text: string, base: string) {
    const dir = base.replace(/[^/\\]*$/, '');
    return text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'))
      .map((l) => (l.startsWith('/') || /^[A-Za-z]:[\\/]/.test(l) ? l : dir + l))
      .map((l) => (l.startsWith('file://') ? decodeURIComponent(l.slice(7)) : l));
  }

  private changed() {
    this.persist();
    this.onChange?.();
  }

  private persist() {
    if (!native) return; // browser File objects can't be stored
    try {
      const data = {
        tracks: this.tracks.filter((t) => t.path).map(({ id, title, artist, album, duration, path, tagged }) => ({ id, title, artist, album, duration, path, tagged })),
        current: this.current,
        shuffle: this.shuffle,
        repeat: this.repeat,
      };
      localStorage.setItem(STORE, JSON.stringify(data));
    } catch {
      /* ignore */
    }
  }

  private restore() {
    try {
      const d = JSON.parse(localStorage.getItem(STORE) || 'null');
      if (!d) return;
      this.tracks = (d.tracks || []).filter((t: Track) => t.path);
      this.current = Math.min(d.current ?? -1, this.tracks.length - 1);
      this.shuffle = !!d.shuffle;
      this.repeat = d.repeat || 'all';
      this.reshuffle();
    } catch {
      /* ignore */
    }
  }

  setCurrent(i: number) {
    this.current = i;
    this.persist();
    this.onChange?.();
  }

  setRepeat(r: Repeat) {
    this.repeat = r;
    this.changed();
  }
}
