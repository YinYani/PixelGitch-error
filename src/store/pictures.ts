import { create } from 'zustand';
import type { SourceImage } from './ui';

const DB_NAME = 'pixelgitch-error.pictures';
export const LIMIT = 60;
/** All kept files together; the oldest ones leave first. */
const LIMIT_BYTES = 300 * 1024 * 1024;
const THUMB_W = 96;
const THUMB_H = 54;

/** A picture of the set. The file itself is read from the browser's storage when it is needed. */
export interface PastPicture {
  /** Fingerprint of the file, so the same picture is never listed twice. */
  id: string;
  name: string;
  size: number;
  addedAt: number;
  /** Small WebP as a data URL. */
  thumb: string;
}

/** Files of this visit, also when the browser keeps nothing. */
const files = new Map<string, Blob>();

let opening: Promise<IDBDatabase> | null = null;
function database(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('list', { keyPath: 'id' });
      request.result.createObjectStore('files');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('storage'));
  });
  return opening;
}

/** Runs one transaction; storage may be blocked or full, then the history lasts for this visit. */
async function stored<T>(
  mode: IDBTransactionMode,
  work: (list: IDBObjectStore, files: IDBObjectStore) => IDBRequest<T> | void,
): Promise<T | undefined> {
  try {
    const db = await database();
    return await new Promise<T | undefined>((resolve, reject) => {
      const tx = db.transaction(['list', 'files'], mode);
      const request = work(tx.objectStore('list'), tx.objectStore('files'));
      tx.oncomplete = () => resolve(request ? request.result : undefined);
      tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('storage'));
    });
  } catch {
    return undefined;
  }
}

/** Saved settings lie next to the files under a name of their own. */
const workKey = (id: string) => `work:${id}`;

export async function fingerprint(file: Blob): Promise<string> {
  const bytes = await file.arrayBuffer();
  if (globalThis.crypto?.subtle) {
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    return Array.from(hash, (v) => v.toString(16).padStart(2, '0')).join('');
  }
  let h = 2166136261;
  for (const v of new Uint8Array(bytes)) h = Math.imul(h ^ v, 16777619);
  return `${bytes.byteLength}-${h >>> 0}`;
}

function thumbnail({ image, width, height }: SourceImage): string {
  const c = document.createElement('canvas');
  c.width = THUMB_W;
  c.height = THUMB_H;
  const x = c.getContext('2d')!;
  const k = Math.min(THUMB_W / width, THUMB_H / height);
  x.imageSmoothingQuality = 'high';
  x.drawImage(image, (THUMB_W - width * k) / 2, (THUMB_H - height * k) / 2, width * k, height * k);
  return c.toDataURL('image/webp', 0.8);
}

interface PicturesState {
  /** Newest first; opening a picture again does not move it. */
  list: PastPicture[];
  /** The open one; it may be missing in the list. */
  current: string | null;
  /** Adds a picture at the beginning, or right after the picture `after`. */
  remember: (source: SourceImage, after?: string) => Promise<string>;
  /** Settings saved for a picture. */
  work: (id: string) => Promise<Record<string, unknown> | undefined>;
  keepWork: (id: string, work: Record<string, unknown>) => void;
  file: (id: string) => Promise<File | null>;
  remove: (id: string) => void;
  clear: () => void;
}

/** Changes when the history is cleared: a picture still being added then does not come back. */
let era = 0;

export const usePictures = create<PicturesState>((set, get) => ({
  list: [],
  current: null,
  remember: async (source, after) => {
    const started = era;
    const { original, name } = source;
    const id = await fingerprint(original);
    if (started !== era || original.size > LIMIT_BYTES || get().list.some((p) => p.id === id)) return id;
    // The list is sorted by time when it is read again, so a picture put after another one gets a slightly older one.
    const before = get().list.find((p) => p.id === after);
    const addedAt = before ? before.addedAt - 0.001 : Date.now();
    const entry: PastPicture = { id, name, size: original.size, addedAt, thumb: thumbnail(source) };
    const all = [...get().list];
    all.splice(before ? all.indexOf(before) + 1 : 0, 0, entry);
    // The oldest ones make room, but never the open one.
    const gone: PastPicture[] = [];
    let bytes = all.reduce((n, p) => n + p.size, 0);
    for (const p of all.filter((q) => q.id !== id && q.id !== get().current).sort((a, b) => a.addedAt - b.addedAt)) {
      if (all.length - gone.length <= LIMIT && bytes <= LIMIT_BYTES) break;
      gone.push(p);
      bytes -= p.size;
    }
    const list = all.filter((p) => !gone.includes(p));
    files.set(id, original);
    for (const p of gone) files.delete(p.id);
    set({ list });
    await stored('readwrite', (metas, blobs) => {
      metas.put(entry);
      blobs.put(original, id);
      for (const p of gone) {
        metas.delete(p.id);
        blobs.delete(p.id);
        blobs.delete(workKey(p.id));
      }
    });
    return id;
  },
  work: (id) => stored<Record<string, unknown>>('readonly', (_, blobs) => blobs.get(workKey(id))),
  keepWork: (id, work) => {
    if (!get().list.some((p) => p.id === id)) return;
    void stored('readwrite', (_, blobs) => void blobs.put(work, workKey(id)));
  },
  file: async (id) => {
    const entry = get().list.find((p) => p.id === id);
    const blob = files.get(id) ?? (await stored<Blob>('readonly', (_, blobs) => blobs.get(id)));
    return entry && blob ? new File([blob], entry.name, { type: blob.type }) : null;
  },
  remove: (id) => {
    files.delete(id);
    set({ list: get().list.filter((p) => p.id !== id) });
    void stored('readwrite', (metas, blobs) => {
      metas.delete(id);
      blobs.delete(id);
      blobs.delete(workKey(id));
    });
  },
  clear: () => {
    era++;
    files.clear();
    set({ list: [] });
    void stored('readwrite', (metas, blobs) => {
      metas.clear();
      blobs.clear();
    });
  },
}));

const startEra = era;
void stored<PastPicture[]>('readonly', (metas) => metas.getAll()).then((old) => {
  if (!old || era !== startEra) return;
  // Something may have been added while the list was being read.
  const now = usePictures.getState().list;
  const rest = old.filter((p) => !now.some((n) => n.id === p.id)).sort((a, b) => b.addedAt - a.addedAt);
  usePictures.setState({ list: [...now, ...rest] });
});
