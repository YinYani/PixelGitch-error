import { ANALYSIS_G, analyzeImage } from './analysis';
import { applyCurves, type HybridCurves } from './curves';
import { createNoise2D, createRng } from './glitchRng';
import { createFieldGridCached, fieldRows, seededFieldParams, type FieldParams } from './fields';
import { hash2 } from './prng';
import { identityPaletteLut } from './palette';
import { getPyramid, pyramidAdaptiveWeight } from './pyramid';
import { motion } from '../effects/anim';
import type { EffectFn } from '../effects/types';
import { clamp01, cloneImg, createImg, num } from '../effects/util';

/**
 * Pixel Hybrid Transformation Engine.
 *
 * Own visual direction: black -> violet -> pink -> lavender identity palette,
 * heterogeneous pixel geometry, non-linear warp fields, sharp geometric colour
 * breaks, organic Perlin flow, local digital tearing and controlled asymmetry.
 *
 * Master graph coefficients (Hybrid Distortion `h`, 0..1). The master is not a
 * plain multiplier: each coefficient changes a different edge of the hybrid graph.
 * Optional user curves modulate each coefficient as a function of h (multiplier
 * model: neutral curve = 1 everywhere, so old presets keep the closed form).
 */
interface HybridInfluence {
  /** original <-> transformed blend envelope */
  envelope: number;
  /** pixel structure cell size (coarse/fine cells are derived from it) */
  cellScale: number;
  /** displacement / distortion amplitude */
  warpScale: number;
  /** procedural field frequency (lower = larger geometric structure) */
  geometryFreq: number;
  /** geometry rotation added to the procedural pattern (radians) */
  angleShift: number;
  /** local transform activation inside masks */
  maskActivation: number;
  /** mask threshold: spatial coverage of geometric breaks */
  threshold: number;
  /** non-linear threshold steepness (sharpness of breaks) */
  sharpness: number;
  /** controlled asymmetry gain */
  asymmetry: number;
  /** colour x geometry coupling (palette position breaks, channel split) */
  colorCoupling: number;
  /** domain warp of the control field */
  warpAmount: number;
  /** cross-operation graph weight */
  coupling: number;
}

const plainSharpness = (h: number) => 2.2 + 3.5 * h;

/** Deterministic closed-form master influence. */
function hybridInfluence(h: number, curves?: HybridCurves): HybridInfluence {
  const hn = clamp01(Number.isFinite(h) ? h : 0);
  const base: HybridInfluence = {
    envelope: Math.pow(hn, 0.9),
    cellScale: 0.55 + 1.25 * hn,
    warpScale: 0.35 + 1.05 * hn,
    geometryFreq: 1.25 - 0.5 * hn,
    angleShift: hn * 1.15,
    maskActivation: 0.55 + 0.65 * hn,
    threshold: 0.68 - 0.42 * hn,
    sharpness: plainSharpness(hn),
    asymmetry: 0.35 + 0.9 * hn,
    colorCoupling: 0.15 + 0.85 * hn,
    warpAmount: 0.1 * hn,
    coupling: 0.3 + 0.7 * hn,
  };
  return curves ? applyCurves(base, hn, curves) : base;
}

export const HYBRID_DEFAULTS = {
  structure: 50,
  displacement: 45,
  color: 55,
  organic: 40,
  detail: 55,
  digital: 35,
  asymmetry: 35,
} as const;

interface State {
  w: number;
  h: number;
  s: Uint8ClampedArray;
}

const SAMPLE = new Float64Array(4);

