import { renderPipelineCached } from './pipeline';
import { generateBackground } from './background';
import type { Img } from '../effects/types';
import type { WorkerRequest, WorkerResponse } from './renderProtocol';

/**
 * Module worker: runs the exact same pure pipeline / background generator off
 * the main thread, reuses cached preview sources (analysis + pyramid + field
 * caches stay warm) and returns an ImageBitmap built with OffscreenCanvas
 * when available (zero-copy compositing), or an RGBA buffer as fallback.
 */

interface WorkerScope {
  onmessage: ((ev: MessageEvent<WorkerRequest>) => void) | null;
  postMessage: (msg: WorkerResponse, transfer?: Transferable[]) => void;
}
const scope = self as unknown as WorkerScope;

const SOURCE_CACHE_LIMIT = 4;
const sources = new Map<number, Img>();

function rememberSource(id: number, img: Img): void {
  sources.delete(id);
  sources.set(id, img);
  while (sources.size > SOURCE_CACHE_LIMIT) {
    const oldest = sources.keys().next().value;
    if (oldest === undefined) break;
    sources.delete(oldest);
  }
}

function respond(id: number, img: Img, ms: number, cached = false, colorSpace: PredefinedColorSpace = 'srgb'): void {
  try {
    if (typeof OffscreenCanvas !== 'undefined') {
      const off = new OffscreenCanvas(img.width, img.height);
      const ctx = off.getContext('2d', { colorSpace });
      if (ctx) {
        ctx.putImageData(new ImageData(img.data as Uint8ClampedArray<ArrayBuffer>, img.width, img.height, { colorSpace }), 0, 0);
        const bitmap = off.transferToImageBitmap();
        scope.postMessage({ id, ok: true, width: img.width, height: img.height, ms, bitmap, cached }, [bitmap]);
        return;
      }
    }
  } catch {
    // Fall through to the pixel buffer transport.
  }
  // Copy so cached results / cached sources are never detached.
  const copy = new Uint8ClampedArray(img.data);
  scope.postMessage({ id, ok: true, width: img.width, height: img.height, ms, buffer: copy.buffer, cached }, [copy.buffer]);
}

scope.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const req = ev.data;
  const t0 = performance.now();
  try {
    if (req.kind === 'background') {
      const img = generateBackground(req.width, req.height, req.params, undefined, req.rows);
      if (req.rows) {
        const buffer = img.data.buffer as ArrayBuffer;
        scope.postMessage({ id: req.id, ok: true, width: img.width, height: img.height, ms: performance.now() - t0, buffer }, [buffer]);
        return;
      }
      respond(req.id, img, performance.now() - t0);
      return;
    }
    let src: Img | undefined;
    if (req.storeSource && req.sourceId !== undefined && !req.fresh) src = sources.get(req.sourceId);
    if (src) {
      // Refresh LRU position.
      sources.delete(req.sourceId!);
      sources.set(req.sourceId!, src);
    } else {
      if (!req.buffer) throw new Error('Missing source buffer');
      src = { width: req.width, height: req.height, data: new Uint8ClampedArray(req.buffer) };
      if (req.storeSource && req.sourceId !== undefined) rememberSource(req.sourceId, src);
    }
    const out = renderPipelineCached(src, req.settings);
    respond(req.id, out, performance.now() - t0, out === src, req.colorSpace);
  } catch (err) {
    scope.postMessage({ id: req.id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
