import type { Img } from '../effects/types';

/**
 * Image Analysis stage. Builds resolution-independent statistics on a fixed
 * 64×64 relative grid: luminance, local detail range, edge energy, chroma and
 * global contrast/colourfulness. Results are cached per immutable Img object.
 */

export const ANALYSIS_G = 64;
const SAMPLES = 4;

interface ImageAnalysis {
  grid: number;
  lum: Float32Array; // mean luminance 0..1 per cell
  detail: Float32Array; // local luma range 0..1
  edge: Float32Array; // mean deviation from cell mean, 0..1
  chroma: Float32Array; // colourfulness 0..1
  meanLum: number; // 0..1
  contrast: number; // 0..1
  detailMean: number; // 0..1
  colorfulness: number; // 0..1
}

const cache = new WeakMap<Img, ImageAnalysis>();

/** Returns cached analysis for `img` (computed once per image object). */
export function analyzeImage(img: Img): ImageAnalysis {
  const hit = cache.get(img);
  if (hit) return hit;

  const G = ANALYSIS_G;
  const N = G * G;
  const lum = new Float32Array(N);
  const detail = new Float32Array(N);
  const edge = new Float32Array(N);
  const chroma = new Float32Array(N);
  const { width: w, height: h, data } = img;

  let sumLum = 0;
  let sumLumSq = 0;
  let sumDetail = 0;
  let sumChroma = 0;

  for (let gy = 0; gy < G; gy++) {
    for (let gx = 0; gx < G; gx++) {
      let lSum = 0;
      let lMin = 1;
      let lMax = 0;
      let cSum = 0;
      let lSq = 0;
      for (let sy = 0; sy < SAMPLES; sy++) {
        const y = Math.min(h - 1, Math.floor(((gy + (sy + 0.5) / SAMPLES) / G) * h));
        for (let sx = 0; sx < SAMPLES; sx++) {
          const x = Math.min(w - 1, Math.floor(((gx + (sx + 0.5) / SAMPLES) / G) * w));
          const i = (y * w + x) * 4;
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const l = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
          if (l < lMin) lMin = l;
          if (l > lMax) lMax = l;
          lSum += l;
          lSq += l * l;
          const mx = r > g ? (r > b ? r : b) : g > b ? g : b;
          const mn = r < g ? (r < b ? r : b) : g < b ? g : b;
          cSum += (mx - mn) / 255;
        }
      }
      const n = SAMPLES * SAMPLES;
      const mean = lSum / n;
      const range = lMax - lMin;
      const variance = Math.max(0, lSq / n - mean * mean);
      const idx = gy * G + gx;
      lum[idx] = mean;
      detail[idx] = range;
      edge[idx] = Math.min(1, Math.sqrt(variance) * 2.2);
      chroma[idx] = cSum / n;
      sumLum += mean;
      sumLumSq += mean * mean;
      sumDetail += range;
      sumChroma += cSum / n;
    }
  }

  const meanCell = sumLum / N;
  const contrast = Math.min(1, Math.sqrt(Math.max(0, sumLumSq / N - meanCell * meanCell)) * 2.4);
  const detailMean = sumDetail / N;
  const colorfulness = sumChroma / N;

  const analysis: ImageAnalysis = {
    grid: G,
    lum,
    detail,
    edge,
    chroma,
    meanLum: meanCell,
    contrast,
    detailMean,
    colorfulness,
  };
  cache.set(img, analysis);
  return analysis;
}