/** Bilinear sample of a regular grid whose values are indexed by (u, v) in [0, 1]. */
function gridAt(data: Float32Array, cols: number, rows: number, u: number, v: number): number {
  const cu = u < 0 ? 0 : u > 1 ? 1 : u;
  const cv = v < 0 ? 0 : v > 1 ? 1 : v;
  const gx = cu * (cols - 1);
  const gy = cv * (rows - 1);
  const x0 = gx | 0;
  const y0 = gy | 0;
  const x1 = x0 + 1 < cols ? x0 + 1 : cols - 1;
  const y1 = y0 + 1 < rows ? y0 + 1 : rows - 1;
  const fx = gx - x0;
  const fy = gy - y0;
  const a = data[y0 * cols + x0];
  const b = data[y0 * cols + x1];
  const c = data[y1 * cols + x0];
  const d = data[y1 * cols + x1];
  const top = a + (b - a) * fx;
  const bot = c + (d - c) * fx;
  return top + (bot - top) * fy;
}

/** Bilinear RGBA sample in pixel-centre coordinates (integer = pixel centre). */
function sampleRgba(st: State, sx: number, sy: number, out: Float64Array): void {
  const { w, h, s } = st;
  const cx = sx < 0 ? 0 : sx > w - 1 ? w - 1 : sx;
  const cy = sy < 0 ? 0 : sy > h - 1 ? h - 1 : sy;
  const x0 = cx | 0;
  const y0 = cy | 0;
  const x1 = x0 + 1 < w ? x0 + 1 : x0;
  const y1 = y0 + 1 < h ? y0 + 1 : y0;
  const fx = cx - x0;
  const fy = cy - y0;
  const i00 = (y0 * w + x0) * 4;
  const i10 = (y0 * w + x1) * 4;
  const i01 = (y1 * w + x0) * 4;
  const i11 = (y1 * w + x1) * 4;
  const w00 = (1 - fx) * (1 - fy);
  const w10 = fx * (1 - fy);
  const w01 = (1 - fx) * fy;
  const w11 = fx * fy;
  for (let c = 0; c < 4; c++) {
    out[c] = s[i00 + c] * w00 + s[i10 + c] * w10 + s[i01 + c] * w01 + s[i11 + c] * w11;
  }
}

/** Bilinear single-channel sample in pixel-centre coordinates. */
function sampleChannel(st: State, sx: number, sy: number, c: number): number {
  const { w, h, s } = st;
  const cx = sx < 0 ? 0 : sx > w - 1 ? w - 1 : sx;
  const cy = sy < 0 ? 0 : sy > h - 1 ? h - 1 : sy;
  const x0 = cx | 0;
  const y0 = cy | 0;
  const x1 = x0 + 1 < w ? x0 + 1 : x0;
  const y1 = y0 + 1 < h ? y0 + 1 : y0;
  const fx = cx - x0;
  const fy = cy - y0;
  const i00 = (y0 * w + x0) * 4 + c;
  const i10 = (y0 * w + x1) * 4 + c;
  const i01 = (y1 * w + x0) * 4 + c;
  const i11 = (y1 * w + x1) * 4 + c;
  return s[i00] * (1 - fx) * (1 - fy) + s[i10] * fx * (1 - fy) + s[i01] * (1 - fx) * fy + s[i11] * fx * fy;
}

/**
 * Full hybrid transformation: analysis -> pyramid -> control fields -> spatial
 * mapping -> colour transformation -> hybrid composition -> blending -> post.
 * Returns an untouched copy when the master is 0.
 */
