import type { Img } from '../effects/types';
import type { RGB, Rng } from './glitchRng';
import { hslToRgb } from './glitchRng';

/** The main project's black → violet → pink → lavender → pale identity palette. */
const IDENTITY_PALETTE: RGB[] = [
  [10, 6, 16],
  [52, 26, 84],
  [126, 66, 140],
  [206, 110, 158],
  [201, 182, 228],
  [248, 238, 250],
];

const lumOf = (c: RGB) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];

/** Linearly samples a palette at t in [0, 1]. */
function samplePalette(palette: RGB[], t: number): RGB {
  const clamped = t < 0 ? 0 : t > 1 ? 1 : t;
  const len = palette.length;
  if (len === 1) return [palette[0][0], palette[0][1], palette[0][2]];
  const scaled = clamped * (len - 1);
  const idx = Math.min(len - 2, Math.floor(scaled));
  const f = scaled - idx;
  const a = palette[idx];
  const b = palette[idx + 1];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

/** Precomputes a 256-step RGB lookup table from a palette. */
function createPaletteLut(palette: RGB[]): Uint8Array {
  const lut = new Uint8Array(256 * 3);
  for (let i = 0; i < 256; i++) {
    const [r, g, b] = samplePalette(palette, i / 255);
    const p = i * 3;
    lut[p] = r < 0 ? 0 : r > 255 ? 255 : Math.round(r);
    lut[p + 1] = g < 0 ? 0 : g > 255 ? 255 : Math.round(g);
    lut[p + 2] = b < 0 ? 0 : b > 255 ? 255 : Math.round(b);
  }
  return lut;
}

let identityLut: Uint8Array | null = null;
/** Shared cached LUT for the project identity palette. */
export function identityPaletteLut(): Uint8Array {
  if (!identityLut) identityLut = createPaletteLut(IDENTITY_PALETTE);
  return identityLut;
}

/**
 * Seeded 4-colour cohesive palette, dark → light (six hue schemes).
 */
export function generateSeededPalette(rng: Rng): RGB[] {
  const baseHue = rng.range(0, 360);
  const scheme = rng.pick(['analogous', 'split-comp', 'cyber-dusk', 'sunset', 'deep-mono', 'triadic-soft'] as const);

  let hues: number[];
  if (scheme === 'analogous') {
    hues = [baseHue - 30, baseHue - 10, baseHue + 18, baseHue + 42];
  } else if (scheme === 'split-comp') {
    hues = [baseHue, baseHue + 20, baseHue + 155, baseHue + 200];
  } else if (scheme === 'cyber-dusk') {
    hues = [baseHue, baseHue + 35, baseHue + 125, baseHue + 165];
  } else if (scheme === 'sunset') {
    const start = rng.range(220, 310);
    hues = [start, start + 45, start + 95, start + 135];
  } else if (scheme === 'deep-mono') {
    hues = [baseHue - 8, baseHue, baseHue + 8, baseHue + 16];
  } else {
    hues = [baseHue, baseHue + 115, baseHue + 230, baseHue + 25];
  }

  const satBase = rng.range(0.38, 0.78);
  const lights = [rng.range(0.11, 0.22), rng.range(0.28, 0.42), rng.range(0.48, 0.64), rng.range(0.7, 0.84)];

  return hues.map((h, i) => hslToRgb(h, Math.min(0.88, satBase + (i % 2 === 0 ? 0.05 : -0.06)), lights[i]));
}

/**
 * Deterministic k-means palette extraction from thumbnail
 * (generalised from 4 to k colours, dark → light).
 */
function extractPaletteFromPixels(pixels: RGB[], k = 4): RGB[] {
  const K = Math.max(2, Math.min(8, Math.round(k)));
  if (pixels.length === 0) {
    return [
      [20, 24, 40],
      [60, 80, 120],
      [160, 110, 130],
      [220, 200, 190],
    ];
  }

  const centroids: RGB[] = [];
  for (let i = 0; i < K; i++) {
    const idx = Math.floor((i / (K - 1 || 1)) * (pixels.length - 1));
    const c = pixels[idx];
    centroids.push([c[0], c[1], c[2]]);
  }

  const sums = new Float64Array(K * 4);
  for (let iter = 0; iter < 6; iter++) {
    sums.fill(0);
    for (const p of pixels) {
      let best = 0;
      let bestDist = Infinity;
      for (let c = 0; c < K; c++) {
        const dr = p[0] - centroids[c][0];
        const dg = p[1] - centroids[c][1];
        const db = p[2] - centroids[c][2];
        const d = dr * dr + dg * dg + db * db;
        if (d < bestDist) {
          bestDist = d;
          best = c;
        }
      }
      sums[best * 4] += p[0];
      sums[best * 4 + 1] += p[1];
      sums[best * 4 + 2] += p[2];
      sums[best * 4 + 3] += 1;
    }
    for (let c = 0; c < K; c++) {
      const n = sums[c * 4 + 3];
      if (n > 0) {
        centroids[c] = [Math.round(sums[c * 4] / n), Math.round(sums[c * 4 + 1] / n), Math.round(sums[c * 4 + 2] / n)];
      }
    }
  }

  return centroids.sort((a, b) => lumOf(a) - lumOf(b));
}

/**
 * Extracts a palette from a fixed 64×64 relative sampling grid (same colours at
 * preview and export resolution).
 */
export function extractImagePalette(src: Img, k = 4): RGB[] {
  const G = 64;
  const pixels: RGB[] = [];
  const { width: w, height: h, data } = src;
  for (let gy = 0; gy < G; gy++) {
    const y = Math.min(h - 1, Math.floor(((gy + 0.5) / G) * h));
    for (let gx = 0; gx < G; gx++) {
      const x = Math.min(w - 1, Math.floor(((gx + 0.5) / G) * w));
      const i = (y * w + x) * 4;
      pixels.push([data[i], data[i + 1], data[i + 2]]);
    }
  }
  return extractPaletteFromPixels(pixels, k);
}
