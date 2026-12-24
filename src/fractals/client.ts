import type { FractalId } from './catalog';
import { createScene, detailFor, JUDGE_DETAIL, judge, MAX_ATTEMPTS, renderRows, type FractalChoice } from './scene';
import type { FractalReply, FractalTask } from './worker';

interface FractalRequest {
  seed: number;
  fractal: FractalChoice;
  width: number;
  height: number;
  /** Proportions of the final picture; a preview is rounded and would differ slightly. */
  aspect: number;
}

export interface FractalPicture {
  width: number;
  height: number;
  data: Uint8ClampedArray<ArrayBuffer>;
  recipe: FractalId[];
  kind: string;
  note: string;
  ms: number;
  renderer: 'worker' | 'sync';
}

interface FractalEvents {
  /** 0..1 */
  progress?: (value: number) => void;
  /** A finished band, so that the picture appears piece by piece. */
  rows?: (y0: number, rows: Uint8ClampedArray<ArrayBuffer>) => void;
}

export interface FractalJob {
  /** The picture, or null when the job was cancelled. */
  done: Promise<FractalPicture | null>;
  cancel: () => void;
}

/** Judging the candidates of a seed takes this share of the progress bar. */
const JUDGE_SHARE = 0.12;

type Body = FractalTask extends infer T ? (T extends { id: number } ? Omit<T, 'id'> : never) : never;

/** Workers stay alive between pictures; each one does a single task at a time. */
class Pool {
  readonly size: number;
  private idle: Worker[] = [];
  private queue: { body: Body; resolve: (r: FractalReply) => void; reject: (e: Error) => void }[] = [];
  private closed = false;
  private readonly all: Worker[] = [];
  private nextId = 1;

  constructor() {
    this.size = Math.min(8, Math.max(1, (navigator.hardwareConcurrency || 4) - 2));
    try {
      for (let i = 0; i < this.size; i++) this.all.push(new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }));
    } catch (err) {
      this.close();
      throw err;
    }
    this.idle = [...this.all];
  }

  run(body: Body): Promise<FractalReply> {
    return new Promise((resolve, reject) => {
      this.queue.push({ body, resolve, reject });
      this.pump();
    });
  }

  /** Forgets the tasks that have not started yet. */
  drop(): void {
    this.queue = [];
  }

  close(): void {
    this.closed = true;
    this.queue = [];
    for (const w of this.all) w.terminate();
  }

  private pump(): void {
    while (!this.closed && this.idle.length && this.queue.length) {
      const worker = this.idle.pop()!;
      const { body, resolve, reject } = this.queue.shift()!;
      worker.onmessage = (ev: MessageEvent<FractalReply>) => {
        this.idle.push(worker);
        if (ev.data.kind === 'error') reject(new Error(ev.data.message));
        else resolve(ev.data);
        this.pump();
      };
      worker.onerror = (ev) => reject(new Error(ev.message || 'Fractal worker failed'));
      worker.postMessage({ ...body, id: this.nextId++ });
    }
  }
}

let pool: Pool | null = null;
let current: { cancel: () => void } | null = null;

function closePool(): void {
  pool?.close();
  pool = null;
}

/** Draws a picture off the main thread. A new job replaces the running one. */
export function startFractal(req: FractalRequest, on: FractalEvents = {}): FractalJob {
  current?.cancel();
  let cancelled = false;
  let finish: (v: null) => void = () => {};
  const stopped = new Promise<null>((resolve) => (finish = resolve));
  const job = {
    cancel: () => {
      if (cancelled || current !== job) return;
      cancelled = true;
      current = null;
      // The quickest way to stop a computation in progress.
      closePool();
      finish(null);
    },
  };
  current = job;
  const live = () => !cancelled;
  const work = async (): Promise<FractalPicture | null> => {
    try {
      if (typeof Worker === 'undefined') return await renderSync(req, on, live);
      try {
        pool ??= new Pool();
      } catch {
        return await renderSync(req, on, live);
      }
      return await renderPooled(pool, req, on, live);
    } catch (err) {
      if (cancelled) return null;
      closePool();
      throw err;
    } finally {
      if (current === job) current = null;
    }
  };
  return { done: Promise.race([work(), stopped]), cancel: job.cancel };
}