export const hybridTransform: EffectFn = (src, p, ctx) => {
  const h = num(ctx.h, 0.5, 0, 1);
  if (h <= 0) return cloneImg(src);

  const { width: w, height: ht, data: s } = src;
  if (w <= 0 || ht <= 0) return cloneImg(src);

  const master = hybridInfluence(h, ctx.curves);
  const structure = num(p.structure, HYBRID_DEFAULTS.structure, 0, 100) / 100;
  const displacement = num(p.displacement, HYBRID_DEFAULTS.displacement, 0, 100) / 100;
  const color = num(p.color, HYBRID_DEFAULTS.color, 0, 100) / 100;
  const organic = num(p.organic, HYBRID_DEFAULTS.organic, 0, 100) / 100;
  const detail = num(p.detail, HYBRID_DEFAULTS.detail, 0, 100) / 100;
  const digital = num(p.digital, HYBRID_DEFAULTS.digital, 0, 100) / 100;
  const asymmetry = num(p.asymmetry, HYBRID_DEFAULTS.asymmetry, 0, 100) / 100;

  const g = Math.max(0, Math.min(2, Number.isFinite(ctx.g) ? ctx.g : 1));
  const long = Math.max(w, ht);
  const m2 = motion(ctx.anim);
  const scale = Math.max(1e-6, ctx.scale * m2.scale);

  // --- Image Input analysis + multi-scale pyramid (both cached per Img) ---
  const analysis = analyzeImage(src);
  const pal = identityPaletteLut();
  const pyramid = getPyramid(src);
  const G = ANALYSIS_G;

  // Adaptive grid combines 64×64 detail analysis with pyramid multi-scale weight
  // (coarse contrast, local edges and detail density at several scales).
  const adaptGrid = new Float32Array(G * G);
  for (let gy = 0; gy < G; gy++) {
    for (let gx = 0; gx < G; gx++) {
      const idx = gy * G + gx;
      const u = (gx + 0.5) / G;
      const v = (gy + 0.5) / G;
      const pyW = pyramidAdaptiveWeight(pyramid, u, v);
      adaptGrid[idx] = clamp01(analysis.detail[idx] * 0.58 + analysis.edge[idx] * 0.3 + pyW * 0.3 - 0.12);
    }
  }

  // --- Control fields (Geometry stage, seeded; grids are precomputed + cached) ---
  const rng = createRng(`${ctx.seed}::hybrid`);
  const pattern = Math.floor(rng.range(0, 4));
  const baseParams: FieldParams = seededFieldParams(ctx.seed, pattern);
  baseParams.angle += master.angleShift;
  baseParams.freq1 *= master.geometryFreq;
  baseParams.freq2 *= master.geometryFreq;
  baseParams.phase1 += h * 1.7;
  baseParams.phase2 += h * 2.4;
  const run = m2.travel(Math.PI * 2, 2);
  baseParams.phase1 += run;
  baseParams.phase2 -= run;
  baseParams.angle += 0.35 * m2.wave();
  const gridW = 128;
  const gridH = fieldRows(gridW, w, ht, 24, 160);
  const baseGrid = createFieldGridCached(gridW, gridH, baseParams);

  const bandParams: FieldParams = {
    pattern: 2,
    angle: baseParams.angle + 0.9 + 0.55 * h,
    freq1: 0.9 + 1.6 * structure + 1.1 * h,
    freq2: baseParams.freq2,
    phase1: baseParams.phase1 * 0.6 + 1.3,
    phase2: baseParams.phase2 + 0.4,
    cx: baseParams.cx,
    cy: baseParams.cy,
  };
  const bandGrid = createFieldGridCached(gridW, gridH, bandParams);

  const orgW = 96;
  const orgH = fieldRows(orgW, w, ht, 16, 128);
  const orgA = new Float32Array(orgW * orgH);
  const orgB = new Float32Array(orgW * orgH);
  const noise2D = createNoise2D(`${ctx.seed}::hybrid::organic`);
  const nFreq = (1.4 + 2.4 * structure) * master.geometryFreq;
  const aspect = Math.max(0.25, ht / w);
  for (let gy = 0; gy < orgH; gy++) {
    const v = gy / orgH;
    for (let gx = 0; gx < orgW; gx++) {
      const u = gx / orgW;
      const idx = gy * orgW + gx;
      orgA[idx] = noise2D(u * nFreq + 5.2 + 1.2 * m2.wave(), v * nFreq * aspect + 1.7 + 1.8 * m2.pulse());
      orgB[idx] = noise2D(u * nFreq * 0.9 + 21.4 - 1.8 * m2.pulse(), v * nFreq * aspect * 0.9 + 13.8 + 1.2 * m2.wave());
    }
  }

  const rngGeom = rng.fork('geometry');
  const centerX = rngGeom.range(0.25, 0.75) + 0.15 * m2.wave(1);
  const centerY = rngGeom.range(0.25, 0.75) + 0.3 * m2.pulse();

  // --- Parameter-derived coefficients ---
  const cellCoarse = Math.max(1, (2 + 10 * structure) * scale * master.cellScale);
  const cellFine = Math.max(1, cellCoarse * 0.45);
  const cellMicro = Math.max(1, cellCoarse * 0.22);
  const amp = (0.006 + 0.05 * displacement) * long * master.warpScale * g;
  const meltAmp = organic * 0.04 * long * master.warpScale * g;
  const splitBase = digital * long * 0.03 * master.colorCoupling * (0.35 + 0.65 * h);
  const bandCount = 7 + Math.round(9 * structure + 5 * h);
  const rowShift = new Float32Array(bandCount);
  for (let b = 0; b < bandCount; b++) {
    rowShift[b] =
      (hash2(ctx.seed ^ 0x9e37, b, 17) - 0.5) * 0.05 * digital * master.coupling * (0.4 + 0.6 * h) +
      0.012 * m2.wave(b * 2.1) +
      0.008 * m2.fast(b * 3.7);
  }
  const twoPi = Math.PI * 2;
  const levels = 5 + Math.round(2 * structure + h);
  // Global pyramid bias: smoother/cleaner images keep more original structure.
  const pyrBias = 0.85 + 0.3 * (1 - pyramid.detailDensity);

  const out = createImg(w, ht);
  const d = out.data;
  const state: State = { w, h: ht, s };

  // --- Per-pixel hybrid composition (hot loop: hoist loop-invariant master values) ---
  const mEnvelope = master.envelope;
  const mWarp = master.warpAmount;
  const mThreshold = master.threshold;
  const mSharp = master.sharpness;
  // How much the user's curve sharpens the breaks; 1 = as designed.
  const sharper = mSharp / plainSharpness(h);
  const mActivate = master.maskActivation;
  const mAsym = master.asymmetry;
  const mColorCoupling = master.colorCoupling;
  const mCoupling = master.coupling;
  const gridData = baseGrid.data;
  const bandData = bandGrid.data;
  const flowRate = (1.4 + 2.6 * structure + 0.7 * pyramid.scaleBalance) * twoPi;
  const ribFreq = 0.8 + 1.7 * structure;
  const edgeRate = 62 + 40 * structure;

  for (let y = 0; y < ht; y++) {
    const v = (y + 0.5) / ht;
    const rowOff = y * w * 4;
    const bandIdx = Math.min(bandCount - 1, Math.max(0, Math.floor(v * bandCount)));
    const rowDx = rowShift[bandIdx];
    const ddy = v - centerY;

    for (let x = 0; x < w; x++) {
      const i = rowOff + x * 4;
      const u = (x + 0.5) / w;

      // Fields (with H-driven domain warp).
      const nA = gridAt(orgA, orgW, orgH, u, v);
      const nB = gridAt(orgB, orgW, orgH, u, v);
      const wu = u + mWarp * nA;
      const wv = v + mWarp * nB;
      const F = gridAt(gridData, gridW, gridH, wu, wv);
      const B = gridAt(bandData, gridW, gridH, wu, wv);
      const dA = gridAt(adaptGrid, G, G, u, v);
      const dMask = clamp01(detail * (0.35 + 0.65 * dA));

      // Second harmonic "vein": turns smooth fields into sharp geometric shards.
      const harm = Math.sin((F * 1.73 + B * 2.31 + v * 1.9 + h * 0.6) * twoPi * 0.5);
      const F2 = F + 0.085 * harm * (0.4 + 0.6 * structure);

      // Adaptive masks: detail areas get finer structure and less palette/tearing.
      const asymTerm = asymmetry * mAsym * (u - 0.5);
      const thresh = mThreshold + 0.14 * dMask - 0.24 * asymTerm;
      const bandSignal = B + 0.25 * asymTerm;
      const m = clamp01((bandSignal - thresh) * mSharp * mActivate + 0.5);
      const mBlock = m * (1 - 0.55 * dMask);
      const mColor = clamp01((F2 - 0.48 + 0.2 * asymTerm) * (1.8 + 2.6 * h) * sharper + 0.5);
      const shard = clamp01((F2 - 0.53 - 0.16 * asymTerm) * (2.4 + 3.2 * h) * sharper + 0.5);

      // Spatial transformation: Perlin drift + organic flow + nonlinear vortex.
      const flow = v * flowRate + F * 1.35 + h * 0.65;
      const wave = Math.sin(flow);
      const wave2 = Math.cos(flow * 0.5 + 1.7);
      const rib = Math.sin((F * 1.9 + nA * 0.8 + v * ribFreq + B * 0.7) * Math.PI + h * 2.1);
      let dx = amp * (nA * 0.9 + 0.35 * wave * F + 0.16 * rib * nB * pyrBias);
      let dy = amp * (nB * 0.9 + 0.35 * wave2 * (1 - F) + 0.14 * Math.cos(flow * 0.5 + rib) * nA * pyrBias);
      dy += meltAmp * (nA * 0.65 + 0.35 * F * F) * (0.35 + 0.65 * v) * (1 + 0.6 * m);

      const ddx = u - centerX;
      const fall = Math.exp(-(ddx * ddx + ddy * ddy) / (0.1 + 0.1 * h));
      const vortex = h * displacement * mActivate * fall * (0.55 + 0.45 * F);
      dx += (-ddy * vortex - ddx * 0.15 * vortex) * long * 0.38;
      dy += (ddx * vortex - ddy * 0.15 * vortex) * long * 0.38;

      if (m > 0.5) dx += rowDx * long * m;

      // Adaptive Processing: reduce displacement in high-detail regions.
      const keepDetail = 1 - 0.42 * dMask;
      dx *= keepDetail;
      dy *= keepDetail;

      // Pixel mapping: heterogeneous cell snapping (coarse bands / fine elsewhere)
      // plus a micro-cell lattice that preserves local detail.
      let qxc = x + 0.5 + dx;
      let qyc = y + 0.5 + dy;
      const qxc0 = qxc;
      const qyc0 = qyc;
      if (mBlock > 0.001) {
        const cell = B > thresh ? cellCoarse : cellFine;
        const sxS = (Math.floor(qxc / cell) + 0.5) * cell;
        const syS = (Math.floor(qyc / cell) + 0.5) * cell;
        qxc += (sxS - qxc) * mBlock;
        qyc += (syS - qyc) * mBlock;
      }
      if (dMask > 0.45) {
        const micro = cellMicro * (0.85 + 0.3 * F);
        const mxS = (Math.floor(qxc / micro) + 0.5) * micro;
        const myS = (Math.floor(qyc / micro) + 0.5) * micro;
        const microW = (dMask - 0.45) * 0.75 * (0.4 + 0.6 * detail);
        qxc += (mxS - qxc) * microW;
        qyc += (myS - qyc) * microW;
      }

      sampleRgba(state, qxc - 0.5, qyc - 0.5, SAMPLE);
      let sr = SAMPLE[0];
      const sg = SAMPLE[1];
      let sb = SAMPLE[2];
      const sa = SAMPLE[3];

      // Digital artifact: spatially masked channel separation + shard-driven split.
      if (digital > 0.001 && mColor > 0.2) {
        const split = ((B - 0.5) * 2 + (shard - 0.5) * 0.6) * splitBase;
        const sMask = clamp01(mColor * (0.35 + 0.65 * h));
        sr += (sampleChannel(state, qxc - 0.5 + split, qyc - 0.5, 0) - sr) * sMask;
        sb += (sampleChannel(state, qxc - 0.5 - split, qyc - 0.5, 2) - sb) * sMask;
      }

      // Colour transformation: identity palette map with soft and sharp regions.
      const lum01 = (0.299 * sr + 0.587 * sg + 0.114 * sb) / 255;
      const breakout = (F2 - 0.5) * (0.22 + 0.55 * h) * color * mColorCoupling * (0.65 + 0.7 * F);
      let t = lum01 + breakout + 0.12 * color * (nA * 0.5 + nB * 0.3) * h + 0.08 * color * asymTerm;
      t = clamp01(t);
      // Hard shard palette swap: sharp colour blocks where the geometric mask wins.
      if (shard > 0.58) t = clamp01(t + (B > 0.5 ? 0.24 : -0.2) * color * (0.5 + 0.5 * h));
      const stepT = Math.round(t * levels) / levels;
      t = clamp01(t + (stepT - t) * clamp01(mColor * color * (0.35 + 0.5 * h)));
      const li = Math.round(t * 255) * 3;
      const pr = pal[li];
      const pg = pal[li + 1];
      const pb = pal[li + 2];
      const colorWeight = clamp01(
        color * (0.9 + 0.5 * h) * (0.62 + 0.5 * shard) * (1 - 0.4 * dMask) + 0.12 * mBlock * color * (0.5 + 0.5 * h),
      );
      // Relief: shards are lit planes with a burning edge, large cells are bevelled tiles.
      const cut = (F2 - 0.53 - 0.16 * asymTerm) * edgeRate;
      const line = Math.exp(-cut * cut) * (0.35 + 0.65 * colorWeight);
      const vein = Math.abs(harm);
      const crease = vein < 0.09 ? (1 - vein / 0.09) * shard * structure : 0;
      let relief = 1 + (shard - 0.5) * (0.16 + 0.22 * (B - 0.5));
      if (mBlock > 0.3) {
        const cell = B > thresh ? cellCoarse : cellFine;
        if (cell > 3) {
          const fx = qxc0 / cell - Math.floor(qxc0 / cell) - 0.5;
          const fy = qyc0 / cell - Math.floor(qyc0 / cell) - 0.5;
          relief -= (fx + fy) * 0.42 * mBlock;
        }
      }
      const spark = 255 * line * color + 90 * crease;
      const cr = (sr + (pr - sr) * colorWeight) * relief + spark * 0.86;
      const cg = (sg + (pg - sg) * colorWeight) * relief + spark * 0.42;
      const cb = (sb + (pb - sb) * colorWeight) * relief + spark * 0.74;

      // Blending: master envelope x spatial field x mask.
      const blend = clamp01(mEnvelope * (0.9 + 0.38 * F) * (0.85 + 0.2 * m));
      const or = s[i];
      const og = s[i + 1];
      const ob = s[i + 2];
      const oa = s[i + 3];
      const fr0 = or + (cr - or) * blend;
      const fg0 = og + (cg - og) * blend;
      const fb0 = ob + (cb - ob) * blend;
      const fa = oa + (sa - oa) * blend;

      // Post-processing: controlled asymmetry shade + mild contrast curve.
      const post = u * 0.75 + v * 0.25 - 0.5;
      const shade = 1 - 0.18 * asymmetry * mAsym * (0.35 + 0.65 * h) * post;
      const contrast = 1 + (0.06 + 0.1 * (0.4 + 0.6 * mCoupling)) * h;
      const fr = 128 + (fr0 * shade - 128) * contrast;
      const fg = 128 + (fg0 * shade - 128) * contrast;
      const fb = 128 + (fb0 * shade - 128) * contrast;

      d[i] = fr;
      d[i + 1] = fg;
      d[i + 2] = fb;
      d[i + 3] = fa;
    }
  }
  return out;
};
