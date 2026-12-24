import type { Img } from '../effects/types';

/**
 * Mipmap / pyramid analysis for large images.
 *
 * Builds a capped-resolution base luminance plane (deterministic 2×2 box
 * sampling) and halves it repeatedly down to ~16 px. Every level stores global
 * contrast, edge energy, detail density and an 8×8 map of local luminance mean
 * and range, giving adaptive effect logic multi-scale information without
 * allocating full-resolution float buffers.
 */

interface PyramidLevel {
  width: number;
  height: number;
  /** Luminance 0..1. */
  lum: Float32Array;
  /** Standard deviation of luminance. */
  contrast: number;
  /** Mean gradient magnitude (local edges), 0..1. */
  edge: number;
  /** Fraction of pixels whose gradient exceeds 0.08 (detail density). */
  detailDensity: number;
  meanLum: number;
  /** Per 8×8 cell: [mean, range] interleaved. */
  regions: Float32Array;
}

interface ImagePyramid {
  levels: PyramidLevel[];
  /** 16×16 colour region map from the base level: [saturation, hueCos, hueSin]. */
  colorRegions: Float32Array;
  meanLum: number;
  contrast: number;
  detailDensity: number;
  colorfulness: number;
  /** Multi-scale balance: coarse contrast relative to fine contrast (0..1). */
  scaleBalance: number;
  bytes: number;
  /** True when the source was subsampled to fit the memory budget. */
  subsampled: boolean;
  sourceWidth: number;
  sourceHeight: number;
}

const PYRAMID_MAX_BASE_PIXELS = 1_000_000;
const PYRAMID_MIN_SIDE = 12;
const PYRAMID_MAX_LEVELS = 8;

const cache = new WeakMap<Img, ImagePyramid>();

function computeLevel(lum: Float32Array, width: number, height: number): PyramidLevel {
  const n = width * height;
  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    const v = lum[i];
    sum += v;
    sumSq += v * v;
  }
  const mean = n > 0 ? sum / n : 0;
  const contrast = Math.min(1, Math.sqrt(Math.max(0, sumSq / Math.max(1, n) - mean * mean)) * 2.2);

  // Central-difference gradient (interior only; borders clamp).
  let edgeSum = 0;
  let detailed = 0;
  for (let y = 0; y < height; y++) {
    const y0 = y > 0 ? y - 1 : 0;
    const y1 = y < height - 1 ? y + 1 : height - 1;
    for (let x = 0; x < width; x++) {
      const x0 = x > 0 ? x - 1 : 0;
      const x1 = x < width - 1 ? x + 1 : width - 1;
      const gx = (lum[y * width + x1] - lum[y * width + x0]) * 0.5;
      const gy = (lum[y1 * width + x] - lum[y0 * width + x]) * 0.5;
      const g = Math.min(1, Math.sqrt(gx * gx + gy * gy));
      edgeSum += g;
      if (g > 0.08) detailed++;
    }
  }
  const edge = n > 0 ? Math.min(1, (edgeSum / n) * 4) : 0;
  const detailDensity = n > 0 ? detailed / n : 0;

  const regions = new Float32Array(64 * 2);
  for (let cy = 0; cy < 8; cy++) {
    const yA = Math.floor((cy / 8) * height);
    const yB = Math.max(yA + 1, Math.min(height, Math.ceil(((cy + 1) / 8) * height)));
    for (let cx = 0; cx < 8; cx++) {
      const xA = Math.floor((cx / 8) * width);
      const xB = Math.max(xA + 1, Math.min(width, Math.ceil(((cx + 1) / 8) * width)));
      let rSum = 0;
      let rMin = 1;
      let rMax = 0;
      let cnt = 0;
      for (let y = yA; y < yB; y++) {
        const row = y * width;
        for (let x = xA; x < xB; x++) {
          const v = lum[row + x];
          rSum += v;
          if (v < rMin) rMin = v;
          if (v > rMax) rMax = v;
          cnt++;
        }
      }
      const idx = (cy * 8 + cx) * 2;
      regions[idx] = cnt > 0 ? rSum / cnt : 0;
      regions[idx + 1] = cnt > 0 ? rMax - rMin : 0;
    }
  }

  return { width, height, lum, contrast, edge, detailDensity, meanLum: mean, regions };
}

