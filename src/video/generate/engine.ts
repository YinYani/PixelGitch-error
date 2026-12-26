import { formOf } from '../../fractals/film';
import type { FractalChoice } from '../../fractals/scene';
import { budget } from '../memory';
import type { GenAsk, Shot } from './ask';
import type { GenAnswer, GenReply, GenTask } from './worker';

/**
 * Pictures of fractal and background layers. They are computed by the processor,
 * so the preview shows a small one first and the full one as soon as it is
 * there. The export waits for full pictures.
 */

/** Finished pictures that are kept. */
const KEEP_BYTES = budget(256);
/** While playing, a picture should not take longer. */
const DRAFT_MS = 70;
const DRAFT_SIDE = { min: 120, first: 240 };
/** One piece of a full picture should not keep a worker longer. */
const PIECE_MS = 120;
const PIECE_ROWS = { min: 3, max: 24 };
/** These workers are kept free for rough pictures while full ones are drawn. */
const SPARE = 2;
/** The preview does not stand still longer for a rough picture. */
const PATIENCE_MS = 250;

/** Leaves a part of the processor to the page and to the system. */
const workerCount = () => Math.max(1, Math.min(8, Math.floor((navigator.hardwareConcurrency || 4) * 0.6)));

/** For files nearly the whole processor works: one core is for the page and one for the encoder. */
const FILE_MOST = 16;
const fileCount = () => Math.max(workerCount(), Math.min(FILE_MOST, (navigator.hardwareConcurrency || 4) - 2));

/** `rough` goes first; `full` leaves some workers alone; `file` takes them all, and some more. */
type Rank = 'rough' | 'full' | 'file';

interface Order {
  task: GenTask;
  live: () => boolean;
  rank: Rank;
  /** Work of the same name goes to the worker that did it before: it may remember a part of it. */
  home?: string;
  resolve: (answer: never) => void;
  reject: (err: Error) => void;
}
/** The picture is not needed any more. */
class Dropped extends Error {}

/** So many names of work are known. */
const HOMES = 4000;
/** Workers that only a file needs stay so long after the last of its work, ms. */
const LINGER_MS = 3000;

class Crew {
  private readonly idle: Worker[] = [];
  private readonly homes = new Map<string, Worker>();
  private count = 0;
  private leaving = 0;
  /** Workers that draw full pictures of the preview. */
  private slow = 0;
  private queue: Order[] = [];

  do<T extends GenTask>(task: T, live: () => boolean, rank: Rank, home?: string): Promise<GenAnswer<T['kind']>> {
    return new Promise((resolve, reject) => {
      const order: Order = { task, live, rank, home, resolve: resolve as Order['resolve'], reject };
      const at = rank === 'rough' ? this.queue.findIndex((o) => o.rank !== 'rough') : -1;
      this.queue.splice(at < 0 ? this.queue.length : at, 0, order);
      this.next();
    });
  }

  private next(): void {
    for (const { reject } of this.queue.filter((o) => !o.live())) reject(new Dropped());
    this.queue = this.queue.filter((o) => o.live());
    const left: Order[] = [];
    for (const order of this.queue) {
      const worker = this.workerFor(order);
      if (worker) this.give(worker, order);
      else left.push(order);
    }
    this.queue = left;
  }

  /** A free worker for this work, or null when it has to wait. */
  private workerFor({ rank, home }: Order): Worker | null {
    if (rank === 'full' && this.slow >= Math.max(1, workerCount() - SPARE)) return null;
    const own = home !== undefined && this.homes.get(home);
    if (own) {
      const at = this.idle.indexOf(own);
      return at < 0 ? null : this.idle.splice(at, 1)[0];
    }
    let worker = this.idle.pop();
    if (!worker) {
      if (this.count >= (rank === 'file' ? fileCount() : workerCount())) return null;
      this.count++;
      worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    }
    if (home !== undefined) {
      this.homes.set(home, worker);
      if (this.homes.size > HOMES) this.homes.delete(this.homes.keys().next().value!);
    }
    return worker;
  }

  private end(worker: Worker): void {
    worker.terminate();
    this.count--;
    for (const [home, w] of this.homes) if (w === worker) this.homes.delete(home);
  }

  /** The file is done: the workers it needed more than the preview may go. */
  private readonly leave = () => {
    if (this.queue.some((o) => o.rank === 'file')) return;
    while (this.count > workerCount() && this.idle.length) this.end(this.idle.pop()!);
  };

