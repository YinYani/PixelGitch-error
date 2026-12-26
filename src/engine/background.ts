import { motion, type Anim } from '../effects/anim';
import type { Img } from '../effects/types';
import { renderSmooth, type Shader } from './antialias';
import { turnedPalette } from '../fractals/palette';
import { createRng } from './glitchRng';

/**
 * Pixel Hybrid Background Generator.
 *
 * A pure, deterministic (seed + params) mathematical generator for abstract
 * black / violet / pink / lavender backgrounds with heterogeneous pixel
 * structures, organic Perlin-free harmonic flow and sharp geometric breaks.
 * `seamless: true` restricts every spatial harmonic to integer tile periods and
 * wraps cell hashes, so left/right and top/bottom tile edges match.
 */

export const BACKGROUND_STYLES = [
  'spectral',
  'liquid',
  'crystal',
  'haze',
  'circuit',
  'monolith',
  'apocalypse',
  'entropy',
  'cataclysm',
  'void',
] as const;
export type BackgroundStyle = (typeof BACKGROUND_STYLES)[number];

export interface BackgroundParams {
  style: BackgroundStyle;
  /** 0..100 structural density (bands, cells, slabs). */
  density: number;
  /** 0..100 palette shift (cooler blue-violet <-> hotter pink). */
  hue: number;
  /** 0..100 fine grain + pixel dust. */
  grain: number;
  seamless: boolean;
  seed: number;
}

export const BACKGROUND_DEFAULTS: BackgroundParams = {
  style: 'spectral',
  density: 58,
  hue: 52,
  grain: 26,
  seamless: false,
  seed: 1337,
};

export const BACKGROUND_SEED_MAX = 0x7fffffff;

function normalizeSeed(seed: unknown): number {
  if (typeof seed !== 'number' || !Number.isFinite(seed)) return BACKGROUND_DEFAULTS.seed;
  return Math.max(0, Math.min(BACKGROUND_SEED_MAX, Math.floor(seed)));
}

const TAU = Math.PI * 2;
const LOG_16 = Math.log(16);

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

function smoothstep(a: number, b: number, v: number): number {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
}

const PALETTE_STEPS = 4096;
/** Black -> deep violet -> electric violet -> hot pink -> lavender LUT. */
const PALETTE_LUT = (() => {
  const stops: [number, number, number][] = [
    [4, 2, 10],
    [18, 6, 38],
    [52, 20, 118],
    [126, 40, 190],
    [232, 62, 164],
    [255, 128, 204],
    [232, 220, 255],
  ];
  const out = new Float32Array((PALETTE_STEPS + 1) * 3);
  const segments = stops.length - 1;
  for (let i = 0; i <= PALETTE_STEPS; i++) {
    const t = (i / PALETTE_STEPS) * segments;
    const k = Math.min(segments - 1, Math.floor(t));
    const f = t - k;
    const a = stops[k];
    const b = stops[k + 1];
    // Smoothstep between stops for richer mid-tones.
    const s = f * f * (3 - 2 * f);
    out[i * 3] = a[0] + (b[0] - a[0]) * s;
    out[i * 3 + 1] = a[1] + (b[1] - a[1]) * s;
    out[i * 3 + 2] = a[2] + (b[2] - a[2]) * s;
  }
  return out;
})();

/** Deterministic integer lattice hash in [0, 1). */
function cellHash(x: number, y: number, seed: number): number {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 362437);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  h = Math.imul(h, 2246822519);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

/** Clamps and fills partial background parameters; invalid values fall back to defaults. */
export function normalizeBackgroundParams(p: Partial<BackgroundParams> = {}): BackgroundParams {
  const style = BACKGROUND_STYLES.includes(p.style as BackgroundStyle) ? (p.style as BackgroundStyle) : BACKGROUND_DEFAULTS.style;
  const n = (v: unknown, fb: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : fb);
  return {
    style,
    density: n(p.density, BACKGROUND_DEFAULTS.density),
    hue: n(p.hue, BACKGROUND_DEFAULTS.hue),
    grain: n(p.grain, BACKGROUND_DEFAULTS.grain),
    seamless: p.seamless === true,
    seed: normalizeSeed(p.seed),
  };
}

