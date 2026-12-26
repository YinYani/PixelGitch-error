import type { Piece, Record } from './bundle';

/**
 * Projects in the storage of the browser. `projects` = saved by the user, `drafts` = what
 * every open tab writes down by itself. The files are kept once for all of them.
 */

export interface Saved extends Record {
  /** Bytes of its files. */
  bytes: number;
  thumb?: Blob;
}
export interface Draft extends Record {
  /** The saved project it belongs to. */
  projectId: string | null;
  /** It holds changes that were not saved. */
  dirty: boolean;
  /** How often it was opened by itself without staying open. */
  tries: number;
}
type Shelf = 'projects' | 'drafts';

const DB_NAME = 'pixelgitch-error.video';
/** Copies of tabs that were closed long ago. */
const MOST_DRAFTS = 5;

let opening: Promise<IDBDatabase> | null = null;
function database(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('projects', { keyPath: 'id' });
      request.result.createObjectStore('drafts', { keyPath: 'id' });
      request.result.createObjectStore('files');
    };
    request.onsuccess = () => {
      const db = request.result;
      // The browser may close it, when the disk is full for example.
      db.onclose = () => (opening = null);
      db.onversionchange = () => {
        db.close();
        opening = null;
      };
      resolve(db);
    };
    request.onerror = () => reject(request.error ?? new Error('storage'));
  }).catch((err) => {
    opening = null;
    throw err;
  });
  return opening;
}

async function run<T>(stores: string[], mode: IDBTransactionMode, work: (tx: IDBTransaction, give: (value: T) => void) => void): Promise<T | undefined> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    let value: T | undefined;
    tx.oncomplete = () => resolve(value);
    tx.onabort = () => reject(tx.error ?? new Error('storage'));
    try {
      work(tx, (v) => (value = v));
    } catch (err) {
      // What cannot be stored at all is told at once.
      reject(err);
      tx.abort();
    }
  });
}

/** Writes a project and those of its files that are not there yet: all of it or nothing. */
export const keep = (shelf: Shelf, rec: Saved | Draft, pieces: ReadonlyMap<string, Piece>): Promise<void> =>
  run<void>([shelf, 'files'], 'readwrite', (tx) => {
    const files = tx.objectStore('files');
    const there = files.getAllKeys();
    there.onsuccess = () => {
      const known = new Set(there.result);
      for (const [id, piece] of pieces) if (!known.has(id)) files.put(piece, id);
      tx.objectStore(shelf).put(rec);
    };
  });

export const all = async <S extends Shelf>(shelf: S): Promise<(S extends 'drafts' ? Draft : Saved)[]> =>
  (await run<(S extends 'drafts' ? Draft : Saved)[]>([shelf], 'readonly', (tx, give) => {
    const got = tx.objectStore(shelf).getAll();
    got.onsuccess = () => give(got.result);
  })) ?? [];

export const readFile = (id: string): Promise<Piece | undefined> =>
  run<Piece>(['files'], 'readonly', (tx, give) => {
    const got = tx.objectStore('files').get(id);
    got.onsuccess = () => give(got.result);
  });

/** The light copy of a video lies next to it under a name of its own; it never goes into project files. */
const lightName = (assetId: string) => `light:${assetId}`;
export const keepLight = (assetId: string, blob: Blob | null): Promise<void> =>
  run<void>(['files'], 'readwrite', (tx) => {
    const files = tx.objectStore('files');
    if (blob) files.put({ blob } satisfies Piece, lightName(assetId));
    else files.delete(lightName(assetId));
  });
export const readLight = async (assetId: string): Promise<Blob | undefined> => (await readFile(lightName(assetId)))?.blob;

export const patch = (shelf: Shelf, id: string, change: Partial<Saved & Draft>): Promise<void> =>
  run<void>([shelf], 'readwrite', (tx) => {
    const store = tx.objectStore(shelf);
    const got = store.get(id);
    got.onsuccess = () => got.result && store.put({ ...got.result, ...change });
  });

export const drop = (shelf: Shelf, id: string): Promise<void> => run<void>([shelf], 'readwrite', (tx) => void tx.objectStore(shelf).delete(id));

/** Takes away old copies of closed tabs and files that no project needs. `open` = drafts of other tabs. */
export const tidy = (open: ReadonlySet<string>): Promise<void> =>
  run<void>(['projects', 'drafts', 'files'], 'readwrite', (tx) => {
    const [projects, drafts, files] = ['projects', 'drafts', 'files'].map((name) => tx.objectStore(name));
    const [saved, copies, keys] = [projects.getAll(), drafts.getAll(), files.getAllKeys()];
    keys.onsuccess = () => {
      const closed = (copies.result as Draft[]).filter((d) => !open.has(d.id)).sort((a, b) => b.at - a.at);
      const old = new Set(closed.slice(MOST_DRAFTS));
      for (const d of old) drafts.delete(d.id);
      const kept = [...(saved.result as Saved[]), ...(copies.result as Draft[]).filter((d) => !old.has(d))];
      const used = new Set(kept.flatMap((r) => [...r.project.assets.flatMap((a) => [a.id, lightName(a.id)]), ...r.fonts.map((f) => f.id)]));
      for (const key of keys.result) if (!used.has(String(key))) files.delete(key);
    };
  });