  private give(worker: Worker, { task, rank, resolve, reject }: Order): void {
    const slow = rank === 'full' ? 1 : 0;
    this.slow += slow;
    worker.onmessage = ({ data }: MessageEvent<GenReply>) => {
      this.slow -= slow;
      this.idle.push(worker);
      if (this.count > workerCount()) {
        clearTimeout(this.leaving);
        this.leaving = window.setTimeout(this.leave, LINGER_MS);
      }
      if ('error' in data) reject(new Error(data.error));
      else resolve(data.answer as never);
      this.next();
    };
    worker.onerror = (ev) => {
      // Another worker takes its place.
      this.end(worker);
      this.slow -= slow;
      reject(new Error(ev.message || 'the browser stopped the background work'));
      this.next();
    };
    worker.postMessage(task, task.kind === 'hybrid' ? [task.data.buffer] : []);
  }

  get size(): number {
    return workerCount();
  }
}
const crew = new Crew();

/** Which of the candidates of a seed is drawn: the same one the fractal tab takes. */
const attempts = new Map<string, Promise<number>>();
function attemptOf(fractal: FractalChoice, seed: number, aspect: number): Promise<number> {
  const key = `${fractal}|${seed}|${aspect}`;
  let found = attempts.get(key);
  if (!found) {
    found = crew.do({ kind: 'attempt', fractal, seed, aspect }, () => true, 'rough');
    attempts.set(key, found);
    found.catch(() => attempts.delete(key));
  }
  return found;
}

/** `pace` = time one worker needs for a pixel, ms. */
async function draw({ body, hybrid }: GenAsk, width: number, height: number, live: () => boolean, rank: Rank, pace: number): Promise<ImageBitmap> {
  const ready =
    body.kind === 'fractal'
      ? { ...body, attempts: await Promise.all([body.from, ...(body.to ? [body.to] : [])].map((x) => attemptOf(x.fractal, x.seed, body.aspect))) }
      : body;
  let data = new Uint8ClampedArray(width * height * 4);
  const { min, max } = PIECE_ROWS;
  const band = rank === 'rough' ? Math.max(4, Math.ceil(height / crew.size / 2)) : Math.round(Math.max(min, Math.min(max, PIECE_MS / (pace * width))));
  const bands: Promise<void>[] = [];
  const form = body.kind === 'fractal' ? `${formOf({ ...body.view, from: body.from, to: body.to })}|${width}x${height}|${band}` : null;
  for (let y0 = 0; y0 < height; y0 += band) {
    const task = { kind: 'rows' as const, body: ready, width, height, y0, y1: Math.min(height, y0 + band) };
    bands.push(crew.do(task, live, rank, form ? `${form}|${y0}` : undefined).then((rows) => data.set(rows, y0 * width * 4)));
  }
  await Promise.all(bands);
  if (hybrid) data = await crew.do({ kind: 'hybrid', hybrid, width, height, data }, live, rank);
  return createImageBitmap(new ImageData(data, width, height));
}

/** The best picture there is for a key. */
const kept = new Map<string, ImageBitmap>();
let bytes = 0;
const users = new Set<Computed>();

function keep(key: string, picture: ImageBitmap): void {
  const size = (p: ImageBitmap) => p.width * p.height * 4;
  const old = kept.get(key);
  if (old && old.width >= picture.width) return picture.close();
  if (old) bytes -= size(old);
  old?.close();
  kept.delete(key);
  kept.set(key, picture);
  bytes += size(picture);
  for (const [name, p] of kept) {
    if (bytes <= KEEP_BYTES) break;
    if (name === key || [...users].some((u) => u.needs(name))) continue;
    bytes -= size(p);
    p.close();
    kept.delete(name);
  }
}

/** The computed pictures of one consumer: of the preview, or of an export. */
export class Computed {
  /** Pixels for one pixel of the composition. */
  scale = 1;
  /** Only full pictures count: for files. */
  strict = false;
  /** Full pictures made while nothing else is to do leave some workers alone. */
  idle = false;
  playing = false;
  /** The full picture came after a rough one. */
  onBetter: (() => void) | null = null;
  /** What every layer needs now, and what it showed last. */
  private wanted = new Map<string, string>();
  private shown = new Map<string, string>();
  private busy = new Set<string>();
  /** Time for a pixel of the layer, ms. */
  private pace = new Map<string, number>();
  private closed = false;
  private retried = '';
  /** For files: pictures in work, and those of coming frames that nobody has asked for yet. */
  private coming = new Map<string, Promise<void>>();
  private due = new Set<string>();

  constructor() {
    users.add(this);
  }

  needs(key: string): boolean {
    return this.due.has(key) || [...this.wanted.values(), ...this.shown.values()].includes(key);
  }

  private full({ width, height }: Shot): [number, number] {
    return [Math.max(1, Math.round(width * this.scale)), Math.max(1, Math.round(height * this.scale))];
  }

