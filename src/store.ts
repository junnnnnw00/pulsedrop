// Analyses of songs that were heard, kept between sessions (IndexedDB). Measurements only, no audio.
import type { HeardRecord } from './audio/heard';

const DB = 'pulsedrop', STORE = 'heard', KEEP = 400;
let db: Promise<IDBDatabase> | null = null;

function open() {
  db ??= new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'key' }).createIndex('saved', 'saved');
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
