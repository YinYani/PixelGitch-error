/** Draws the point (x, y), counted in pixels of the whole picture, into rgb (0..255, fractions welcome). */
export type Shader = (x: number, y: number, rgb: Float64Array) => void;

/** Colour difference to a neighbour, summed over the channels, that needs more samples. */
const EDGE = 26;
/** Difference between the first samples of one pixel that needs even more. */
const STRONG = 110;

/** Offsets from the middle of a pixel: four on a turned grid, then eight between them. */
const NEAR = [-0.125, -0.375, 0.375, -0.125, 0.125, 0.375, -0.375, 0.125];
const FAR = [
  -0.4375, -0.3125, 0.1875, -0.4375, -0.1875, -0.0625, 0.3125, -0.25, 0.0625, 0.1875, 0.4375, 0.25, -0.3125, 0.4375, -0.0625, 0.3125,
];

/** Even noise in [-0.5, 0.5), the same for a pixel however the picture is cut into bands. */
function pixelNoise(x: number, y: number, channel: number): number {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(channel, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = Math.imul(h ^ (h >>> 16), 2246822519);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296 - 0.5;
}

interface Finish {
  /** At most 5 samples per pixel: for the many frames of an animation. */
  quick?: boolean;
  /** Hides the steps of 8-bit colour in soft gradients. */
  dither?: boolean;
  /** Added to a finished pixel, so that averaging does not wash it out. */
  grain?: (x: number, y: number, rgb: Float64Array) => void;
}

/**
 * Rows y0..y1 of a picture. Every pixel starts with one sample; those that differ
 * from a neighbour get 4 more, and restless ones 12, so flat places stay cheap.
 */
export function renderSmooth(
  shade: Shader,
  width: number,
  y0: number,
  y1: number,
  { dither, grain, quick }: Finish = {},
): Uint8ClampedArray<ArrayBuffer> {
  const rows = y1 - y0;
  const rgb = new Float64Array(3);
  // One more pixel on every side for the comparison.
  const stride = (width + 2) * 3;
  const raw = new Float32Array(stride * (rows + 2));
  for (let j = 0, o = 0; j < rows + 2; j++) {
    for (let i = 0; i < width + 2; i++, o += 3) {
      shade(i - 0.5, y0 + j - 0.5, rgb);
      raw[o] = rgb[0];
      raw[o + 1] = rgb[1];
      raw[o + 2] = rgb[2];
    }
  }
  const differs = (a: number, b: number) =>
    Math.abs(raw[a] - raw[b]) + Math.abs(raw[a + 1] - raw[b + 1]) + Math.abs(raw[a + 2] - raw[b + 2]) > EDGE;
  const out = new Uint8ClampedArray(width * rows * 4);
  for (let j = 0, o = 0; j < rows; j++) {
    const y = y0 + j;
    for (let x = 0; x < width; x++, o += 4) {
      const a = (j + 1) * stride + (x + 1) * 3;
      let r = raw[a],
        g = raw[a + 1],
        b = raw[a + 2];
      if (differs(a, a + 3) || differs(a, a + stride) || differs(a, a - 3) || differs(a, a - stride)) {
        const r0 = r,
          g0 = g,
          b0 = b;
        let spread = 0;
        let n = 1;
        const add = (at: readonly number[]) => {
          for (let k = 0; k < at.length; k += 2, n++) {
            shade(x + 0.5 + at[k], y + 0.5 + at[k + 1], rgb);
            r += rgb[0];
            g += rgb[1];
            b += rgb[2];
            spread = Math.max(spread, Math.abs(rgb[0] - r0) + Math.abs(rgb[1] - g0) + Math.abs(rgb[2] - b0));
          }
        };
        add(NEAR);
        if (spread > STRONG && !quick) add(FAR);
        r /= n;
        g /= n;
        b /= n;
      }
      if (grain) {
        rgb[0] = r;
        rgb[1] = g;
        rgb[2] = b;
        grain(x, y, rgb);
        r = rgb[0];
        g = rgb[1];
        b = rgb[2];
      }
      out[o] = dither ? r + pixelNoise(x, y, 0) : r;
      out[o + 1] = dither ? g + pixelNoise(x, y, 1) : g;
      out[o + 2] = dither ? b + pixelNoise(x, y, 2) : b;
      out[o + 3] = 255;
    }
  }
  return out;
}
