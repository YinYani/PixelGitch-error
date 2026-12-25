import type { Img } from '../effects/types';
import type { Settings } from '../store/settings';
import { generateBackground } from './background';
import { drawBackground, type BackgroundJob } from './backgroundPool';
import { renderPipeline, renderPipelineCached } from './pipeline';
import { LatestWinsQueue } from './renderScheduler';
import type { WorkerRequest, WorkerRequestInit, WorkerResponse } from './renderProtocol';

/**
 * Main-thread facade for the render worker.
 *
 * - Uses a module Web Worker + OffscreenCanvas when supported.
 * - Falls back synchronously to the pure pipeline / generator otherwise (or
 *   if the worker fails), so every environment still works.
 * - Preview and background preview go through latest-wins queues (stale frames
 *   are dropped); full-resolution exports use a dedicated request path so they
 *   are never superseded by the live preview.
 */

export type RendererKind = 'worker' | 'sync';

export interface RenderOutput {
  width: number;
  height: number;
  bitmap?: ImageBitmap;
  data?: Uint8ClampedArray;
  colorSpace?: PredefinedColorSpace;
  ms: number;
  renderer: RendererKind;
  /** True when the worker returned a cached pipeline result. */
  cached?: boolean;
}

let worker: Worker | null = null;
let workerBroken = false;
const workerDisabled = typeof Worker === 'undefined';
let nextId = 1;
let nextSourceId = 1;
const sentSources = new WeakSet<Img>();
const pending = new Map<number, { resolve: (m: WorkerResponse) => void; reject: (e: Error) => void }>();

function terminateWorker(): void {
  if (worker) {
    try {
      worker.terminate();
    } catch {
      // ignore
    }
  }
  worker = null;
}

