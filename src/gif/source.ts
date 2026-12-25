import type { Img } from '../effects/types';
import { readPixels } from '../engine/source';
import { openAnimation } from '../media/animation';
import type { SourceImage } from '../store/ui';

/** Raw frames of a moving picture that are kept in memory. */
const MOVIE_BYTES = 192 * 1024 * 1024;

let nextId = 1;

/** Number of the frame seen at loop time t; `starts` holds the moment, 0..1, when each one appears. */
export function frameAt(starts: readonly number[], t: number): number {
  let i = starts.length - 1;
  while (i > 0 && starts[i] > t + 1e-6) i--;
  return i;
}

/** The loaded picture at the size of the GIF: one frame, or all of them if it moves. */
export class GifSource {
  readonly id = nextId++;
  readonly width: number;
  readonly height: number;
  private small = new Map<number, Img>();
  private smallSide = 0;

  /** `starts` holds the moment, 0..1, when each frame appears. */
  constructor(
    readonly frames: readonly Img[],
    private readonly starts: readonly number[] = [0],
    /** Length of the original movement, 0 for a still picture. */
    readonly durationMs = 0,
    /** Frames in the file; not all of them may be kept. */
    readonly total = 1,
  ) {
    this.width = frames[0].width;
    this.height = frames[0].height;
  }

  /** Number of the frame seen at loop time t. */
  index(t: number): number {
    return frameAt(this.starts, t);
  }

  /** Frame i with a long side of at most `side`. */
  at(i: number, side = Infinity): Img {
    const img = this.frames[i];
    const k = side / Math.max(img.width, img.height);
    if (k >= 1) return img;
    if (this.smallSide !== side) this.small.clear();
    this.smallSide = side;
    let small = this.small.get(i);
    if (!small) this.small.set(i, (small = shrink(img, k)));
    return small;
  }
}

function shrink(img: Img, k: number): Img {
  const from = document.createElement('canvas');
  from.width = img.width;
  from.height = img.height;
  from.getContext('2d')!.putImageData(new ImageData(img.data as Uint8ClampedArray<ArrayBuffer>, img.width, img.height), 0, 0);
  const to = document.createElement('canvas');
  to.width = Math.max(1, Math.round(img.width * k));
  to.height = Math.max(1, Math.round(img.height * k));
  const x = to.getContext('2d', { willReadFrequently: true })!;
  x.imageSmoothingQuality = 'high';
  x.drawImage(from, 0, 0, to.width, to.height);
  return x.getImageData(0, 0, to.width, to.height);
}

export const stillSource = (source: SourceImage, longSide: number) => new GifSource([readPixels(source.image, longSide)]);

/** All frames of a moving picture; null when it does not move or this browser cannot take it apart. */
export async function movingSource(source: SourceImage, longSide: number, live: () => boolean): Promise<GifSource | null> {
  if (!source.animated) return null;
  const film = await openAnimation(source.original, `image/${source.format}`);
  if (!film) return null;
  try {
    const total = film.frames;
    const k = Math.min(1, longSide / Math.max(source.width, source.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(source.width * k));
    c.height = Math.max(1, Math.round(source.height * k));
    const x = c.getContext('2d', { willReadFrequently: true })!;
    x.imageSmoothingQuality = 'high';
    const every = Math.ceil((total * c.width * c.height * 4) / MOVIE_BYTES);
    const frames: Img[] = [];
    const starts: number[] = [];
    let ms = 0;
    for (let i = 0; i < total; i++) {
      const start = ms;
      ms += await film.read(i, (frame) => {
        if (i % every || !live()) return;
        x.clearRect(0, 0, c.width, c.height);
        x.drawImage(frame, 0, 0, c.width, c.height);
        frames.push(x.getImageData(0, 0, c.width, c.height));
        starts.push(start);
      });
      if (!live()) return null;
    }
    return new GifSource(
      frames,
      starts.map((v) => v / ms),
      ms,
      total,
    );
  } finally {
    film.close();
  }
}
