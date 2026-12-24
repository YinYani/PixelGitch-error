import type { Img } from '../effects/types';

/**
 * Readability-aware JPEG lab metrics
 * (`getCorruptionConfig`, `precomputeOrigMetrics`, `computeReadabilityMetrics`).
 *
 * All metrics are computed on a fixed 64×64 RGB thumbnail, so they are cheap,
 * resolution independent and deterministic. They drive the balanced entropy
 * corruption search in the `jpegCorrupt` effect: strongly clipped / truncated
 * candidates are penalised while bold chroma drift and retained local detail are
 * rewarded.
 */

interface CorruptionConfig {
  corruption: number;
  autoBalance: boolean;
  M: number;
  mutationMode: '1-bit' | '1-2-bit' | 'nibble' | 'full-byte';
  maxClipRatio: number;
  minDetailRetention: number;
  targetLumaMad: number;
  minChromaMad: number;
  wClip: number;
  wDetail: number;
  wY: number;
  wC: number;
  earlyThreshold: number;
}

function lerp(c0: number, c1: number, v0: number, v1: number, val: number): number {
  if (val <= c0) return v0;
  if (val >= c1) return v1;
  return v0 + ((val - c0) / (c1 - c0)) * (v1 - v0);
}

/** Four regimes (clean bands / readable glitch / heavy decay / meltdown). */
export function getCorruptionConfig(corruption = 30, autoBalance = true): CorruptionConfig {
  const c = Math.max(0, Math.min(100, Number.isFinite(corruption) ? corruption : 0));
  let mutationMode: CorruptionConfig['mutationMode'];
  let defaultM: number;
  if (c <= 25) {
    mutationMode = '1-bit';
    defaultM = 6;
  } else if (c <= 55) {
    mutationMode = '1-2-bit';
    defaultM = 5;
  } else if (c <= 80) {
    mutationMode = 'nibble';
    defaultM = 3;
  } else {
    mutationMode = 'full-byte';
    defaultM = 1;
  }
  let maxClipRatio: number;
  let minDetailRetention: number;
  let targetLumaMad: number;
  let minChromaMad: number;
  let wClip: number;
  if (c <= 25) {
    maxClipRatio = lerp(0, 25, 0.05, 0.08, c);
    minDetailRetention = lerp(0, 25, 0.85, 0.8, c);
    targetLumaMad = lerp(0, 25, 12, 22, c);
    minChromaMad = lerp(0, 25, 20, 35, c);
    wClip = 320;
  } else if (c <= 55) {
    maxClipRatio = lerp(25, 55, 0.08, 0.18, c);
    minDetailRetention = lerp(25, 55, 0.8, 0.65, c);
    targetLumaMad = lerp(25, 55, 22, 40, c);
    minChromaMad = lerp(25, 55, 35, 50, c);
    wClip = lerp(25, 55, 320, 220, c);
  } else if (c <= 80) {
    maxClipRatio = lerp(55, 80, 0.18, 0.45, c);
    minDetailRetention = lerp(55, 80, 0.65, 0.35, c);
    targetLumaMad = lerp(55, 80, 40, 75, c);
    minChromaMad = lerp(55, 80, 50, 65, c);
    wClip = lerp(55, 80, 220, 140, c);
  } else {
    maxClipRatio = lerp(80, 100, 0.45, 0.85, c);
    minDetailRetention = lerp(80, 100, 0.35, 0.1, c);
    targetLumaMad = lerp(80, 100, 75, 115, c);
    minChromaMad = lerp(80, 100, 65, 85, c);
    wClip = 100;
  }
  return {
    corruption: c,
    autoBalance,
    M: autoBalance ? defaultM : 1,
    mutationMode,
    maxClipRatio,
    minDetailRetention,
    targetLumaMad,
    minChromaMad,
    wClip,
    wDetail: 200,
    wY: 1,
    wC: 0.8,
    earlyThreshold: 3.5,
  };
}

/** Extracts a 64×64 RGB thumbnail from an image (nearest relative sampling). */
export function thumb64(img: Img): Uint8Array {
  const out = new Uint8Array(64 * 64 * 3);
  const { width: w, height: h, data } = img;
  for (let gy = 0; gy < 64; gy++) {
    const y = Math.min(h - 1, Math.floor(((gy + 0.5) / 64) * h));
    for (let gx = 0; gx < 64; gx++) {
      const x = Math.min(w - 1, Math.floor(((gx + 0.5) / 64) * w));
      const i = (y * w + x) * 4;
      const o = (gy * 64 + gx) * 3;
      out[o] = data[i];
      out[o + 1] = data[i + 1];
      out[o + 2] = data[i + 2];
    }
  }
  return out;
}

interface OrigMetrics {
  origY: Float32Array;
  origCb: Float32Array;
  origCr: Float32Array;
  origClip: Uint8Array;
  origCellRanges: Float32Array;
  origBottomGray: number;
}

