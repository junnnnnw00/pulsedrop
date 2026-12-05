import libraryUrl from '../presets/library.json.gz?url';
import indexData from '../presets/index.json';
import imagesData from '../presets/images.json';
import profileData from '../presets/profile.json';

export interface PresetInfo {
  i: number;
  name: string;
  author: string;
  src: 'v2' | 'v3' | 'user'; // user: made in the preset editor
  packs: string[];
  shaders: boolean;
  // visual profile (0..1 ranks across the library); filled from profiling, else neutral
  motion: number;
  lum: number;
  sat: number;
  detail: number;
  react: number;
  hue: number; // 0..1 dominant hue
  broken: boolean; // black, frozen, or failed to compile in profiling
}

interface Prefs {
  fav: string[];
  ban: string[];
}

const PREFS_KEY = 'pulsedrop.prefs.v1';

export class Library {
  presets: any[] = [];
  info: PresetInfo[] = [];
  readonly images = imagesData as Record<string, { data: string; width: number; height: number }>;
  fav = new Set<string>();
  ban = new Set<string>();
  profiled = false;

  async load() {
    // the dev server sends the .gz with Content-Encoding: gzip, so it may arrive already inflated
    // (WebKit hangs instead of throwing when DecompressionStream gets plain data)
    const buf = new Uint8Array(await (await fetch(libraryUrl)).arrayBuffer());
    let text: string;
    if (buf[0] === 0x1f && buf[1] === 0x8b) {
      text = await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
    } else text = new TextDecoder().decode(buf);
    this.presets = JSON.parse(text);
    const prof = profileData as Record<string, number[]>;
    this.profiled = Object.keys(prof).length > 0;
    this.info = (indexData as any[]).map((x, i) => {
      const p = prof[x.n];
      return {
        i,
        name: x.n,
        author: x.a,
        src: x.s,
        packs: x.p,
        shaders: x.sh,
        motion: p ? p[0] : 0.5,
        lum: p ? p[1] : 0.5,
        sat: p ? p[2] : 0.5,
        detail: p ? p[3] : 0.5,
        react: p ? p[4] : 0.5,
        hue: p ? p[5] : 0.5,
        broken: p ? p[6] === 1 : false,
      };
    });
    this.loadPrefs();
  }

  get size() {
    return this.presets.length;
  }

  preset(i: number) {
    return this.presets[i];
  }

  isFav(i: number) {
    return this.fav.has(this.info[i].name);
  }
  isBanned(i: number) {
    return this.ban.has(this.info[i].name);
  }
  toggleFav(i: number) {
    const n = this.info[i].name;
    if (this.fav.has(n)) this.fav.delete(n);
    else {
      this.fav.add(n);
      this.ban.delete(n);
    }
    this.savePrefs();
    return this.fav.has(n);
  }
  toggleBan(i: number) {
    const n = this.info[i].name;
    if (this.ban.has(n)) this.ban.delete(n);
    else {
      this.ban.add(n);
      this.fav.delete(n);
    }
    this.savePrefs();
    return this.ban.has(n);
  }

  /** bundled preset by name (never one the user made) */
  bundled(name: string) {
    const inf = this.info.find((x) => x.name === name && x.src !== 'user');
    return inf ? this.presets[inf.i] : null;
  }

  /** add a preset made in the editor, or replace the one of that name; returns its index */
  putUser(name: string, preset: any) {
    const had = this.info.find((x) => x.name === name && x.src === 'user');
    if (had) {
      this.presets[had.i] = preset;
      had.broken = false;
      had.shaders = !!(preset.warp || preset.comp);
      return had.i;
    }
    const i = this.presets.length;
    this.presets.push(preset);
    this.info.push({
      i, name, author: '', src: 'user', packs: ['user'], shaders: !!(preset.warp || preset.comp),
      motion: 0.5, lum: 0.5, sat: 0.5, detail: 0.5, react: 0.5, hue: 0.5, broken: false,
    });
    return i;
  }

  /** take a user preset out of use (its place in the list stays until the app restarts) */
  dropUser(i: number) {
    const inf = this.info[i];
    if (!inf || inf.src !== 'user') return;
    inf.broken = true;
    this.fav.delete(inf.name);
    this.ban.delete(inf.name);
    inf.name = `\u0000${inf.name}`; // frees the name
  }

  /** mark a preset as unusable for this session (runtime error) */
  markBroken(i: number) {
    if (this.info[i]) this.info[i].broken = true;
  }

  /** usable for automatic selection */
  eligible(i: number, favoritesOnly = false) {
    const inf = this.info[i];
    if (inf.broken || this.ban.has(inf.name)) return false;
    if (favoritesOnly && !this.fav.has(inf.name)) return false;
    return true;
  }

  search(q: string, limit = 400) {
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    const out: PresetInfo[] = [];
    for (const inf of this.info) {
      const n = inf.name.toLowerCase();
      if (terms.every((t) => n.includes(t))) out.push(inf);
      if (out.length >= limit) break;
    }
    return out;
  }

  private loadPrefs() {
    try {
      const p = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') as Partial<Prefs>;
      this.fav = new Set(p.fav ?? []);
      this.ban = new Set(p.ban ?? []);
    } catch {
      /* storage unavailable */
    }
  }

  private savePrefs() {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify({ fav: [...this.fav], ban: [...this.ban] } satisfies Prefs));
    } catch {
      /* storage unavailable */
    }
  }
}
