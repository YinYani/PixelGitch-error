import type { Img } from '../effects/types';

/** Same picture with other pixels. ImageData has no own fields, so `{ ...img }` would lose the size. */
export const withPixels = (img: Img, data: Uint8ClampedArray): Img => ({
  width: img.width,
  height: img.height,
  data,
  colorSpace: img.colorSpace,
});

const LOBES = 3;
const lanczos = (x: number) => {
  if (x === 0) return 1;
  if (Math.abs(x) >= LOBES) return 0;
  const p = Math.PI * x;
  return (LOBES * Math.sin(p) * Math.sin(p / LOBES)) / (p * p);
};

/** Source pixels and weights for every target pixel along one axis. */
function weights(from: number, to: number): { start: Int32Array; count: number; w: Float32Array } {
  const ratio = from / to;
  // When shrinking, the filter widens so that every source pixel counts.
  const spread = Math.max(1, ratio);
  const count = Math.min(from, Math.ceil(LOBES * spread) * 2 + 1);
  const start = new Int32Array(to);
  const w = new Float32Array(to * count);
  for (let i = 0; i < to; i++) {
    const center = (i + 0.5) * ratio - 0.5;
    const first = Math.min(from - count, Math.max(0, Math.ceil(center - LOBES * spread)));
    start[i] = first;
    let sum = 0;
    for (let k = 0; k < count; k++) sum += w[i * count + k] = lanczos((first + k - center) / spread);
    for (let k = 0; k < count; k++) w[i * count + k] /= sum;
  }
  return { start, count, w };
}

/** Lanczos resize. Colours are weighted by alpha, so transparent edges get no fringe. */
export function resample(src: Img, width: number, height: number, progress: (v: number) => void = () => {}): Img {
  if (width === src.width && height === src.height) return withPixels(src, new Uint8ClampedArray(src.data));
  const s = src.data;
  const h = weights(src.width, width);
  const mid = new Float32Array(width * src.height * 4);
  for (let y = 0; y < src.height; y++) {
    for (let x = 0; x < width; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let k = 0, i = (y * src.width + h.start[x]) * 4, j = x * h.count; k < h.count; k++, i += 4, j++) {
        const wa = h.w[j] * s[i + 3];
        r += s[i] * wa;
        g += s[i + 1] * wa;
        b += s[i + 2] * wa;
        a += wa;
      }
      const o = (y * width + x) * 4;
      mid[o] = r;
      mid[o + 1] = g;
      mid[o + 2] = b;
      mid[o + 3] = a;
    }
    if (y % 64 === 0) progress((y / src.height) * 0.5);
  }
  const v = weights(src.height, height);
  const data = new Uint8ClampedArray(width * height * 4);
  const row = new Float32Array(width * 4);
  for (let y = 0; y < height; y++) {
    row.fill(0);
    for (let k = 0; k < v.count; k++) {
      const w = v.w[y * v.count + k];
      if (!w) continue;
      const from = (v.start[y] + k) * width * 4;
      for (let i = 0; i < row.length; i++) row[i] += mid[from + i] * w;
    }
    for (let i = 0, o = y * width * 4; i < row.length; i += 4, o += 4) {
      const a = row[i + 3];
      if (a <= 0) continue;
      data[o] = row[i] / a;
      data[o + 1] = row[i + 1] / a;
      data[o + 2] = row[i + 2] / a;
      data[o + 3] = a;
    }
    if (y % 64 === 0) progress(0.5 + (y / height) * 0.5);
  }
  return { width, height, data, colorSpace: src.colorSpace };
}