async function renderPooled(workers: Pool, req: FractalRequest, on: FractalEvents, live: () => boolean): Promise<FractalPicture | null> {
  const t0 = performance.now();
  const base = { seed: req.seed, fractal: req.fractal, aspect: req.aspect };
  const attempt = await new Promise<number>((resolve, reject) => {
    // Candidates are judged side by side; the first good one in order wins, so the
    // answer does not depend on which worker is faster.
    const seen: ({ good: boolean; score: number } | undefined)[] = [];
    let settled = false;
    const decide = () => {
      if (settled) return;
      let best = 0;
      for (let i = 0; i < MAX_ATTEMPTS; i++) {
        const q = seen[i];
        if (!q) return;
        if (q.good) {
          settled = true;
          workers.drop();
          resolve(i);
          return;
        }
        if (q.score > seen[best]!.score) best = i;
      }
      settled = true;
      resolve(best);
    };
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      workers.run({ kind: 'judge', scene: { ...base, attempt: i, detail: JUDGE_DETAIL } }).then((r) => {
        if (r.kind !== 'judge') return;
        seen[i] = r;
        if (live() && !settled) on.progress?.((seen.filter(Boolean).length / MAX_ATTEMPTS) * JUDGE_SHARE);
        decide();
      }, reject);
    }
  });
  if (!live()) return null;
  const { width, height } = req;
  const scene = { ...base, attempt, detail: detailFor(width, height) };
  const data = new Uint8ClampedArray(width * height * 4);
  const band = Math.min(48, Math.max(4, Math.ceil(height / (workers.size * 8))));
  let ready = 0;
  let info: { recipe: FractalId[]; note: string; sceneKind: string } | null = null;
  const tasks: Promise<void>[] = [];
  for (let y0 = 0; y0 < height; y0 += band) {
    const y1 = Math.min(height, y0 + band);
    tasks.push(
      workers.run({ kind: 'rows', scene, width, height, y0, y1 }).then((r) => {
        if (r.kind !== 'rows' || !live()) return;
        info = r;
        data.set(r.rows, y0 * width * 4);
        ready += y1 - y0;
        on.rows?.(y0, r.rows);
        on.progress?.(JUDGE_SHARE + (1 - JUDGE_SHARE) * (ready / height));
      }),
    );
  }
  await Promise.all(tasks);
  if (!live() || !info) return null;
  const { recipe, note, sceneKind } = info as { recipe: FractalId[]; note: string; sceneKind: string };
  return { width, height, data, recipe, note, kind: sceneKind, ms: performance.now() - t0, renderer: 'worker' };
}

/** Without workers the same work is cut into small pieces between which the page can breathe. */
async function renderSync(req: FractalRequest, on: FractalEvents, live: () => boolean): Promise<FractalPicture | null> {
  const t0 = performance.now();
  const pause = () => new Promise((r) => setTimeout(r, 0));
  const base = { seed: req.seed, fractal: req.fractal, aspect: req.aspect };
  let best = { attempt: 0, score: -1 };
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    await pause();
    if (!live()) return null;
    const q = judge(createScene({ ...base, attempt, detail: JUDGE_DETAIL }));
    if (q.good || q.score > best.score) best = { attempt, score: q.score };
    on.progress?.(((attempt + 1) / MAX_ATTEMPTS) * JUDGE_SHARE);
    if (q.good) break;
  }
  const { width, height } = req;
  const scene = createScene({ ...base, attempt: best.attempt, detail: detailFor(width, height) });
  const data = new Uint8ClampedArray(width * height * 4);
  let y = 0;
  while (y < height) {
    await pause();
    if (!live()) return null;
    // As many rows as fit into about 40 ms.
    const until = performance.now() + 40;
    do {
      const y1 = Math.min(height, y + 2);
      const rows = renderRows(scene, width, height, y, y1);
      data.set(rows, y * width * 4);
      on.rows?.(y, rows);
      y = y1;
    } while (y < height && performance.now() < until);
    on.progress?.(JUDGE_SHARE + (1 - JUDGE_SHARE) * (y / height));
  }
  return { width, height, data, recipe: scene.recipe, note: scene.note, kind: scene.kind, ms: performance.now() - t0, renderer: 'sync' };
}
