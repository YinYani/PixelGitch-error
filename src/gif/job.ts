import type { Img } from '../effects/types';
import { decodeGif } from './decode';
import { encodeGif, type GifOptions } from './encode';
import type { Layer } from './layers';
import { changedShare, renderFrame, stillLayers } from './render';

/** Upper bound for the raw frames held in memory at once. */
const MEMORY_LIMIT = 384 * 1024 * 1024;

export interface FrameRequest {
  base: Img;
  layers: Layer[];
  seed: number;
  frames: number;
}

export interface GifRequest extends FrameRequest {
  gif: GifOptions;
}

export interface GifReport {
  frames: number;
  distinct: number;
  durationMs: number;
  loopCount: number | null;
  /** Largest share of pixels any decoded frame differs from the first one. */
  motion: number;
}

export type JobRequest = ({ kind: 'preview' } & FrameRequest) | ({ kind: 'export' } & GifRequest);

export type JobEvent =
  | { type: 'frame'; index: number; img: Img }
  | { type: 'progress'; value: number }
  | { type: 'still'; uids: string[] }
  | { type: 'gif'; bytes: Uint8Array<ArrayBuffer>; report: GifReport }
  | { type: 'done' }
  | { type: 'error'; message: string };

export function checkMemory(width: number, height: number, frames: number): void {
  if (width * height * 4 * frames > MEMORY_LIMIT) throw new Error('memory');
}

/** Reads the exported file back and measures what is actually in it. */
function inspectGif(bytes: Uint8Array): GifReport {
  const gif = decodeGif(bytes);
  const first = gif.frames[0];
  const seen = new Set<string>();
  let motion = 0;
  for (const frame of gif.frames) {
    let hash = 2166136261;
    for (let i = 0; i < frame.data.length; i++) hash = Math.imul(hash ^ frame.data[i], 16777619);
    seen.add(String(hash >>> 0));
    motion = Math.max(motion, changedShare(first, frame));
  }
  return {
    frames: gif.frames.length,
    distinct: seen.size,
    durationMs: gif.delays.reduce((a, b) => a + b, 0),
    loopCount: gif.loopCount,
    motion,
  };
}

/**
 * Runs a preview or export job. `emit` may return a promise, which lets the
 * main-thread fallback yield to the browser between frames.
 */
export async function runJob(req: JobRequest, emit: (e: JobEvent) => void | Promise<void>): Promise<void> {
  const { base, layers, seed, frames } = req;
  checkMemory(base.width, base.height, frames);
  const rendered: Img[] = [];
  for (let i = 0; i < frames; i++) {
    const img = renderFrame(base, layers, i / frames, seed);
    if (req.kind === 'preview') await emit({ type: 'frame', index: i, img });
    else {
      rendered.push(img);
      await emit({ type: 'progress', value: ((i + 1) / frames) * 0.7 });
    }
  }
  if (req.kind === 'preview') {
    await emit({ type: 'still', uids: stillLayers(base, layers, seed) });
    await emit({ type: 'done' });
    return;
  }
  let reported = 0;
  const bytes = encodeGif(rendered, req.gif, (done) => {
    // encodeGif is synchronous; a worker still delivers these messages live.
    if (done > reported) {
      reported = done;
      void emit({ type: 'progress', value: 0.7 + (done / frames) * 0.3 });
    }
  });
  const report = inspectGif(bytes);
  if (report.frames !== frames) throw new Error('Exported GIF failed verification');
  await emit({ type: 'gif', bytes, report });
}
