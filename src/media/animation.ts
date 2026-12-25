import type { Img } from '../effects/types';
import { hexToRgb } from '../engine/colorText';
import { toImageData } from '../engine/source';
import { GIF_TRAILER, gifHeader } from '../gif/encode';
import { Pool } from '../gif/pool';
import type { SourceImage } from '../store/ui';
import { Cancelled } from './ffmpeg';
import { bytes as text, join, le32, riffChunks, type Bytes } from './metadata';

/** Browsers show frames without a time for this long. */
const DEFAULT_FRAME_MS = 100;

export interface Movement {
  frames: number;
  /** How long one round lasts. */
  ms: number;
}

/** A moving picture opened for reading; null when it stands still or this browser cannot take it apart. */
export async function openAnimation(file: Blob, type: string) {
  if (typeof ImageDecoder === 'undefined' || !(await ImageDecoder.isTypeSupported(type))) return null;
  const decoder = new ImageDecoder({ data: await file.arrayBuffer(), type });
  try {
    // The tracks are only known after both, in this order.
    await decoder.tracks.ready;
    await decoder.completed;
    const track = decoder.tracks.selectedTrack;
    if (!track || track.frameCount < 2) {
      decoder.close();
      return null;
    }
    return {
      frames: track.frameCount,
      /** Rounds after the first one; Infinity = forever. */
      repeats: track.repetitionCount,
      /** Gives frame i to `use` and returns its time in ms. */
      async read(i: number, use?: (frame: VideoFrame) => void): Promise<number> {
        const { image } = await decoder.decode({ frameIndex: i });
        use?.(image);
        const own = (image.duration ?? 0) / 1000;
        image.close();
        return own > 10 ? own : DEFAULT_FRAME_MS;
      },
      close: () => decoder.close(),
    };
  } catch (err) {
    decoder.close();
    throw err;
  }
}
type Opened = NonNullable<Awaited<ReturnType<typeof openAnimation>>>;

/** What a finished file really holds. */
export async function readMovement(file: Blob, type: string): Promise<Movement | null> {
  const opened = await openAnimation(file, type).catch(() => null);
  if (!opened) return null;
  try {
    let ms = 0;
    for (let i = 0; i < opened.frames; i++) ms += await opened.read(i);
    return { frames: opened.frames, ms };
  } finally {
    opened.close();
  }
}

export interface MoveOptions {
  width: number;
  height: number;
  /** Colour under transparent areas, or null to keep them. */
  fill: string | null;
  /** 1..100. */
  quality: number;
  lossless: boolean;
  /** Changes a frame of the original size into one of width × height; without it frames are only resized. */
  make?: (frame: ImageData) => Promise<Img>;
  /** Frames in work at the same time. */
  atOnce?: number;
}

/** Frames on their way into a file. */
export interface Film {
  frames: number;
  /** Rounds after the first one; Infinity = forever. */
  repeats: number;
  /** Time of frame i in ms. */
  time: (i: number) => number | Promise<number>;
  /** Finished frame i. Frames are asked for in their order, but several at a time. */
  read: (i: number) => Promise<{ img: Img; ms: number }>;
}

/** Reads frame i, already changed, and its time. */
export function frameReader(from: Opened, source: SourceImage, o: MoveOptions) {
  const paint = painter(o.make ? { width: source.width, height: source.height, fill: o.fill } : o);
  return async (i: number): Promise<{ img: Img; ms: number }> => {
    let img!: ImageData;
    const ms = await from.read(i, (f) => (img = paint(f)));
    return { img: o.make ? await o.make(img) : img, ms };
  };
}

function painter({ width, height, fill }: Pick<MoveOptions, 'width' | 'height' | 'fill'>) {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const x = c.getContext('2d', { willReadFrequently: true });
  if (!x) throw new Error('memory');
  x.imageSmoothingQuality = 'high';
  return (frame: VideoFrame): ImageData => {
    x.clearRect(0, 0, width, height);
    if (fill) {
      x.fillStyle = fill;
      x.fillRect(0, 0, width, height);
    }
    x.drawImage(frame, 0, 0, width, height);
    return x.getImageData(0, 0, width, height);
  };
}

/** The rectangle that differs from the frame before; its corner is even, as WebP demands. */
function changedArea(a: Img | null, b: Img): [x: number, y: number, w: number, h: number] {
  const { width, height } = b;
  if (!a) return [0, 0, width, height];
  const p = new Uint32Array(a.data.buffer);
  const q = new Uint32Array(b.data.buffer);
  let [x0, y0, x1, y1] = [width, height, -1, -1];
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i++) {
      if (p[i] === q[i]) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      y1 = y;
    }
  }
  if (x1 < 0) return [0, 0, 1, 1];
  x0 &= ~1;
  y0 &= ~1;
  return [x0, y0, x1 - x0 + 1, y1 - y0 + 1];
}

const le24 = (v: number) => [v & 255, (v >> 8) & 255, (v >> 16) & 255];
const riff = (type: string, ...data: Uint8Array[]) => {
  const size = data.reduce((n, d) => n + d.length, 0);
  return join(text(type), le32(size), ...data, new Uint8Array(size & 1));
};

