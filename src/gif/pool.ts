import { runTask, type TaskKind, type TaskRequest, type Tasks } from './job';

export type Reply = { id: number; answer: Tasks[TaskKind]['answer'] } | { id: number; error: string } | { id: number; part: number };

/** The work was dropped on purpose. */
export class Stopped extends Error {}

/** Set when workers cannot be started here at all; then the page does the work. */
let workersFail = false;

/** One worker with its own queue; without workers the page itself does the job in steps. */
class Lane {
  private worker: Worker | null = null;
  private answered = false;
  private waiting = new Map<
    number,
    { request: TaskRequest & { id: number }; part?: (share: number) => void; resolve: (v: never) => void; reject: (e: Error) => void }
  >();
  private id = 0;

  call<K extends TaskKind>(kind: K, ask: Tasks[K]['ask'], part?: (share: number) => void): Promise<Tasks[K]['answer']> {
    return new Promise((resolve, reject) => {
      const id = ++this.id;
      const request = { kind, ask, id } as TaskRequest & { id: number };
      this.waiting.set(id, { request, part, resolve: resolve as (v: never) => void, reject });
      if (workersFail || typeof Worker === 'undefined') {
        this.runHere(request);
        return;
      }
      if (!this.worker) {
        this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
        this.worker.onmessage = (ev: MessageEvent<Reply>) => this.settle(ev.data);
        this.worker.onerror = (ev) => this.crashed(ev.message);
      }
      this.worker.postMessage(request);
    });
  }

  private runHere(request: TaskRequest & { id: number }): void {
    setTimeout(() => {
      if (!this.waiting.has(request.id)) return;
      try {
        this.settle({ id: request.id, answer: runTask(request).answer });
      } catch (err) {
        this.settle({ id: request.id, error: err instanceof Error ? err.message : String(err) });
      }
    });
  }

  private crashed(message: string): void {
    if (this.answered) {
      this.stop(new Error(message || 'the browser stopped the background work'));
      return;
    }
    workersFail = true;
    this.worker?.terminate();
    this.worker = null;
    for (const { request } of this.waiting.values()) this.runHere(request);
  }

  private settle(reply: Reply): void {
    this.answered = true;
    const task = this.waiting.get(reply.id);
    if ('part' in reply) {
      task?.part?.(reply.part);
      return;
    }
    this.waiting.delete(reply.id);
    if ('error' in reply) task?.reject(new Error(reply.error));
    else task?.resolve(reply.answer as never);
  }

  get load(): number {
    return this.waiting.size;
  }

  stop(reason: Error): void {
    this.worker?.terminate();
    this.worker = null;
    for (const task of this.waiting.values()) task.reject(reason);
    this.waiting.clear();
  }
}

/** Leaves a part of the processor to the page and to the system. */
export const laneCount = () => Math.max(1, Math.min(8, Math.floor((navigator.hardwareConcurrency || 4) * 0.6)));

export class Pool {
  private lanes = Array.from({ length: laneCount() }, () => new Lane());

  one<K extends TaskKind>(kind: K, ask: Tasks[K]['ask']): Promise<Tasks[K]['answer']> {
    return this.lanes[0].call(kind, ask);
  }

  /** One task in the worker that has the least to do. */
  any<K extends TaskKind>(kind: K, ask: Tasks[K]['ask']): Promise<Tasks[K]['answer']> {
    return this.lanes.reduce((best, lane) => (lane.load < best.load ? lane : best)).call(kind, ask);
  }

  /**
   * Runs one task per item, one at a time in every worker, while `live` agrees.
   * With `fixed` an item always goes to the same worker, which may remember it.
   */
  async each<T, K extends TaskKind>(
    items: readonly T[],
    kind: K,
    ask: (item: T) => Tasks[K]['ask'] | Promise<Tasks[K]['ask']>,
    done: (item: T, answer: Tasks[K]['answer']) => void,
    {
      live = () => true,
      fixed = false,
      most = Infinity,
      part,
    }: {
      live?: () => boolean;
      fixed?: boolean;
      /** Items in work at the same time, when they are too big for every worker to have one. */
      most?: number;
      part?: (item: T, share: number) => void;
    } = {},
  ): Promise<void> {
    let next = 0;
    await Promise.all(
      this.lanes.slice(0, most).map(async (lane, n) => {
        for (let own = n; live(); own += this.lanes.length) {
          const i = fixed ? own : next++;
          if (i >= items.length) return;
          const answer = await lane.call(kind, await ask(items[i]), part && ((share) => part(items[i], share)));
          if (live()) done(items[i], answer);
        }
      }),
    );
  }

  /** Ends work that is under way at once; the pool can be used again. */
  stop(): void {
    for (const lane of this.lanes) if (lane.load) lane.stop(new Stopped());
  }

  close(): void {
    for (const lane of this.lanes) lane.stop(new Stopped());
  }
}
