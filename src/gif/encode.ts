import type { Img } from '../effects/types';

/** GIF89a encoder: median-cut palettes, optional ordered dithering, LZW, looping. */

export interface GifOptions {
  /** Delay of every frame in milliseconds (GIF stores centiseconds). */
  delayMs: number;
  /** 0..100: palette size, per-frame palettes and dithering. */
  quality: number;
  loop: boolean;
  /** Number of repeats when looping; 0 = forever. */
  loopCount: number;
  /** Colour under semi-transparent pixels; null keeps 1-bit transparency. */
  matte: [number, number, number] | null;
}

type RGB = [number, number, number];

const key15 = (r: number, g: number, b: number) => ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);

/** Opaque pixels over the matte, or alpha thresholded to GIF's on/off transparency. */
function prepare(img: Img, matte: GifOptions['matte']): { rgb: Uint8ClampedArray; clear: Uint8Array | null } {
  const n = img.width * img.height;
  const rgb = new Uint8ClampedArray(n * 3);
  let clear: Uint8Array | null = null;
  const s = img.data;
  for (let p = 0; p < n; p++) {
    const i = p * 4;
    const a = s[i + 3];
    if (!matte && a < 128) {
      (clear ??= new Uint8Array(n))[p] = 1;
      continue;
    }
    const k = matte ? a / 255 : 1;
    for (let c = 0; c < 3; c++) rgb[p * 3 + c] = matte ? s[i + c] * k + matte[c] * (1 - k) : s[i + c];
  }
  return { rgb, clear };
}

/** Weighted median cut over a 15-bit colour histogram. */
function buildPalette(histogram: Uint32Array, sums: Float64Array, size: number): RGB[] {
  const used: number[] = [];
  for (let k = 0; k < histogram.length; k++) if (histogram[k]) used.push(k);
  if (!used.length) return [[0, 0, 0]];
  const channel = (k: number, c: number) => (k >> (10 - c * 5)) & 31;
  const describe = (keys: number[]) => {
    let weight = 0;
    let best = 0;
    let range = -1;
    for (const k of keys) weight += histogram[k];
    for (let c = 0; c < 3; c++) {
      let lo = 31;
      let hi = 0;
      for (const k of keys) {
        const v = channel(k, c);
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      if (hi - lo > range) {
        range = hi - lo;
        best = c;
      }
    }
    return { keys, channel: best, score: keys.length > 1 ? (range + 1) * Math.sqrt(weight) : 0, weight };
  };
  const boxes = [describe(used)];
  while (boxes.length < size) {
    let pick = -1;
    for (let i = 0; i < boxes.length; i++) if (boxes[i].score > 0 && (pick < 0 || boxes[i].score > boxes[pick].score)) pick = i;
    if (pick < 0) break;
    const box = boxes[pick];
    const sorted = box.keys.sort((a, b) => channel(a, box.channel) - channel(b, box.channel));
    let half = 0;
    let cut = 0;
    while (cut < sorted.length - 1 && half + histogram[sorted[cut]] <= box.weight / 2) half += histogram[sorted[cut++]];
    cut = Math.max(1, cut);
    boxes.splice(pick, 1, describe(sorted.slice(0, cut)), describe(sorted.slice(cut)));
  }
  return boxes.map(({ keys, weight }) => {
    const out: RGB = [0, 0, 0];
    for (const k of keys) for (let c = 0; c < 3; c++) out[c] += sums[k * 3 + c];
    return out.map((v) => Math.round(v / weight)) as RGB;
  });
}

const createHistogram = () => ({ count: new Uint32Array(1 << 15), sums: new Float64Array(3 << 15) });

function count(h: ReturnType<typeof createHistogram>, rgb: Uint8ClampedArray, clear: Uint8Array | null, step: number) {
  for (let p = 0; p < rgb.length / 3; p += step) {
    if (clear?.[p]) continue;
    const r = rgb[p * 3];
    const g = rgb[p * 3 + 1];
    const b = rgb[p * 3 + 2];
    const k = key15(r, g, b);
    h.count[k]++;
    h.sums[k * 3] += r;
    h.sums[k * 3 + 1] += g;
    h.sums[k * 3 + 2] += b;
  }
}

const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

function indexFrame(
  rgb: Uint8ClampedArray,
  clear: Uint8Array | null,
  width: number,
  palette: RGB[],
  lookup: Int16Array,
  dither: number,
): Uint8Array {
  const n = rgb.length / 3;
  const out = new Uint8Array(n);
  for (let p = 0; p < n; p++) {
    // Index 0 is reserved for transparency.
    if (clear?.[p]) continue;
    const t = dither ? ((BAYER4[((Math.floor(p / width) & 3) << 2) | ((p % width) & 3)] + 0.5) / 16 - 0.5) * dither : 0;
    const r = Math.min(255, Math.max(0, rgb[p * 3] + t));
    const g = Math.min(255, Math.max(0, rgb[p * 3 + 1] + t));
    const b = Math.min(255, Math.max(0, rgb[p * 3 + 2] + t));
    const k = key15(r, g, b);
    let best = lookup[k];
    if (best < 0) {
      let distance = Infinity;
      for (let i = 0; i < palette.length; i++) {
        const c = palette[i];
        const d = 2 * (c[0] - r) ** 2 + 4 * (c[1] - g) ** 2 + 3 * (c[2] - b) ** 2;
        if (d < distance) {
          distance = d;
          best = i;
        }
      }
      lookup[k] = best;
    }
    out[p] = best + 1;
  }
  return out;
}

class Bytes {
  private buf = new Uint8Array(1 << 16);
  length = 0;
  push(...values: number[]): void {
    this.reserve(values.length);
    for (const v of values) this.buf[this.length++] = v;
  }
  u16(v: number): void {
    this.push(v & 255, (v >> 8) & 255);
  }
  ascii(text: string): void {
    for (const ch of text) this.push(ch.charCodeAt(0));
  }
  append(data: Uint8Array): void {
    this.reserve(data.length);
    this.buf.set(data, this.length);
    this.length += data.length;
  }
  done(): Uint8Array<ArrayBuffer> {
    return this.buf.slice(0, this.length);
  }
  private reserve(n: number): void {
    if (this.length + n <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.length + n) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.buf.subarray(0, this.length));
    this.buf = next;
  }
}

