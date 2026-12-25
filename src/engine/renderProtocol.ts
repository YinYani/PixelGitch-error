import type { BackgroundParams } from './background';
import type { Settings } from '../store/settings';

export type WorkerRequest =
  | {
      id: number;
      kind: 'pipeline';
      width: number;
      height: number;
      /** Present when the worker must upload/replace the cached source. */
      buffer?: ArrayBuffer;
      sourceId?: number;
      /** Preview sources are cached so analysis/pyramid caches hit across frames. */
      storeSource?: boolean;
      /** Replaces the stored source even if the id is known. */
      fresh?: boolean;
      settings: Settings;
      colorSpace?: PredefinedColorSpace;
    }
  | {
      id: number;
      kind: 'background';
      width: number;
      height: number;
      params: BackgroundParams;
      /** Only these rows, answered as a pixel buffer. */
      rows?: [y0: number, y1: number];
    };

/** Request body without the transport id (distributes over the union). */
export type WorkerRequestInit = WorkerRequest extends infer U ? (U extends { id: number } ? Omit<U, 'id'> : never) : never;

export type WorkerResponse =
  | {
      id: number;
      ok: true;
      width: number;
      height: number;
      ms: number;
      bitmap?: ImageBitmap;
      buffer?: ArrayBuffer;
      /** True when the pipeline result came from the worker's render cache. */
      cached?: boolean;
    }
  | { id: number; ok: false; error: string };