export function precomputeOrigMetrics(origThumb64: Uint8Array): OrigMetrics {
  const N = 4096;
  const origY = new Float32Array(N);
  const origCb = new Float32Array(N);
  const origCr = new Float32Array(N);
  const origClip = new Uint8Array(N);
  let bottomGrayCount = 0;
  for (let i = 0; i < N; i++) {
    const r = origThumb64[i * 3];
    const g = origThumb64[i * 3 + 1];
    const b = origThumb64[i * 3 + 2];
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    origY[i] = y;
    origCb[i] = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
    origCr[i] = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
    let pinned = 0;
    if (r <= 10 || r >= 245) pinned++;
    if (g <= 10 || g >= 245) pinned++;
    if (b <= 10 || b >= 245) pinned++;
    if (y < 16 || y > 240 || pinned >= 2) origClip[i] = 1;
    if (i >= 3072 && Math.abs(r - 128) <= 4 && Math.abs(g - 128) <= 4 && Math.abs(b - 128) <= 4) bottomGrayCount++;
  }
  const origCellRanges = new Float32Array(64);
  for (let cy = 0; cy < 8; cy++) {
    for (let cx = 0; cx < 8; cx++) {
      let minY = 255;
      let maxY = 0;
      for (let dy = 0; dy < 8; dy++) {
        const py = cy * 8 + dy;
        const rowOff = py * 64 + cx * 8;
        for (let dx = 0; dx < 8; dx++) {
          const yVal = origY[rowOff + dx];
          if (yVal < minY) minY = yVal;
          if (yVal > maxY) maxY = yVal;
        }
      }
      origCellRanges[cy * 8 + cx] = maxY - minY;
    }
  }
  return { origY, origCb, origCr, origClip, origCellRanges, origBottomGray: bottomGrayCount / 1024 };
}

interface ReadabilityMetrics {
  addedClipRatio: number;
  detailRetention: number;
  lumaMad: number;
  chromaMad: number;
  truncated: boolean;
  cost: number;
}

export function computeReadabilityMetrics(
  candThumb64: Uint8Array,
  orig: OrigMetrics,
  config: CorruptionConfig,
  startRow = 0,
): ReadabilityMetrics {
  const startPixel = startRow * 64;
  const numDownstream = 4096 - startPixel;
  const startCellRow = Math.floor(startRow / 8);
  const candY = new Float32Array(4096);
  let glitchClipCount = 0;
  let origClipCount = 0;
  let lumaDiffSum = 0;
  let chromaDiffSum = 0;
  for (let i = startPixel; i < 4096; i++) {
    const r = candThumb64[i * 3];
    const g = candThumb64[i * 3 + 1];
    const b = candThumb64[i * 3 + 2];
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    candY[i] = y;
    const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
    const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
    let pinned = 0;
    if (r <= 10 || r >= 245) pinned++;
    if (g <= 10 || g >= 245) pinned++;
    if (b <= 10 || b >= 245) pinned++;
    if (y < 16 || y > 240 || pinned >= 2) glitchClipCount++;
    if (orig.origClip[i] === 1) origClipCount++;
    lumaDiffSum += Math.abs(y - orig.origY[i]);
    chromaDiffSum += 0.5 * (Math.abs(cb - orig.origCb[i]) + Math.abs(cr - orig.origCr[i]));
  }
  const addedClipRatio = Math.max(0, (glitchClipCount - origClipCount) / numDownstream);
  const lumaMad = lumaDiffSum / numDownstream;
  const chromaMad = chromaDiffSum / numDownstream;

  let strongCells = 0;
  let retainedCells = 0;
  for (let cy = startCellRow; cy < 8; cy++) {
    for (let cx = 0; cx < 8; cx++) {
      const cIdx = cy * 8 + cx;
      if (orig.origCellRanges[cIdx] > 25) {
        strongCells++;
        let minY = 255;
        let maxY = 0;
        for (let dy = 0; dy < 8; dy++) {
          const py = cy * 8 + dy;
          const rOff = py * 64 + cx * 8;
          for (let dx = 0; dx < 8; dx++) {
            const yVal = candY[rOff + dx];
            if (yVal < minY) minY = yVal;
            if (yVal > maxY) maxY = yVal;
          }
        }
        if (maxY - minY > 18) retainedCells++;
      }
    }
  }
  const detailRetention = strongCells === 0 ? 1 : retainedCells / strongCells;
  let bottomGrayCount = 0;
  for (let i = 3072; i < 4096; i++) {
    const r = candThumb64[i * 3];
    const g = candThumb64[i * 3 + 1];
    const b = candThumb64[i * 3 + 2];
    if (Math.abs(r - 128) <= 4 && Math.abs(g - 128) <= 4 && Math.abs(b - 128) <= 4) bottomGrayCount++;
  }
  const addedBottomGray = bottomGrayCount / 1024 - orig.origBottomGray;
  const truncated = addedBottomGray > 0.3;

  const clipExcess = Math.max(0, addedClipRatio - config.maxClipRatio);
  const detailDeficit = Math.max(0, config.minDetailRetention - detailRetention);
  const lumaDist = Math.abs(lumaMad - config.targetLumaMad);
  const chromaDeficit = Math.max(0, config.minChromaMad - chromaMad);
  let cost = config.wClip * clipExcess + config.wDetail * detailDeficit + config.wY * lumaDist + config.wC * chromaDeficit;
  if (truncated) cost += 1000;
  return { addedClipRatio, detailRetention, lumaMad, chromaMad, truncated, cost };
}
