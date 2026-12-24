import type { Img } from '../effects/types';
import type { Settings } from '../store/settings';
import type { RenderOutput } from './renderClient';
import type { WorkerRequest, WorkerResponse } from './renderProtocol';

/**
 * Second, exact pass of the editor preview: the same pipeline at the size the
 * screen really shows. It has its own worker, so it never delays the fast pass,
 * and a changed setting ends it at once.
 */

/** Pixels of one sharp render; bigger pictures are shown at this many. */
const SHARP_MAX_PIXELS = 40_000_000;

/**
 * Long side worth rendering for `shown` device pixels, or null when the fast
 * preview has enough. Steps of 1.5× keep zooming from starting a render each time.
 */
export function sharpSide(shown: number, preview: number, width: number, height: number): number | null {
  const full = Math.max(width, height);
  if (shown <= preview * 1.02 || full <= preview) return null;
  const cap = Math.min(full, Math.floor(full * Math.sqrt(SHARP_MAX_PIXELS / (width * height))));
  let side = preview;
  while (side < shown) side *= 1.5;
  // One pass at the real size beats two almost as big.
  const wanted = side * 1.2 >= full ? full : Math.round(side);
  const result = Math.min(cap, wanted);
  return result > preview ? result : null;
}

export class SharpRenderer {
  private worker: Worker | null = null;
  private busy = false;
  private id = 0;
  private sent: Img | null = null;

  /** null = cancelled, or this browser has no workers (the fast preview stays). */
  render(src: Img, settings: Settings): Promise<RenderOutput | null> {
    this.cancel();
    if (typeof Worker === 'undefined') return Promise.resolve(null);
    this.worker ??= new Worker(new URL('./renderWorker.ts', import.meta.url), { type: 'module' });
    const worker = this.worker;
    const id = ++this.id;
    const buffer = this.sent === src ? undefined : new Uint8ClampedArray(src.data).buffer;
    this.sent = src;
    this.busy = true;
    return new Promise((resolve) => {
      this.stop = () => resolve(null);
      worker.onmessage = ({ data: res }: MessageEvent<WorkerResponse>) => {
        if (res.id !== id) return;
        this.busy = false;
        if (!res.ok) resolve(null);
        else {
          resolve({
            width: res.width,
            height: res.height,
            bitmap: res.bitmap,
            data: res.buffer && new Uint8ClampedArray(res.buffer),
            ms: res.ms,
            renderer: 'worker',
            colorSpace: src.colorSpace,
          });
        }
      };
      worker.onerror = () => {
        this.close();
        resolve(null);
      };
      // One source at a time: `fresh` drops the copy of the previous one in the worker.
      const request: WorkerRequest = {
        id,
        kind: 'pipeline',
        width: src.width,
        height: src.height,
        buffer,
        sourceId: 1,
        storeSource: true,
        fresh: !!buffer,
        settings,
        colorSpace: src.colorSpace,
      };
      worker.postMessage(request, buffer ? [buffer] : []);
    });
  }

  private stop: () => void = () => {};

  cancel(): void {
    if (!this.busy) return;
    this.close();
  }

  close(): void {
    this.worker?.terminate();
    this.worker = null;
    this.sent = null;
    this.busy = false;
    this.stop();
  }
}
