// Kept between sessions (IndexedDB): analyses of songs that were heard (measurements only, no audio) and the
// presets the user made in the editor.
import type { HeardRecord } from './audio/heard';

const DB = 'pulsedrop', STORE = 'heard', PRESETS = 'presets', KEEP = 400;
let db: Promise<IDBDatabase> | null = null;

function open() {
  db ??= new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open(DB, 2);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE, { keyPath: 'key' }).createIndex('saved', 'saved');
      if (!d.objectStoreNames.contains(PRESETS)) d.createObjectStore(PRESETS, { keyPath: 'name' });
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  return db;
}
const done = <T>(r: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});

export async function loadHeard(key: string): Promise<HeardRecord | undefined> {
  return done((await open()).transaction(STORE).objectStore(STORE).get(key));
}

export async function saveHeard(rec: HeardRecord) {
  const s = (await open()).transaction(STORE, 'readwrite').objectStore(STORE);
  await done(s.put(rec));
  // the oldest go when there are too many
  let extra = (await done(s.count())) - KEEP;
  if (extra > 0) {
    await new Promise<void>((resolve) => {
      const c = s.index('saved').openCursor();
      c.onsuccess = () => {
        const cur = c.result;
        if (!cur || extra-- <= 0) return resolve();
        cur.delete();
        cur.continue();
      };
      c.onerror = () => resolve();
    });
  }
}

export async function countHeard() {
  return done((await open()).transaction(STORE).objectStore(STORE).count());
}

/** a preset made in the editor. base: the bundled preset its equations come from, '' when it has its own */
export interface UserPreset {
  name: string;
  base: string;
  preset: any;
  saved: number;
}

export async function loadUserPresets(): Promise<UserPreset[]> {
  return done((await open()).transaction(PRESETS).objectStore(PRESETS).getAll());
}
export async function saveUserPreset(rec: UserPreset) {
  await done((await open()).transaction(PRESETS, 'readwrite').objectStore(PRESETS).put(rec));
}
export async function deleteUserPreset(name: string) {
  await done((await open()).transaction(PRESETS, 'readwrite').objectStore(PRESETS).delete(name));
}