/** Derives another seed; the Randomize button passes a random salt, so every click is a new one. */
export function nextBackgroundSeed(current: number, salt = 0): number {
  const base = normalizeSeed(current);
  const rng = createRng(`${base}::next-background-seed::${salt}`);
  let next = rng.int(1, BACKGROUND_SEED_MAX);
  if (next === base) next = (next % BACKGROUND_SEED_MAX) + 1;
  return next;
}

/**
 * Deterministically picks a full background parameter set from a seed using
 * the project's seeded PRNG. Same seed → same style/density/hue/grain/seamless.
 */
export function randomizeBackgroundParams(seedInput: number): BackgroundParams {
  const seed = normalizeSeed(seedInput);
  const rng = createRng(`${seed}::background-randomize`);
  return {
    style: rng.pick(BACKGROUND_STYLES),
    density: rng.int(24, 88),
    hue: rng.int(0, 100),
    grain: rng.int(8, 68),
    seamless: rng.next() < 0.4,
    seed,
  };
}

type Vec = readonly [number, number];

/** Integer wave vectors: any of them tiles, each gives another direction and rhythm. */
const FLOW_VECTORS: readonly Vec[] = [
  [1, 0],
  [0, 1],
  [1, 1],
  [2, 1],
  [1, 2],
  [3, 1],
  [1, 3],
  [2, 3],
  [3, 2],
];
const WAVE_VECTORS: readonly Vec[] = [
  [2, 1],
  [1, 3],
  [3, 2],
  [5, 1],
  [2, 5],
  [4, 3],
  [3, 5],
  [7, 2],
  [1, 6],
  [6, 5],
  [5, 7],
  [8, 3],
];
/** Unimodular integer maps: they turn or shear the tile and keep it periodic. */
const TILE_MAPS: readonly (readonly [number, number, number, number])[] = [
  [1, 0, 0, 1],
  [0, 1, 1, 0],
  [1, 1, 0, 1],
  [1, 0, 1, 1],
  [1, 1, 1, 0],
  [0, 1, 1, 1],
];
/** Nominal picture proportions for free rotation; fixed so that a seed looks the same at any size. */
const ROTATION_ASPECT = 1.6;

/**
 * Everything that defines the drawing itself: directions, frequencies, block
 * layout, centres. It depends only on the seed and style, so another seed is
 * another composition and not the same one with shifted phases.
 */
function createComposition(seed: number, style: BackgroundStyle, seamless: boolean) {
  const rng = createRng(`${seed}::background-composition::${style}`);
  const vec = (pool: readonly Vec[]): Vec => {
    const [a, b] = rng.pick(pool);
    return [a, rng.next() < 0.5 ? b : -b];
  };
  const angle = rng.range(0, TAU);
  const scaleU = rng.range(0.65, 1.3);
  const scaleV = rng.range(0.65, 1.3);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const tile = rng.pick(TILE_MAPS);
  const flip = rng.next() < 0.5 ? 1 : -1;
  return {
    warp: [vec(FLOW_VECTORS), vec(FLOW_VECTORS), vec(FLOW_VECTORS), vec(FLOW_VECTORS)],
    warpAmount: rng.range(0.5, 1.6),
    region: vec(FLOW_VECTORS),
    region2: vec(FLOW_VECTORS),
    /** Shifts how much of the picture turns into pixel blocks. */
    blockBias: rng.range(-0.12, 0.2),
    blockScale: rng.range(0.45, 1.25),
    drift: rng.range(-0.3, 0.3),
    map: seamless
      ? [tile[0], tile[1] * flip, tile[2], tile[3] * flip]
      : [cos * scaleU, (-sin * scaleU) / ROTATION_ASPECT, sin * scaleV * ROTATION_ASPECT, cos * scaleV],
    offsetU: rng.next(),
    offsetV: rng.next(),
    cos,
    sin,
    /** Multiplies the cell/slab count set by density. */
    cells: rng.range(0.4, 1.5),
    cells2: rng.range(0.4, 1.5),
    extraBands: rng.int(-1, 2),
    bandsU: rng.int(1, 5),
    bandGap: rng.int(1, 4),
    bend: rng.range(0.3, 1.5),
    waves: Array.from({ length: 5 }, () => vec(WAVE_VECTORS)),
    flows: Array.from({ length: 3 }, () => vec(FLOW_VECTORS)),
    balance: rng.range(0.2, 0.8),
    centreU: rng.range(0.2, 0.8),
    centreV: rng.range(0.2, 0.8),
    stretch: rng.range(0.45, 1.9),
    zoom: rng.range(0.6, 1.15),
    rings: rng.range(8, 48),
    arms: rng.int(0, 5),
  };
}

