import { frameDelays, GIF_TRAILER, gifHeader, hasOwnPalettes, sharedPalette, type GifOptions } from './encode';
import type { Tasks } from './job';
import { countFrames } from '../media/sniff';
import { Pool } from './pool';
import type { Scene } from './preview';

/** Frames looked at to choose the colours of a shared palette. */
const SAMPLES = 12;

export interface GifReport {
  /** Counted in the finished file. */
  frames: number;
  distinct: number;
  durationMs: number;
  loopCount: number | null;
  /** Layers left out because they could not be drawn: uid → reason. */
  broken: Map<string, string>;
}

/** Draws and packs the frames first..end of the scene, several at a time. */
export async function exportGif(
  pool: Pool,
  scene: Scene,
  [first, end]: [number, number],
  options: GifOptions & { fps: number },
  progress: (value: number) => void,
): Promise<{ blob: Blob; report: GifReport }> {
  const { source, layers, seed, count } = scene;
  const { quality, matte } = options;
  const n = end - first;
  const moment = (i: number) => {
    const t = (first + i) / count;
    return { base: source.at(source.index(t)), layers, seed, t };
  };
  let palette: ReturnType<typeof sharedPalette> | null = null;
  if (!hasOwnPalettes(options)) {
    const picks = Array.from({ length: Math.min(n, SAMPLES) }, (_, k) => Math.floor((k * n) / Math.min(n, SAMPLES)));
    const found: Tasks['colors']['answer'][] = [];
    await pool.each(
      picks,
      'colors',
      (i) => ({ ...moment(i), matte }),
      (_, h) => void found.push(h),
    );
    palette = sharedPalette(found, quality);
  }
  const delays = frameDelays(n, 1000 / options.fps);
  const parts = new Array<Uint8Array<ArrayBuffer>>(n);
  const seen = new Set<number>();
  const broken = new Map<string, string>();
  const shares = new Float32Array(n);
  const drawn = (i: number, share: number) => {
    shares[i] = share;
    progress(shares.reduce((a, b) => a + b, 0) / n);
  };
  await pool.each(
    Array.from({ length: n }, (_, i) => i),
    'gif',
    (i) => ({ ...moment(i), options: { quality, matte }, delay: delays[i], palette }),
    (i, { bytes, hash, broken: failed }) => {
      parts[i] = bytes;
      seen.add(hash);
      for (const [uid, reason] of failed) broken.set(uid, reason);
      drawn(i, 1);
    },
    // Packing the colours comes after the layers.
    { part: (i, share) => drawn(i, share * 0.9) },
  );
  const blob = new Blob([gifHeader(source.width, source.height, options), ...parts, GIF_TRAILER], { type: 'image/gif' });
  const frames = countFrames(new Uint8Array(await blob.arrayBuffer()));
  if (frames !== n) throw new Error(`${frames} / ${n} frames`);
  return {
    blob,
    report: {
      frames,
      distinct: seen.size,
      durationMs: delays.reduce((a, b) => a + b, 0) * 10,
      loopCount: options.loop ? options.loopCount : null,
      broken,
    },
  };
}