function ensureWorker(): Worker | null {
  if (workerDisabled || workerBroken) return null;
  if (worker) return worker;
  try {
    worker = new Worker(new URL('./renderWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
      const msg = ev.data;
      const entry = pending.get(msg.id);
      if (!entry) {
        if (msg.ok && msg.bitmap) msg.bitmap.close?.();
        return;
      }
      pending.delete(msg.id);
      entry.resolve(msg);
    };
    worker.onerror = (ev) => {
      // Terminal worker failure: reject everything in flight and fall back.
      workerBroken = true;
      terminateWorker();
      const err = new Error(ev.message || 'Render worker failed');
      for (const [, entry] of pending) entry.reject(err);
      pending.clear();
    };
    worker.onmessageerror = () => {
      workerBroken = true;
      terminateWorker();
      const err = new Error('Render worker message error');
      for (const [, entry] of pending) entry.reject(err);
      pending.clear();
    };
    return worker;
  } catch {
    workerBroken = true;
    worker = null;
    return null;
  }
}

function workerRequest(req: WorkerRequestInit, transfer: Transferable[]): Promise<WorkerResponse> {
  const w = ensureWorker();
  if (!w) return Promise.reject(new Error('Worker unavailable'));
  const id = nextId++;
  return new Promise<WorkerResponse>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    try {
      w.postMessage({ ...req, id } as WorkerRequest, transfer);
    } catch (err) {
      pending.delete(id);
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

function decodeResponse(res: WorkerResponse): RenderOutput {
  if (!res.ok) throw new Error(res.error);
  if (res.bitmap) {
    return { width: res.width, height: res.height, bitmap: res.bitmap, ms: res.ms, renderer: 'worker', cached: res.cached };
  }
  if (res.buffer) {
    return {
      width: res.width,
      height: res.height,
      data: new Uint8ClampedArray(res.buffer),
      ms: res.ms,
      renderer: 'worker',
      cached: res.cached,
    };
  }
  throw new Error('Empty worker response');
}

function syncOutput(img: Img, t0: number): RenderOutput {
  return {
    width: img.width,
    height: img.height,
    data: new Uint8ClampedArray(img.data),
    ms: performance.now() - t0,
    renderer: 'sync',
  };
}

interface PipelineTaskOptions {
  /** Cache source on worker for subsequent frames (preview). */
  cacheSource?: boolean;
}

/** Renders the effect pipeline off-thread when possible; always resolves to pixels/bitmap. */
export async function renderPipelineTask(src: Img, settings: Settings, opts: PipelineTaskOptions = {}): Promise<RenderOutput> {
  const cacheSource = opts.cacheSource === true;
  const w = ensureWorker();
  if (w) {
    let sourceId: number | undefined;
    let buffer: ArrayBuffer | undefined;
    if (cacheSource) {
      sourceId = sourceIdFor(src);
      if (!sentSources.has(src)) buffer = new Uint8ClampedArray(src.data).buffer;
    } else {
      buffer = new Uint8ClampedArray(src.data).buffer;
    }
    try {
      const res = await workerRequest(
        {
          kind: 'pipeline',
          width: src.width,
          height: src.height,
          buffer,
          sourceId,
          storeSource: cacheSource,
          settings,
          colorSpace: src.colorSpace,
        },
        buffer ? [buffer] : [],
      );
      if (cacheSource && sourceId !== undefined) sentSources.add(src);
      const out = decodeResponse(res);
      out.colorSpace = src.colorSpace;
      if (cacheSource) out.cached = out.cached === true;
      return out;
    } catch {
      // Worker runtime failure: mark source for re-upload on next worker and fall back now.
      if (cacheSource) sentSources.delete(src);
    }
  }
  // Synchronous fallback (unsupported environment / worker failure).
  const t0 = performance.now();
  // Uses the same cached pipeline for preview, fresh pipeline for exports.
  const img = renderPipelineCachedOrFresh(src, settings, cacheSource);
  return { ...syncOutput(img, t0), colorSpace: src.colorSpace };
}

function renderPipelineCachedOrFresh(src: Img, settings: Settings, cached: boolean): Img {
  return cached ? renderPipelineCached(src, settings) : renderPipeline(src, settings);
}

const sourceIds = new WeakMap<Img, number>();
function sourceIdFor(src: Img): number {
  let id = sourceIds.get(src);
  if (id === undefined) {
    id = nextSourceId++;
    sourceIds.set(src, id);
  }
  return id;
}

/** Renders a generated background off-thread when possible; null = stopped by its signal. */
export async function renderBackgroundTask(job: BackgroundJob): Promise<RenderOutput | null> {
  const { width, height, params } = job;
  let t0 = performance.now();
  if (!workerDisabled) {
    try {
      const data = await drawBackground(job);
      return data && { width, height, data, ms: performance.now() - t0, renderer: 'worker' };
    } catch {
      // fall through to sync
    }
  }
  t0 = performance.now();
  const img = generateBackground(width, height, params);
  return syncOutput(img, t0);
}

/** Latest-wins queue for pipeline preview requests. */
export function createPipelineQueue(): LatestWinsQueue<{ src: Img; settings: Settings }, RenderOutput> {
  return new LatestWinsQueue(({ src, settings }) => renderPipelineTask(src, settings, { cacheSource: true }));
}

/** Latest-wins queue for background preview requests. */
export function createBackgroundQueue(): LatestWinsQueue<BackgroundJob, RenderOutput | null> {
  return new LatestWinsQueue(renderBackgroundTask);
}

/** Draws a render output into a canvas (2D context) and releases any ImageBitmap. */
export function drawRenderOutput(canvas: HTMLCanvasElement, out: RenderOutput, opts: { fill?: string } = {}): void {
  canvas.width = out.width;
  canvas.height = out.height;
  const colorSpace = out.colorSpace ?? 'srgb';
  const ctx = canvas.getContext('2d', { colorSpace })!;
  const pixels = (data: Uint8ClampedArray) => data as Uint8ClampedArray<ArrayBuffer>;
  if (opts.fill) {
    ctx.fillStyle = opts.fill;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  if (out.bitmap) {
    ctx.drawImage(out.bitmap, 0, 0);
    out.bitmap.close?.();
    out.bitmap = undefined;
  } else if (out.data) {
    if (opts.fill) {
      // Preserve the background under any semi-transparent pixels.
      const tmp = document.createElement('canvas');
      tmp.width = out.width;
      tmp.height = out.height;
      tmp.getContext('2d', { colorSpace })!.putImageData(new ImageData(pixels(out.data), out.width, out.height, { colorSpace }), 0, 0);
      ctx.drawImage(tmp, 0, 0);
    } else {
      ctx.putImageData(new ImageData(pixels(out.data), out.width, out.height, { colorSpace }), 0, 0);
    }
  }
}
