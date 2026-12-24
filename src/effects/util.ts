import { hash2 } from '../engine/prng';
import type { Img } from './types';

export function createImg(width: number, height: number): Img {
  return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}

export function cloneImg(src: Img): Img {
  return { width: src.width, height: src.height, data: new Uint8ClampedArray(src.data) };
}

export function lum(r: number, g: number, b: number): number {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

/**
 * Size in pixels for a "pixels at 1000 px long side" parameter.
 * Deliberately fractional: cell edges then fall at the same relative positions at any resolution,
 * so the full-size export lines up with the downscaled preview.
 */
export function px(value: number, scale: number, min = 1): number {
  return Math.max(min, value * scale);
}

/**
 * How much of pixel [i, i+1) is covered by repeating lines of width `thick` every `period` pixels.
 * Gives anti-aliased lines whose relative thickness is the same at any resolution.
 */
export function lineCoverage(i: number, period: number, thick: number): number {
  const o = i - Math.floor(i / period) * period;
  const first = Math.max(0, Math.min(o + 1, thick) - o);
  const next = Math.max(0, Math.min(o + 1, period + thick) - Math.max(o, period));
  return Math.min(1, first + next);
}

export function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

/** Clamp a parameter value to a range; non-finite input falls back to `fallback`. */
export function num(v: unknown, fallback: number, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  return v < min ? min : v > max ? max : v;
}

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Folds any value into [0, 1] as a triangle wave, so palette travel has no hard seam. */
export function mirror01(v: number): number {
  const m = v - Math.floor(v / 2) * 2;
  return m > 1 ? 2 - m : m;
}

/** Index of a variation: a value of 1 and up picks it by hand, 0 lets the seed choose. */
export function pickVariant(value: number, count: number, seed: number, salt: number): number {
  const v = Math.round(num(value, 0, 0, count));
  return v > 0 ? v - 1 : Math.min(count - 1, Math.floor(hash2(seed | 0, salt, 7) * count));
}