/** null = this browser cannot write WebP. */
async function toWebp(film: Film, o: MoveOptions, signal: AbortSignal, progress: (v: number) => void): Promise<Bytes | null> {
  const part = document.createElement('canvas');
  const parts: Bytes[] = [];
  const coming: ReturnType<Film['read']>[] = [];
  let asked = 0;
  let before: Img | null = null;
  let alpha = false;
  for (let i = 0; i < film.frames; i++) {
    while (asked < film.frames && coming.length < (o.atOnce ?? 1)) {
      const next = film.read(asked++);
      // A failure is thrown below, when the turn of this frame comes.
      next.catch(() => {});
      coming.push(next);
    }
    const { img: now, ms } = await coming.shift()!;
    if (signal.aborted) throw new Cancelled();
    const [x, y, w, h] = changedArea(before, now);
    before = now;
    part.width = w;
    part.height = h;
    part.getContext('2d')!.putImageData(toImageData(now), -x, -y);
    const blob = await new Promise<Blob | null>((done) =>
      part.toBlob(done, 'image/webp', o.lossless ? 1 : Math.min(0.99, o.quality / 100)),
    );
    if (!blob) throw new Error('memory');
    if (blob.type !== 'image/webp') return null;
    const file = new Uint8Array(await blob.arrayBuffer());
    const picture = [...riffChunks(file)].filter((c) => ['ALPH', 'VP8 ', 'VP8L'].includes(c.type));
    if (o.lossless && !picture.some((c) => c.type === 'VP8L')) return null;
    alpha ||= picture.some((c) => c.type !== 'VP8 ');
    // 2: the rectangle takes the place of what was there; the rest of the picture stays.
    const place = new Uint8Array([...le24(x / 2), ...le24(y / 2), ...le24(w - 1), ...le24(h - 1), ...le24(Math.round(ms)), 2]);
    parts.push(riff('ANMF', place, ...picture.map((c) => riff(c.type, file.subarray(c.start + 8, c.start + 8 + c.size)))));
    progress((i + 1) / film.frames);
  }
  const rounds = Number.isFinite(film.repeats) ? Math.min(65535, film.repeats + 1) : 0;
  return riff(
    'RIFF',
    text('WEBP'),
    riff('VP8X', new Uint8Array([alpha ? 0x12 : 2, 0, 0, 0, ...le24(o.width - 1), ...le24(o.height - 1)])),
    riff('ANIM', new Uint8Array([0, 0, 0, 0, rounds & 255, rounds >> 8])),
    ...parts,
  );
}

async function toGif(film: Film, o: MoveOptions, signal: AbortSignal, progress: (v: number) => void): Promise<Bytes> {
  const times: number[] = [];
  for (let i = 0; i < film.frames; i++) times.push(await film.time(i));
  // Hundredths of a second whose running total follows the original.
  let ms = 0;
  let spent = 0;
  const delays = times.map((v) => {
    ms += v;
    const delay = Math.max(2, Math.round(ms / 10) - spent);
    spent += delay;
    return delay;
  });
  const matte = o.fill ? hexToRgb(o.fill) : null;
  const parts = new Array<Uint8Array<ArrayBuffer>>(film.frames);
  const pool = new Pool();
  const stop = () => pool.close();
  signal.addEventListener('abort', stop);
  let done = 0;
  try {
    await pool.each(
      delays.map((_, i) => i),
      'gif',
      async (i) => {
        const { img: base } = await film.read(i);
        return { base, layers: [], seed: 0, t: 0, options: { quality: 100, matte }, delay: delays[i], palette: null };
      },
      (i, { bytes }) => {
        parts[i] = bytes;
        progress(++done / film.frames);
      },
      { live: () => !signal.aborted, most: o.atOnce },
    );
  } finally {
    signal.removeEventListener('abort', stop);
    pool.close();
  }
  if (signal.aborted) throw new Cancelled();
  const loop = film.repeats !== 0;
  return join(gifHeader(o.width, o.height, { loop, loopCount: Number.isFinite(film.repeats) ? film.repeats : 0 }), ...parts, GIF_TRAILER);
}

/** null when this browser cannot write the format. */
export const writeAnimation = (
  film: Film,
  format: 'webp' | 'gif',
  options: MoveOptions,
  signal: AbortSignal,
  progress: (v: number) => void,
): Promise<Bytes | null> => (format === 'webp' ? toWebp : toGif)(film, options, signal, progress);

/** Every frame with its own time and the same number of rounds; null when this browser cannot do it. */
export async function convertAnimation(
  source: SourceImage,
  format: 'webp' | 'gif',
  options: MoveOptions,
  signal: AbortSignal,
  progress: (v: number) => void,
): Promise<Bytes | null> {
  const from = await openAnimation(source.original, `image/${source.format}`);
  if (!from) return null;
  try {
    const { frames, repeats, read: time } = from;
    const film: Film = { frames, repeats, time: (i) => time(i), read: frameReader(from, source, options) };
    return await writeAnimation(film, format, options, signal, progress);
  } finally {
    from.close();
  }
}