  /** A size that is drawn quickly enough, always a whole part of the full one so that it does not change all the time. */
  private rough(path: string, shot: Shot): [number, number] {
    const [w, h] = this.full(shot);
    const pace = this.pace.get(path);
    const side = pace ? Math.sqrt(DRAFT_MS / pace / (w * h)) * Math.max(w, h) : DRAFT_SIDE.first;
    const part = Math.max(1, Math.ceil(Math.max(w, h) / Math.max(DRAFT_SIDE.min, side)));
    return [Math.max(1, Math.round(w / part)), Math.max(1, Math.round(h / part))];
  }

  private async make(path: string, shot: Shot, size: [number, number], live: () => boolean, rank: Rank): Promise<void> {
    const began = performance.now();
    const pace = (this.pace.get(path) ?? 0) * crew.size;
    const picture = await draw(shot.ask, ...size, live, rank, pace);
    if (rank === 'rough') {
      const now = (performance.now() - began) / (size[0] * size[1]);
      const old = this.pace.get(path);
      this.pace.set(path, old ? old * 0.6 + now * 0.4 : now);
    }
    if (this.closed) picture.close();
    else keep(shot.key, picture);
  }

  /** The full picture for a file; the same one is never in work twice. */
  private exact(path: string, shot: Shot, size: [number, number]): Promise<void> {
    let work = this.coming.get(shot.key);
    if (!work) {
      const all = () => !this.closed;
      const rank = this.idle ? 'full' : 'file';
      // A worker may be stopped by the browser; the second time is an error.
      work = this.make(path, shot, size, all, rank)
        .catch(() => this.make(path, shot, size, all, rank))
        .finally(() => this.coming.delete(shot.key));
      this.coming.set(shot.key, work);
    }
    return work;
  }

  /** Begins the picture of a coming frame of a file. */
  expect(path: string, shot: Shot): void {
    const size = this.full(shot);
    this.due.add(shot.key);
    // Whoever needs the picture hears what went wrong.
    if ((kept.get(shot.key)?.width ?? 0) < size[0]) this.exact(path, shot, size).catch(() => {});
  }

  /** Makes the picture of a layer ready. The preview goes on with a rough one while the full one is drawn. */
  async prepare(path: string, shot: Shot): Promise<void> {
    if (this.playing) return;
    this.wanted.set(path, shot.key);
    this.due.delete(shot.key);
    const size = this.full(shot);
    if ((kept.get(shot.key)?.width ?? 0) >= size[0]) return;
    if (this.strict) return this.exact(path, shot, size);
    const live = () => !this.closed && this.wanted.get(path) === shot.key;
    const name = `${path}|${shot.key}|${size[0]}`;
    if (this.busy.has(name)) return;
    this.busy.add(name);
    let late = false;
    const rough = kept.has(shot.key) ? Promise.resolve() : this.make(path, shot, this.rough(path, shot), live, 'rough');
    void rough
      .then(() => {
        if (!live()) return;
        if (late) this.onBetter?.();
        if (kept.get(shot.key)!.width < size[0]) return this.make(path, shot, size, live, 'full').then(() => live() && this.onBetter?.());
      })
      .catch(noted)
      .finally(() => {
        this.busy.delete(name);
        // It was dropped, and then the same picture was wanted again.
        if (live() && !kept.has(shot.key)) this.retry(name);
      });
    // The other layers need not wait for a slow one.
    await Promise.race([rough.catch(() => {}), new Promise((done) => setTimeout(done, PATIENCE_MS))]);
    late = true;
  }

  /** Asks for a picture once more, but not endlessly if it cannot be drawn. */
  private retry(name: string): void {
    if (this.retried === name) return;
    this.retried = name;
    this.onBetter?.();
  }

  /** While playing: one rough picture after another, each of the moment when it was begun. */
  play(near: readonly { path: string; shot?: Shot | null }[]): void {
    this.playing = true;
    for (const { path, shot } of near) {
      if (!shot) continue;
      this.wanted.set(path, shot.key);
      if (kept.has(shot.key) || this.busy.has(path)) continue;
      this.busy.add(path);
      void this.make(path, shot, this.rough(path, shot), () => !this.closed, 'rough')
        .then(() => this.shown.set(path, shot.key), noted)
        .finally(() => this.busy.delete(path));
    }
  }

  /** What there is: the right picture or, in the preview, the last one. */
  picture(path: string, shot: Shot): ImageBitmap | null {
    const now = kept.get(shot.key);
    if (now) this.shown.set(path, shot.key);
    return now ?? (this.strict ? null : (kept.get(this.shown.get(path) ?? '') ?? null));
  }

  /** Forgets layers that are not near any more. */
  keepOnly(paths: ReadonlySet<string>): void {
    for (const map of [this.wanted, this.shown, this.pace]) for (const path of map.keys()) if (!paths.has(path)) map.delete(path);
  }

  close(): void {
    this.closed = true;
    this.due.clear();
    this.keepOnly(new Set());
    users.delete(this);
  }
}

const noted = (err: Error) => {
  if (!(err instanceof Dropped)) console.warn(err);
};