/** Variable-width LZW with 8-bit symbols, written as GIF sub-blocks. */
function lzw(indices: Uint8Array, out: Bytes): void {
  const CLEAR = 256;
  const END = 257;
  const data = new Bytes();
  const dictionary = new Map<number, number>();
  let width = 9;
  let next = END + 1;
  let buffer = 0;
  let bits = 0;
  const emit = (code: number) => {
    buffer |= code << bits;
    bits += width;
    while (bits >= 8) {
      data.push(buffer & 255);
      buffer >>>= 8;
      bits -= 8;
    }
  };
  emit(CLEAR);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const symbol = indices[i];
    const key = (prefix << 8) | symbol;
    const code = dictionary.get(key);
    if (code !== undefined) {
      prefix = code;
      continue;
    }
    emit(prefix);
    if (next < 4096) {
      if (next === 1 << width) width++;
      dictionary.set(key, next++);
    } else {
      emit(CLEAR);
      dictionary.clear();
      width = 9;
      next = END + 1;
    }
    prefix = symbol;
  }
  emit(prefix);
  // The decoder adds one more entry for this code, which may widen the end marker.
  if (next === 1 << width && width < 12) width++;
  emit(END);
  if (bits > 0) data.push(buffer & 255);

  const bytes = data.done();
  out.push(8);
  for (let i = 0; i < bytes.length; i += 255) {
    const block = bytes.subarray(i, i + 255);
    out.push(block.length);
    out.append(block);
  }
  out.push(0);
}

function writePalette(out: Bytes, palette: RGB[]): void {
  out.push(0, 0, 0);
  for (let i = 0; i < 255; i++) out.push(...(palette[i] ?? [0, 0, 0]));
}

/** Frame delays in centiseconds whose running total follows the exact timing. */
function frameDelays(count: number, delayMs: number): number[] {
  return Array.from({ length: count }, (_, i) => Math.max(2, Math.round(((i + 1) * delayMs) / 10) - Math.round((i * delayMs) / 10)));
}

export function encodeGif(
  frames: readonly Img[],
  options: GifOptions,
  onFrame: (done: number) => void = () => {},
): Uint8Array<ArrayBuffer> {
  if (!frames.length) throw new Error('No frames to encode');
  const { width, height } = frames[0];
  const colors = Math.max(16, Math.min(255, Math.round(32 + (options.quality / 100) * 223)));
  const local = options.quality >= 50;
  const dither = options.quality >= 60 ? 12 : 0;

  let shared: { palette: RGB[]; lookup: Int16Array } | null = null;
  if (!local) {
    const h = createHistogram();
    const step = Math.max(1, Math.round(frames.length / 4));
    for (const frame of frames) {
      const { rgb, clear } = prepare(frame, options.matte);
      count(h, rgb, clear, step);
    }
    shared = { palette: buildPalette(h.count, h.sums, colors), lookup: new Int16Array(1 << 15).fill(-1) };
  }

  const out = new Bytes();
  out.ascii('GIF89a');
  out.u16(width);
  out.u16(height);
  out.push(0x70, 0, 0);
  if (options.loop) {
    out.push(0x21, 0xff, 11);
    out.ascii('NETSCAPE2.0');
    out.push(3, 1);
    out.u16(Math.max(0, Math.min(65535, Math.round(options.loopCount))));
    out.push(0);
  }
  const delays = frameDelays(frames.length, options.delayMs);
  frames.forEach((frame, index) => {
    if (frame.width !== width || frame.height !== height) throw new Error('Frame size mismatch');
    const { rgb, clear } = prepare(frame, options.matte);
    let table = shared;
    if (!table) {
      const h = createHistogram();
      count(h, rgb, clear, 1);
      table = { palette: buildPalette(h.count, h.sums, colors), lookup: new Int16Array(1 << 15).fill(-1) };
    }
    const indices = indexFrame(rgb, clear, width, table.palette, table.lookup, dither);
    // Graphic control: restore to background between frames, index 0 transparent.
    out.push(0x21, 0xf9, 4, (2 << 2) | (options.matte ? 0 : 1));
    out.u16(delays[index]);
    out.push(0, 0);
    out.push(0x2c);
    out.u16(0);
    out.u16(0);
    out.u16(width);
    out.u16(height);
    out.push(0x87);
    writePalette(out, table.palette);
    lzw(indices, out);
    onFrame(index + 1);
  });
  out.push(0x3b);
  return out.done();
}
