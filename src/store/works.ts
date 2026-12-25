import type { SourceImage } from './ui';
import { usePictures } from './pictures';

/**
 * Every picture of the set has settings of its own. Each store that holds such
 * settings registers a part here; when another picture is opened, all parts are
 * put away for the old picture and brought back for the new one.
 */
export interface Part<T> {
  read: () => T;
  /** undefined = this picture has nothing of its own yet. */
  write: (saved: T | undefined) => void;
  /** Settings handed over to another picture; `to` is known when it is being opened. */
  pass?: (value: T, to?: SourceImage) => T;
  /** What is kept after the page is closed. */
  slim?: (value: T) => unknown;
  /** Calls back after every change. */
  watch: (changed: () => void) => void;
}
export type Work = Record<string, unknown>;

const SAVE_DELAY_MS = 500;
const parts = new Map<string, Part<unknown>>();
/** Settings of this visit, by the id of the picture. */
const works = new Map<string, Work>();
/** While settings are being swapped, changes are not the user's. */
let swapping = false;
let timer: ReturnType<typeof setTimeout> | undefined;

const current = () => usePictures.getState().current;

export function registerPart<T>(name: string, part: Part<T>): void {
  parts.set(name, part as Part<unknown>);
  part.watch(() => {
    if (swapping || !current()) return;
    clearTimeout(timer);
    timer = setTimeout(putAway, SAVE_DELAY_MS);
  });
  // A tab opened later still gets what belongs to the picture that is open.
  const saved = works.get(current() ?? '')?.[name];
  if (saved !== undefined) swap(() => part.write(saved as T));
}

function swap(work: () => void): void {
  swapping = true;
  try {
    work();
  } finally {
    swapping = false;
  }
}

function keep(id: string, work: Work): void {
  works.set(id, work);
  const slim = Object.fromEntries(Object.entries(work).map(([name, value]) => [name, parts.get(name)?.slim?.(value) ?? value]));
  usePictures.getState().keepWork(id, slim);
}

const readAll = (): Work => Object.fromEntries([...parts].map(([name, part]) => [name, part.read()]));

/** Saves the settings of the open picture now. */
export function putAway(): void {
  clearTimeout(timer);
  timer = undefined;
  const id = current();
  if (id) keep(id, { ...works.get(id), ...readAll() });
}

/** Everything saved for a picture; undefined when it was never changed. */
export async function workOf(id: string): Promise<Work | undefined> {
  if (id === current()) return { ...works.get(id), ...readAll() };
  const saved = works.get(id) ?? (await usePictures.getState().work(id));
  if (saved) works.set(id, saved);
  return saved;
}

/** Puts the settings of picture `id` in place of those of the open one. */
export function openWork(id: string, work: Work | undefined, source: SourceImage): void {
  const before = current();
  if (before === id) return;
  putAway();
  // Settings made before any picture was there, and those of the picture this one was made from, go on.
  const goOn = !work && (!before || !!source.parent);
  swap(() => {
    for (const [name, part] of parts) {
      if (!goOn) part.write(work?.[name]);
      else if (before && part.pass) part.write(part.pass(part.read(), source));
    }
  });
  usePictures.setState({ current: id });
}

/** Gives the settings of the open picture to all the others. */
export function shareWork(): void {
  const mine = readAll();
  for (const { id } of usePictures.getState().list) {
    if (id === current()) continue;
    const passed = Object.entries(mine).map(([name, value]) => [name, parts.get(name)!.pass?.(value) ?? value]);
    keep(id, { ...works.get(id), ...(structuredClone(Object.fromEntries(passed)) as Work) });
  }
}

export function forgetWork(ids: readonly string[]): void {
  for (const id of ids) works.delete(id);
}

if (typeof window !== 'undefined') {
  const flush = () => timer !== undefined && putAway();
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => document.hidden && flush());
}
