import type { MediaResults, MediaTask } from './tasks';

/**
 * One queue for all heavy picture work: a few workers, a common memory limit,
 * progress and cancel. A cancelled task stops at once because its worker is ended.
 */

export interface Running<T> {
  /** The result, or null when cancelled. */
  done: Promise<T | null>;
  cancel: () => void;
}

interface Entry {
  task: MediaTask;
  bytes: number;
  progress?: (v: number) => void;
  resolve: (v: never) => void;
  reject: (e: Error) => void;
  worker?: Worker;
}

/** Phones have less memory; `deviceMemory` is only known in Chromium. */
export const deviceGb = () => (typeof navigator !== 'undefined' && (navigator as { deviceMemory?: number }).deviceMemory) || 4;
const memoryLimit = () => Math.min(2, deviceGb() / 3) * 1024 ** 3;
const IDLE_MS = 20000;

function taskBytes(task: MediaTask): number {
  switch (task.kind) {
    case 'decodeTiff':
      return task.bytes.length * 8;
    case 'resize':
      return task.img.data.length + task.width * task.height * 4 + task.width * task.img.height * 16;
    case 'enhance': {
      const k = task.settings.upscale;
      // Input, output, and the float planes of the busiest step.
      return task.img.data.length * (6 + k * k * 1.5);
    }
    case 'compare':
      return task.a.data.length + task.b.data.length;
    default:
      return task.img.data.length * 3;
  }
}

const waiting: Entry[] = [];
const active = new Set<Entry>();
const idle: Worker[] = [];
let idleTimer: ReturnType<typeof setTimeout> | undefined;

const size = () => Math.min(4, Math.max(1, ((typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 2) - 1));

function finish(entry: Entry, keep: boolean): void {
  active.delete(entry);
  if (entry.worker) {
    if (keep) idle.push(entry.worker);
    else entry.worker.terminate();
    entry.worker = undefined;
  }
  clearTimeout(idleTimer);
  // Unused workers would hold on to the memory of the last picture.
  idleTimer = setTimeout(() => {
    for (const w of idle.splice(0)) w.terminate();
  }, IDLE_MS);
  pump();
}

function start(entry: Entry): void {
  active.add(entry);
  const fail = (message: string) => {
    finish(entry, false);
    entry.reject(new Error(message));
  };
  if (typeof Worker === 'undefined') {
    void import('./tasks')
      .then((m) => m.runMediaTask(entry.task, (v) => entry.progress?.(v)))
      .then(
        (result) => {
          finish(entry, false);
          entry.resolve(result as never);
        },
        (err: Error) => fail(err.message),
      );
    return;
  }
  const worker = idle.pop() ?? new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  entry.worker = worker;
  worker.onmessage = ({ data }) => {
    if (data.type === 'progress') entry.progress?.(data.value);
    else if (data.type === 'done') {
      finish(entry, true);
      entry.resolve(data.result as never);
    } else fail(data.message);
  };
  worker.onerror = (ev) => fail(ev.message || 'Worker failed');
  try {
    worker.postMessage(entry.task);
  } catch {
    fail('memory');
  }
}

function pump(): void {
  while (waiting.length && active.size < size()) {
    const used = [...active].reduce((n, e) => n + e.bytes, 0);
    if (active.size && used + waiting[0].bytes > memoryLimit()) return;
    start(waiting.shift()!);
  }
}

export function runTask<T extends MediaTask>(task: T, progress?: (v: number) => void): Running<MediaResults[T['kind']]> {
  let entry: Entry | null = null;
  let stop: (v: null) => void = () => {};
  const done = new Promise<MediaResults[T['kind']] | null>((resolve, reject) => {
    stop = resolve;
    const bytes = taskBytes(task);
    if (bytes > memoryLimit()) {
      reject(new Error('memory'));
      return;
    }
    entry = { task, bytes, progress, resolve: resolve as Entry['resolve'], reject };
    waiting.push(entry);
    pump();
  });
  return {
    done,
    cancel: () => {
      if (!entry) return;
      const at = waiting.indexOf(entry);
      if (at >= 0) waiting.splice(at, 1);
      else if (active.has(entry)) finish(entry, false);
      stop(null);
    },
  };
}