/** Colour steps inside pixel blocks. */
const BLOCK_STEPS = 14;
/** Longest side that has grain of single pixels; larger pictures get larger grain. */
const GRAIN_SIDE = 1920;

/** How a background is looked at and what it turns into: for backgrounds that are layers of a video. */
export interface BackgroundView {
  /** 1 = as it is, 2 = twice as close. */
  closer: number;
  /** Degrees. */
  turn: number;
  /** Shift as a share of the size. */
  x: number;
  y: number;
  /** Degrees around the colour wheel. */
  hue: number;
  to?: Partial<BackgroundParams>;
  /** 0 = itself, 1 = `to`. */
  morph: number;
}

/** Generates an abstract Pixel Hybrid background at any resolution, or only its given rows. */
export function generateBackground(
  width: number,
  height: number,
  rawParams: Partial<BackgroundParams> = {},
  anim?: Anim,
  rows?: readonly [y0: number, y1: number],
  view?: BackgroundView,
): Img {
  const w = Math.max(1, Math.floor(Number.isFinite(width) ? width : 1));
  const h = Math.max(1, Math.floor(Number.isFinite(height) ? height : 1));
  const p = normalizeBackgroundParams(rawParams);
  const m = view?.to ? clamp01(view.morph) : 0;
  const own = m < 1 ? createTone(w, h, p, anim) : null;
  const other = m > 0 ? createTone(w, h, normalizeBackgroundParams({ ...p, ...view!.to }), anim) : null;
  const palette = view?.hue
    ? turnedPalette({ ramp: PALETTE_LUT, line: [0, 0, 0], ground: [0, 0, 0] }, view.hue).ramp
    : PALETTE_LUT;
  const angle = (-(view?.turn ?? 0) / 360) * TAU;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];

  const shade: Shader = (px, py, rgb) => {
    if (view) {
      const x = px - w * (0.5 + view.x);
      const y = py - h * (0.5 + view.y);
      px = w / 2 + (x * cos - y * sin) / view.closer;
      py = h / 2 + (x * sin + y * cos) / view.closer;
    }
    const first = (own ?? other!)(px, py);
    const t = own && other ? first + (other(px, py) - first) * m : first;
    const at = t * PALETTE_STEPS;
    const li = Math.min(PALETTE_STEPS - 1, Math.floor(at));
    const lf = at - li;
    for (let c = 0; c < 3; c++) {
      const from = palette[li * 3 + c];
      rgb[c] = from + (palette[li * 3 + 3 + c] - from) * lf;
    }
  };

  // Grain cells are whole pixels: a cell of 1.9 pixels would show as a net of uneven squares.
  const cell = Math.max(1, Math.round(Math.max(w, h) / GRAIN_SIDE));
  const grain = p.grain / 100;
  const addGrain = (x: number, y: number, rgb: Float64Array) => {
    const n = cellHash(Math.floor(x / cell), Math.floor(y / cell), p.seed ^ 0x5bf03635) - 0.5;
    // Bright places get more of it.
    const light = clamp01((rgb[0] + rgb[1] + rgb[2]) / 600);
    const amt = n * (24 + 52 * grain) * (0.35 + 0.65 * light);
    rgb[0] += amt;
    rgb[1] += amt * 0.82;
    rgb[2] += amt * 1.08;
  };
  const [y0, y1] = rows ?? [0, h];
  const grainy = grain > 0.001;
  // Frames of an animation go into a small palette, where this noise would only cost size.
  const dither = !grainy && (!anim || !!view);
  const data = renderSmooth(shade, w, y0, y1, { quick: !!anim, dither, grain: grainy ? addGrain : undefined });
  return { width: w, height: y1 - y0, data };
}