/** Builds a pyramid from an immutable image (not cached). */
function buildPyramid(img: Img, maxBasePixels = PYRAMID_MAX_BASE_PIXELS): ImagePyramid {
  const sw = Math.max(1, img.width);
  const sh = Math.max(1, img.height);
  const cap = Math.max(256, Math.floor(maxBasePixels));
  const srcScale = Math.min(1, Math.sqrt(cap / (sw * sh)));
  const bw = Math.max(1, Math.round(sw * srcScale));
  const bh = Math.max(1, Math.round(sh * srcScale));
  const subsampled = bw < sw || bh < sh;

  const lum = new Float32Array(bw * bh);
  const colorRegions = new Float32Array(16 * 16 * 3);
  const colorCounts = new Float32Array(16 * 16);
  const data = img.data;
  const xRatio = sw / bw;
  const yRatio = sh / bh;
  let colorSum = 0;

  // Deterministic 2×2 box sampling over the covered source rect.
  for (let y = 0; y < bh; y++) {
    const sy0 = y * yRatio;
    const sy1 = Math.max(sy0 + 1, (y + 1) * yRatio);
    for (let x = 0; x < bw; x++) {
      const sx0 = x * xRatio;
      const sx1 = Math.max(sx0 + 1, (x + 1) * xRatio);
      let lSum = 0;
      let satSum = 0;
      let hueC = 0;
      let hueS = 0;
      let n = 0;
      const yA = Math.min(sh - 1, Math.floor(sy0));
      const yB = Math.max(yA + 1 - 1, Math.min(sh - 1, Math.floor(sy1 - 1e-6)));
      const xA = Math.min(sw - 1, Math.floor(sx0));
      const xB = Math.max(xA, Math.min(sw - 1, Math.floor(sx1 - 1e-6)));
      for (let yy = yA; yy <= yB; yy += yB > yA ? Math.max(1, (yB - yA) >> 1) : 1) {
        for (let xx = xA; xx <= xB; xx += xB > xA ? Math.max(1, (xB - xA) >> 1) : 1) {
          const i = (yy * sw + xx) * 4;
          const r = data[i] / 255;
          const g = data[i + 1] / 255;
          const b = data[i + 2] / 255;
          lSum += 0.299 * r + 0.587 * g + 0.114 * b;
          const mx = r > g ? (r > b ? r : b) : g > b ? g : b;
          const mn = r < g ? (r < b ? r : b) : g < b ? g : b;
          const sat = mx - mn;
          satSum += sat;
          if (sat > 0.04) {
            // Hue angle from the RGB hexcone (cos/sin vector, invariant to wraps).
            let h: number;
            if (mx === r) h = ((g - b) / sat) % 6;
            else if (mx === g) h = (b - r) / sat + 2;
            else h = (r - g) / sat + 4;
            const ang = (h * Math.PI) / 3;
            hueC += Math.cos(ang) * sat;
            hueS += Math.sin(ang) * sat;
          }
          n++;
        }
      }
      lum[y * bw + x] = n > 0 ? lSum / n : 0;
      const cx = Math.min(15, Math.floor((x / bw) * 16));
      const cy = Math.min(15, Math.floor((y / bh) * 16));
      const ci = cy * 16 + cx;
      if (n > 0) {
        const sat = satSum / n;
        colorRegions[ci * 3] += sat;
        colorRegions[ci * 3 + 1] += hueC / n;
        colorRegions[ci * 3 + 2] += hueS / n;
        colorCounts[ci]++;
        colorSum += sat;
      }
    }
  }
  for (let i = 0; i < 256; i++) {
    const c = colorCounts[i];
    if (c > 0) {
      colorRegions[i * 3] /= c;
      colorRegions[i * 3 + 1] /= c;
      colorRegions[i * 3 + 2] /= c;
    }
  }

  const levels: PyramidLevel[] = [];
  let curLum = lum;
  let curW = bw;
  let curH = bh;
  let bytes = lum.byteLength + colorRegions.byteLength;
  while (levels.length < PYRAMID_MAX_LEVELS) {
    const level = computeLevel(curLum, curW, curH);
    levels.push(level);
    bytes += level.regions.byteLength;
    const nw = curW >> 1;
    const nh = curH >> 1;
    if (nw < PYRAMID_MIN_SIDE || nh < PYRAMID_MIN_SIDE) break;
    const next = new Float32Array(nw * nh);
    for (let y = 0; y < nh; y++) {
      for (let x = 0; x < nw; x++) {
        const a = curLum[y * 2 * curW + x * 2];
        const b = curLum[y * 2 * curW + x * 2 + 1];
        const c = curLum[(y * 2 + 1) * curW + x * 2];
        const d = curLum[(y * 2 + 1) * curW + x * 2 + 1];
        next[y * nw + x] = (a + b + c + d) * 0.25;
      }
    }
    curLum = next;
    curW = nw;
    curH = nh;
    bytes += next.byteLength;
  }

  const base = levels[0];
  const coarse = levels[Math.min(levels.length - 1, 3)];
  const fineContrast = Math.max(0.02, base.contrast);
  const scaleBalance = Math.max(0, Math.min(1, coarse.contrast / fineContrast));
  return {
    levels,
    colorRegions,
    meanLum: base.meanLum,
    contrast: base.contrast,
    detailDensity: base.detailDensity,
    colorfulness: Math.min(1, colorSum / Math.max(1, bw * bh)),
    scaleBalance,
    bytes,
    subsampled,
    sourceWidth: sw,
    sourceHeight: sh,
  };
}

