import type { BackgroundParams } from './background';
import type { WorkerRequest, WorkerResponse } from './renderProtocol';

/** Draws one background with several workers at once, each doing a band of rows at a time. */

export interface BackgroundJob {
  width: number;
  height: number;
  params: BackgroundParams;
  /** Stops a picture nobody waits for any more. */
  signal?: AbortSignal;
}

/** Leaves a part of the processor to the page and to the system. */
const workerCount = () => Math.max(1, Math.min(8, Math.floor((navigator.hardwareConcurrency || 4) * 0.6)));

let workers: Worker[] | null = null;
let nextId = 1;

function drawBand(worker: Worker, job: BackgroundJob, rows: [number, number]): Promise<Uint8ClampedArray> {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    worker.onmessage = ({ data }: MessageEvent<WorkerResponse>) => {
      if (data.id !== id) return;
      if (data.ok && data.buffer) resolve(new Uint8ClampedArray(data.buffer));
      else reject(new Error(data.ok ? 'Empty worker response' : data.error));
    };
    worker.onerror = (ev) => reject(new Error(ev.message || 'Background worker failed'));
    const { width, height, params } = job;
    worker.postMessage({ id, kind: 'background', width, height, params, rows } satisfies WorkerRequest);
  });
}

/** The pixels, or null when the job was stopped. Rejects when workers cannot be used. One job at a time. */
async function draw(job: BackgroundJob): Promise<Uint8ClampedArray | null> {
  const { width, height, signal } = job;
  if (signal?.aborted) return null;
  workers ??= Array.from({ length: workerCount() }, () => new Worker(new URL('./renderWorker.ts', import.meta.url), { type: 'module' }));
  const out = new Uint8ClampedArray(width * height * 4);
  const band = Math.max(8, Math.ceil(height / (workers.length * 6)));
  let next = 0;
  try {
    await Promise.all(
      workers.map(async (worker) => {
        while (next < height && !signal?.aborted) {
          const y0 = next;
          next = Math.min(height, y0 + band);
          out.set(await drawBand(worker, job, [y0, next]), y0 * width * 4);
        }
      }),
    );
  } catch (err) {
    for (const w of workers) w.terminate();
    workers = null;
    throw err;
  }
  return signal?.aborted ? null : out;
}

let line: Promise<unknown> = Promise.resolve();

/** Jobs wait for each other, because a worker answers one question at a time. */
export function drawBackground(job: BackgroundJob): Promise<Uint8ClampedArray | null> {
  const turn = line.then(() => draw(job));
  line = turn.catch(() => {});
  return turn;
}