/** The place in the palette, 0..1, for every point of a picture of w × h. */
function createTone(w: number, h: number, p: BackgroundParams, anim: Anim | undefined): (px: number, py: number) => number {

  const rng = createRng(`${p.seed}::background::${p.style}`);
  const ph = new Float64Array(12);
  for (let i = 0; i < 12; i++) ph[i] = rng.range(0, TAU);
  // Time: every harmonic phase runs or sways, each at its own rate.
  const mo = motion(anim);
  const run = mo.travel(TAU, 1);
  const fastRun = mo.travel(TAU, 3);
  if (mo.amount > 0) {
    for (let i = 0; i < 4; i++) ph[i] += 1.6 * mo.wave(i * 1.7);
    ph[4] += run;
    ph[5] -= run;
    ph[6] += run;
    ph[7] += fastRun;
    ph[8] -= fastRun;
    ph[9] -= run;
    for (let i = 4; i < 10; i++) ph[i] += 0.7 * mo.fast(i);
  }
  const orbitX = 0.45 * mo.wave();
  const orbitY = 0.9 * mo.pulse();
  const zoom = 1 / mo.scale;
  const density = p.density / 100;
  const style = p.style;
  const seamless = p.seamless;
  const seed = p.seed;
  // Non-tileable mode stretches the periodic lattice and adds an asymmetric drift.
  const m = seamless ? 1 : 1.173;
  const comp = createComposition(seed, style, seamless);
  const drift = seamless ? 0 : comp.drift;
  const [[a1, b1], [a2, b2], [a3, b3], [a4, b4]] = comp.warp;
  const [ra, rb] = comp.region;
  const [ra2, rb2] = comp.region2;
  const [mapUU, mapUV, mapVU, mapVV] = comp.map;
  const [[fa1, fb1], [fa2, fb2], [fa3, fb3]] = comp.flows;
  const warpAmount = (0.05 + 0.07 * density) * comp.warpAmount;
  // Centred styles place their own centre; the rest are turned as a whole.
  const centred = style === 'apocalypse' || style === 'void';
  // The fractal is large, so it stays closer to the middle.
  const centreU = style === 'void' ? comp.centreU : 0.5 + (comp.centreU - 0.5) * 0.6;
  const centreV = style === 'void' ? comp.centreV : 0.5 + (comp.centreV - 0.5) * 0.6;

  // Integer lattice sizes: density pushes more bands/cells per tile.
  const coarseN = Math.round((26 + density * 42) * comp.blockScale); // blocks per tile
  const fineN = coarseN * 3;
  const bands = 2 + Math.round(density * 4) + comp.extraBands; // integer harmonic count
  // The grid lines alternate in sign, so a tile needs an even number of them.
  const evenGrid = (n: number) => (seamless ? 2 * Math.max(1, Math.round(n / 2)) : Math.round(n));
  const gridN = evenGrid((5 + density * 7) * comp.cells);
  const gridN2 = evenGrid((4 + density * 5) * comp.cells2);
  const shardN = Math.round((5 + density * 6) * comp.cells);
  const shardN2 = Math.round((5 + density * 6) * comp.cells2);
  const circuitN = Math.round((8 + density * 14) * comp.cells);
  const circuitN2 = Math.round((8 + density * 14) * comp.cells2);
  const slabs = Math.max(2, Math.round((3 + density * 5) * comp.cells));
  const heatN = Math.round(16 * comp.cells);
  const heatN2 = Math.round(8 * comp.cells2);
  const heatFreq = seamless ? Math.round(1 + density * 3) : 1 + density * 3;

  // Julia constants on this ring give a structured fractal, not a plain blob.
  const juliaAngle = cellHash(1, 2, seed) * TAU;
  const juliaRadius = 0.68 + 0.4 * cellHash(3, 4, seed);
  const juliaR = juliaRadius * Math.cos(juliaAngle);
  const juliaI = juliaRadius * Math.sin(juliaAngle);

  return (px, py) => {
    const u = px / w;
    const v = py / h;

    // Low-frequency harmonic field shared by all styles.
    const w1 = 0.5 * Math.sin(TAU * m * (a1 * u + b1 * v) + ph[0]) + 0.5 * Math.sin(TAU * m * (a2 * u + b2 * v) + ph[1]);
    const w2 = 0.5 * Math.cos(TAU * m * (a3 * u + b3 * v) + ph[2]) + 0.5 * Math.cos(TAU * m * (a4 * u + b4 * v) + ph[3]);

    // Heterogeneous pixel structure: some regions are coarse mosaics, some
    // get fine micro-pixels and some stay smooth flowing geometry.
    const region = 0.5 + 0.5 * Math.sin(TAU * m * (ra * u + rb * v) + ph[4]);
    const region2 = 0.5 + 0.5 * Math.cos(TAU * m * (ra2 * u + rb2 * v) + ph[5]);
    const coarseMix = smoothstep(0.4, 0.62, region - comp.blockBias) * (0.5 + 0.45 * density);
    const fineMix = smoothstep(0.55, 0.8, region2 - comp.blockBias) * (0.35 + 0.3 * density);
    const wMix = clamp01(coarseMix + fineMix);
    let fu: number;
    let fv: number;
    if (seamless) {
      // Tileable coordinates: all warp/quantisation happens on the unit
      // circle (fract), so the pattern is periodic in u and v.
      const bu = u + w1 * warpAmount;
      const bv = v + w2 * warpAmount;
      const nu = bu - Math.floor(bu);
      const nv = bv - Math.floor(bv);
      const qcu = (Math.floor(nu * coarseN) + 0.5) / coarseN;
      const qcv = (Math.floor(nv * coarseN) + 0.5) / coarseN;
      const qfu = (Math.floor(nu * fineN) + 0.5) / fineN;
      const qfv = (Math.floor(nv * fineN) + 0.5) / fineN;
      // Blocks only shift the coordinate inside a cell: where coarse and fine
      // blocks overlap (weights above 1) the tile edges still have to match.
      const overlap = 0.5 * Math.max(0, coarseMix + fineMix - 1);
      const su = nu + (qcu - nu) * coarseMix + (qfu - nu) * fineMix + overlap;
      const sv = nv + (qcv - nv) * coarseMix + (qfv - nv) * fineMix + overlap;
      fu = su - Math.floor(su);
      fv = sv - Math.floor(sv);
    } else {
      let su = u + w1 * warpAmount + drift * (v - 0.5);
      let sv = v + w2 * warpAmount - drift * (u - 0.5);
      const qcu = (Math.floor(u * coarseN) + 0.5) / coarseN;
      const qcv = (Math.floor(v * coarseN) + 0.5) / coarseN;
      const qfu = (Math.floor(u * fineN) + 0.5) / fineN;
      const qfv = (Math.floor(v * fineN) + 0.5) / fineN;
      const qx = qcu * coarseMix + qfu * fineMix;
      const qy = qcv * coarseMix + qfv * fineMix;
      su = su * (1 - wMix) + qx;
      sv = sv * (1 - wMix) + qy;
      fu = su;
      fv = sv;
    }
    let edgeFade = 1;
    if (centred) {
      // Move the chosen centre to the middle of the field.
      fu += 0.5 - centreU;
      fv += 0.5 - centreV;
      if (seamless) {
        fu -= Math.floor(fu);
        fv -= Math.floor(fv);
        // One centre per tile: it has to fade out before meeting its copies.
        edgeFade = smoothstep(0.5, 0.36, Math.max(Math.abs(fu - 0.5), Math.abs(fv - 0.5)));
      }
    } else {
      // Turn, stretch and move the whole drawing.
      const cu = fu - 0.5;
      const cv = fv - 0.5;
      fu = mapUU * cu + mapUV * cv + comp.offsetU;
      fv = mapVU * cu + mapVV * cv + comp.offsetV;
      if (seamless) {
        fu -= Math.floor(fu);
        fv -= Math.floor(fv);
      }
    }
    if (zoom !== 1) {
      fu *= zoom;
      fv *= zoom;
    }
    if (mo.amount > 0) {
      // The whole field bends as a travelling ripple.
      const bend = 0.06 * mo.wave(TAU * 2 * v) + 0.025 * mo.fast(TAU * 3 * u);
      fu += bend;
      fv += 0.05 * mo.wave(TAU * 2 * u + 1.9);
    }

    let t: number;
    let sharp: number;

    if (style === 'spectral') {
      const warp = comp.bend * Math.sin(TAU * comp.bandsU * fu * m + ph[6]);
      const ribbon = Math.sin(TAU * bands * fv * m + warp + ph[7]);
      const ribbon2 = Math.sin(TAU * (bands + comp.bandGap) * fv * m - 0.8 * warp + ph[8]);
      const flow = 0.5 + 0.5 * ribbon;
      t = Math.pow(flow, 1.35) * 0.75 + 0.18 * (0.5 + 0.5 * ribbon2);
      // Thin hot pink crest lines (sharp geometry break inside soft flow).
      sharp = Math.exp(-(ribbon * ribbon) / 0.012) * (0.35 + 0.65 * density);
      t = t * (0.75 + 0.25 * region) + sharp * 0.42;
      t += Math.sin(TAU * m * (fa1 * fu + fb1 * fv) + ph[9]) * 0.06;
    } else if (style === 'liquid') {
      const n1 = 0.55 * Math.sin(Math.PI * gridN * fu + 0.8 * w1 + ph[6]);
      const n2 = 0.55 * Math.sin(Math.PI * gridN2 * fv + 0.8 * w2 + ph[7]);
      const gx = Math.abs(Math.sin(Math.PI * gridN * fu + n1));
      const gy = Math.abs(Math.sin(Math.PI * gridN2 * fv + n2));
      const lines = Math.pow(1 - gx, 3) + Math.pow(1 - gy, 3);
      const cells = Math.pow(Math.max(0, 1 - (gx + gy) * 0.5), 2.2);
      const cellId = cellHash(Math.floor(fu * gridN), Math.floor(fv * gridN2), seed);
      t = lines * (0.36 + 0.22 * cellId) + cells * 0.34 + 0.1;
      // Intersections flare pink.
      sharp = Math.pow((1 - gx) * (1 - gy), 4) * (0.45 + 0.35 * density);
      t += sharp * 0.35;
    } else if (style === 'crystal') {
      fu += 0.18 * mo.wave(0.4);
      fv += 0.25 * mo.pulse();
      const cx = Math.floor(fu * shardN);
      const cy = Math.floor(fv * shardN2);
      const fx = fu * shardN - cx;
      const fy = fv * shardN2 - cy;
      const diag = fx + fy > 1 ? 1 : 0;
      const tx = diag ? 1 - fx : fx;
      const ty = diag ? 1 - fy : fy;
      const hsh = cellHash(cx, cy, seed);
      const hsh2 = cellHash(cx + 17, cy - 9, seed);
      const facet = 0.5 + 0.5 * Math.sin((tx * 2.2 + ty * 1.4) * Math.PI + ph[6] + hsh * 2);
      const edge = Math.min(tx, ty, diag ? fx + fy - 1 : 1 - fx - fy);
      t = 0.14 + 0.42 * hsh + 0.24 * facet * hsh2 + 0.08 * density;
      sharp = (Math.exp(-edge * edge * 160) + Math.exp(-(fx - fy) * (fx - fy) * 90)) * (0.3 + 0.4 * hsh2);
      t += sharp * 0.4;
    } else if (style === 'haze') {
      const soft =
        0.5 +
        0.22 * Math.sin(TAU * m * (fa1 * fu + fb1 * fv) + ph[6] + 0.8 * w1) +
        0.16 * Math.cos(TAU * m * (fa2 * fu + fb2 * fv) + ph[7]) +
        0.1 * Math.sin(TAU * m * (fa3 * fu + fb3 * fv) + ph[8]);
      const horizon = Math.exp(-Math.pow(Math.sin(TAU * (fv - 0.22 + 0.06 * w1)), 2) / 0.018);
      const glow = Math.exp(-Math.pow(Math.sin(TAU * (fu - 0.5 + 0.08 * w2)), 2) / 0.06);
      t = Math.pow(clamp01(soft), 1.5) * 0.62 + horizon * glow * 0.42;
      sharp = Math.exp(-Math.pow(Math.sin(TAU * (fv - 0.22 + 0.06 * w1)), 2) / 0.003) * 0.25 * density;
      t += sharp;
    } else if (style === 'circuit') {
      const cx = Math.floor(fu * circuitN);
      const cy = Math.floor(fv * circuitN2);
      const fx = fu * circuitN - cx;
      const fy = fv * circuitN2 - cy;
      const hsh = cellHash(cx, cy, seed);
      const hsh2 = cellHash(cx * 3 + 1, cy * 5 - 2, seed);
      const horiz = hsh < comp.balance;
      const lane = 0.2 + hsh2 * 0.6;
      const line = horiz ? Math.exp(-Math.pow((fy - lane) * 18, 2)) : Math.exp(-Math.pow((fx - lane) * 18, 2));
      const node = Math.exp(-((fx * fx + fy * fy) * 130));
      // Large powered zones give the board a layout, not only a fine texture.
      const power = smoothstep(
        0.35,
        0.75,
        0.5 + 0.3 * Math.sin(TAU * m * (fa1 * fu + fb1 * fv) + ph[6]) + 0.2 * Math.sin(TAU * m * (fa2 * fu + fb2 * fv) + ph[7]),
      );
      const bg = 0.04 + 0.1 * hsh + 0.2 * power;
      t = bg + line * (0.34 + 0.28 * hsh2) * (0.6 + 0.6 * power) + node * 0.42;
      if (run !== 0) {
        // Signals run along the lanes.
        const along = (horiz ? fu : fv) * TAU * 3 + hsh2 * TAU;
        t += line * 0.55 * mo.amount * (Math.sin(along - fastRun) - Math.sin(along));
      }
      sharp = Math.exp(-Math.pow((fx - lane) * 42, 2)) * (horiz ? 0.2 : 0) + Math.exp(-Math.pow((fy - lane) * 42, 2)) * (horiz ? 0 : 0.2);
      t += sharp * density;
    } else if (style === 'apocalypse') {
      // Fractal event-collapse: Mandelbrot-style iteration per pixel.
      const view = 3 * (0.5 + density) * comp.zoom;
      const pu = (fu - 0.5) * view;
      const pv = (fv - 0.5) * view;
      let zr = (pu * comp.cos - pv * comp.sin) * comp.stretch;
      let zi = (pu * comp.sin + pv * comp.cos) / comp.stretch;
      const cr = juliaR + 0.3 * mo.wave();
      const ci = juliaI + 0.6 * mo.pulse();
      let escaped = 12;
      let orbit = 0;
      let last = 0;
      for (let i = 0; i <= 12; i++) {
        const zr2 = zr * zr;
        const zi2 = zi * zi;
        if (zr2 + zi2 > 16) {
          // A fraction of a step instead of whole ones: no contour lines.
          const over = Math.log2(Math.log(zr2 + zi2) / LOG_16);
          escaped = Math.min(12, Math.max(0, i + 0.8 - over));
          orbit -= last * Math.min(1, over);
          break;
        }
        if (i === 12) break;
        const ziNew = 2 * zr * zi + ci;
        zr = zr2 - zi2 + cr;
        zi = ziNew;
        last = Math.abs(zr) + Math.abs(zi);
        orbit += last;
      }
      t = escaped / 12 + 0.15 * Math.sin(orbit * 0.01);
      sharp = Math.exp(-Math.pow(escaped - 6, 2) * 0.3) * 0.4;
      t += sharp;
      if (run !== 0) {
        // Collapse rings fall through the fractal's contour bands.
        const ring = Math.hypot(fu - 0.5, fv - 0.5) * TAU * 4 + escaped * 0.8;
        t += 0.22 * mo.amount * (Math.sin(ring + fastRun) - Math.sin(ring));
      }
    } else if (style === 'entropy') {
      // Thermodynamic heat-death: noise-based temperature field.
      const n1 = cellHash(Math.floor((fu + orbitX * 0.3) * heatN), Math.floor(fv * heatN2 * 2), seed);
      const n2 = cellHash(Math.floor(fu * heatN2), Math.floor((fv + orbitY * 0.3) * heatN), seed + 100);
      const heat = 0.5 + 0.5 * Math.sin(TAU * (fa1 * fu + fb1 * fv) * heatFreq + ph[6]);
      const cool = 0.5 + 0.5 * Math.cos(TAU * (fa2 * fu + fb2 * fv) * 2 + ph[7]);
      t = n1 * 0.3 + n2 * 0.2 + heat * 0.3 + cool * 0.2;
      sharp = Math.exp(-Math.pow(heat - 0.7, 2) * 20) * 0.35 * density;
      t += sharp;
    } else if (style === 'cataclysm') {
      // Chaotic wave superposition with integer frequencies for seamless tiling.
      let sum = 0;
      for (let i = 0; i < 5; i++) {
        sum += Math.sin(TAU * (fu * comp.waves[i][0] + fv * comp.waves[i][1]) * m + ph[6 + i] + i * 1.3 + (i === 4 ? run : 0));
      }
      sum /= 5;
      const shock = smoothstep(0.3, 0.7, sum);
      t = 0.5 + 0.5 * sum + shock * 0.3;
      sharp = Math.exp(-Math.pow(sum - 0.5, 2) * 30) * 0.4 * density;
      t += sharp;
    } else if (style === 'void') {
      // Radial singularity: distance-based distortion from random centre.
      const dx = fu - 0.5 - 0.15 * orbitX;
      const dy = fv - 0.5 - 0.15 * orbitY;
      const ex = (dx * comp.cos - dy * comp.sin) * comp.stretch;
      const ey = (dx * comp.sin + dy * comp.cos) / comp.stretch;
      const r = Math.sqrt(ex * ex + ey * ey);
      // Spiral arms fade out before the picture edge.
      const spiral = comp.arms * Math.atan2(ey, ex);
      const armMix = comp.arms > 0 ? 0.34 * smoothstep(0.7, 0.15, r) : 0;
      const distort = (0.3 + density * 0.5) / (r + 0.05);
      const swirl = distort * 0.5 + ph[6] + run;
      t =
        0.15 +
        0.5 * smoothstep(0.6, 0, r) +
        0.2 * Math.sin(r * comp.rings + swirl) +
        armMix * Math.sin(spiral + r * comp.rings * 0.6 + swirl);
      sharp = Math.exp(-r * r * 80) * 0.5;
      t += sharp;
    } else {
      // monolith
      const raw = fu + 0.08 * w1 + 0.2 * mo.wave(0.9);
      const coordU = seamless ? raw - Math.floor(raw) : raw;
      const k = Math.floor(coordU * slabs);
      const fx = coordU * slabs - k;
      const hsh = cellHash(k, 3, seed);
      const hsh2 = cellHash(k, 11, seed);
      const glow = 0.5 + 0.5 * Math.sin(TAU * m * (fa1 * fu + fb1 * fv) + ph[6] + k);
      const slash = Math.exp(
        -Math.pow(Math.sin(TAU * (fv * comp.bandGap + 0.35 * comp.bend * Math.sin(TAU * comp.bandsU * fu + ph[7]))), 2) / 0.02,
      );
      t = 0.1 + 0.34 * hsh + 0.22 * glow * hsh2 + 0.15 * smoothstep(0.65, 1, fx);
      sharp = (Math.exp(-Math.pow(fx, 2) * 160) + Math.exp(-Math.pow(fx - 1, 2) * 160)) * 0.35 + slash * 0.3;
      t += sharp * (0.5 + 0.5 * density);
    }

    if (edgeFade < 1) t = 0.1 + (t - 0.1) * edgeFade;

    // Fine digital geometry: sharp horizontal scan breaks + micro cell noise.
    let scan: number;
    if (seamless) {
      // Integer stripe count makes the scanline phase wrap exactly per tile.
      const q = Math.max(1, Math.round(60 + 40 * density));
      const quantV = Math.floor(v * q + 0.5) / q;
      scan = Math.sin(TAU * quantV * 64 + ph[10]);
    } else {
      scan = Math.sin(TAU * (Math.floor(v * (60 + 40 * density) + 0.5) / (60 + 40 * density)) * 64 + ph[10]);
    }
    const scanBreak = smoothstep(0.992, 0.998, scan) * density;
    t += scanBreak * 0.35;

    // Palette shift: hue < 50 pushes toward cold deep violet, > 50 toward pink.
    const cs = (p.hue - 50) / 50;
    t = clamp01(t + cs * 0.26 * (0.25 + 0.75 * t));
    // Posterisation of the block regions; it sets in gradually, so they have no outline.
    if (wMix > 0.2) {
      const q = Math.round(t * BLOCK_STEPS) / BLOCK_STEPS;
      t += (q - t) * clamp01(wMix * 0.8) * smoothstep(0.2, 0.4, wMix);
    }
    return t;
  };
}

/** Short text that is the same for equal backgrounds. */
export function backgroundSignature(p: Partial<BackgroundParams>): string {
  const n = normalizeBackgroundParams(p);
  return `${n.style}|${n.density}|${n.hue}|${n.grain}|${n.seamless}|${n.seed}`;
}