/** Returns a cached pyramid for `img` (computed once per immutable image object). */
export function getPyramid(img: Img, maxBasePixels = PYRAMID_MAX_BASE_PIXELS): ImagePyramid {
  const hit = cache.get(img);
  if (hit && (hit.subsampled || Math.max(img.width, img.height) <= 1200 || hit.sourceWidth * hit.sourceHeight <= maxBasePixels)) {
    return hit;
  }
  const built = buildPyramid(img, maxBasePixels);
  cache.set(img, built);
  return built;
}

/** Bilinear sample of a pyramid level's luminance at normalised (u, v). */
function samplePyramidLevel(level: PyramidLevel, u: number, v: number): number {
  const { width: w, height: h, lum } = level;
  const cu = u < 0 ? 0 : u > 1 ? 1 : u;
  const cv = v < 0 ? 0 : v > 1 ? 1 : v;
  const gx = cu * (w - 1);
  const gy = cv * (h - 1);
  const x0 = gx | 0;
  const y0 = gy | 0;
  const x1 = x0 + 1 < w ? x0 + 1 : w - 1;
  const y1 = y0 + 1 < h ? y0 + 1 : h - 1;
  const fx = gx - x0;
  const fy = gy - y0;
  const top = lum[y0 * w + x0] + (lum[y0 * w + x1] - lum[y0 * w + x0]) * fx;
  const bot = lum[y1 * w + x0] + (lum[y1 * w + x1] - lum[y1 * w + x0]) * fx;
  return top + (bot - top) * fy;
}

/**
 * Multi-scale adaptive weight: blends coarse structure with fine detail.
 * Returns 0..1 where high values mean "keep detail / reduce displacement".
 */
export function pyramidAdaptiveWeight(pyramid: ImagePyramid, u: number, v: number): number {
  const fine = samplePyramidLevel(pyramid.levels[0], u, v);
  const coarseIdx = Math.min(pyramid.levels.length - 1, 2);
  const coarse = samplePyramidLevel(pyramid.levels[coarseIdx], u, v);
  const localEdge = pyramid.levels[0].edge;
  const fineWeight = 1 - Math.abs(fine - coarse) * 1.6;
  const detailWeight = 1 - pyramid.detailDensity * 0.75;
  const edgeWeight = 1 - localEdge * 0.6;
  const w = 0.45 * fineWeight + 0.35 * detailWeight + 0.2 * edgeWeight;
  return Math.max(0, Math.min(1, w));
}
