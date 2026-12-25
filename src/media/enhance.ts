import type { Img } from '../effects/types';
import { resample, withPixels } from './resample';

/**
 * Ordinary (not AI) picture improvement. Every step can be switched off, works on
 * a copy, and leaves transparency alone.
 */

export const ENHANCE_STEPS = ['jpeg', 'denoise', 'deblur', 'lighting', 'detail', 'sharpen', 'contrast', 'color', 'brightness'] as const;
export type EnhanceStep = (typeof ENHANCE_STEPS)[number];
export type UpscaleFactor = 1 | 2 | 4 | 8;

export interface EnhanceSettings {
  /** 0..200 %: scales all the steps together. */
  strength: number;
  on: Record<EnhanceStep, boolean>;
  /** 0..100; contrast, colour and brightness go from -100 to 100. */
  amount: Record<EnhanceStep, number>;
  upscale: UpscaleFactor;
  /** What a moving picture is saved as; null = GIF for a GIF, WebP for the others. */
  movie: 'gif' | 'webp' | null;
}

export const SIGNED_STEPS: EnhanceStep[] = ['contrast', 'color', 'brightness'];

/** The biggest result the app will make, in pixels. */
export const MAX_OUTPUT_PIXELS = 64_000_000;

export const defaultEnhance = (): EnhanceSettings => ({
  strength: 100,
  on: {
    jpeg: false,
    denoise: true,
    deblur: false,
    lighting: false,
    detail: true,
    sharpen: true,
    contrast: false,
    color: false,
    brightness: false,
  },
  amount: { jpeg: 50, denoise: 30, deblur: 40, lighting: 40, detail: 30, sharpen: 35, contrast: 15, color: 15, brightness: 10 },
  upscale: 1,
  movie: null,
});

type Plane = Float32Array;

/** Mean over a (2r+1)² window, edges repeated. */
function boxBlur(src: Plane, w: number, h: number, r: number): Plane {
  const n = 2 * r + 1;
  const mid = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = 0;
    for (let k = -r; k <= r; k++) sum += src[row + Math.min(w - 1, Math.max(0, k))];
    for (let x = 0; x < w; x++) {
      mid[row + x] = sum / n;
      sum += src[row + Math.min(w - 1, x + r + 1)] - src[row + Math.max(0, x - r)];
    }
  }
  const sums = new Float64Array(w);
  for (let k = -r; k <= r; k++) {
    const row = Math.min(h - 1, Math.max(0, k)) * w;
    for (let x = 0; x < w; x++) sums[x] += mid[row + x];
  }
  for (let y = 0; y < h; y++) {
    const add = Math.min(h - 1, y + r + 1) * w;
    const sub = Math.max(0, y - r) * w;
    for (let x = 0; x < w; x++) {
      out[y * w + x] = sums[x] / n;
      sums[x] += mid[add + x] - mid[sub + x];
    }
  }
  return out;
}

function gauss(src: Plane, w: number, h: number, sigma: number): Plane {
  const r = Math.max(1, Math.ceil(sigma * 2.5));
  const k = Float32Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * sigma * sigma)));
  const total = k.reduce((a, b) => a + b, 0);
  for (let i = 0; i < k.length; i++) k[i] /= total;
  const mid = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = 0;
      for (let i = -r; i <= r; i++) v += src[y * w + Math.min(w - 1, Math.max(0, x + i))] * k[i + r];
      mid[y * w + x] = v;
    }
  }
  for (let i = -r; i <= r; i++) {
    const weight = k[i + r];
    for (let y = 0; y < h; y++) {
      const from = Math.min(h - 1, Math.max(0, y + i)) * w;
      const to = y * w;
      for (let x = 0; x < w; x++) out[to + x] += mid[from + x] * weight;
    }
  }
  return out;
}

/** Self-guided filter: flattens variation weaker than `noise`, keeps edges. */
function guided(src: Plane, w: number, h: number, r: number, noise: number): Plane {
  const mean = boxBlur(src, w, h, r);
  const a = new Float32Array(src.length);
  for (let i = 0; i < a.length; i++) a[i] = src[i] * src[i];
  const square = boxBlur(a, w, h, r);
  const b = new Float32Array(src.length);
  const eps = noise * noise;
  for (let i = 0; i < a.length; i++) {
    const variance = Math.max(0, square[i] - mean[i] * mean[i]);
    a[i] = variance / (variance + eps);
    b[i] = mean[i] * (1 - a[i]);
  }
  const ma = boxBlur(a, w, h, r);
  const mb = boxBlur(b, w, h, r);
  for (let i = 0; i < ma.length; i++) ma[i] = ma[i] * src[i] + mb[i];
  return ma;
}

/** Smooths the steps on the 8×8 grid where they are too weak to be real edges. */
function deblock(p: Plane, w: number, h: number, k: number): void {
  const limit = 4 + 20 * k;
  const line = (at: number, step: number) => {
    const a = p[at - step];
    const b = p[at];
    const jump = b - a;
    const inside = Math.max(Math.abs(a - p[at - 2 * step]), Math.abs(p[at + step] - b));
    // A block edge is a step between two calm sides.
    if (Math.abs(jump) >= limit || Math.abs(jump) <= inside) return;
    const fix = jump * Math.min(1, k * 1.5);
    p[at - 2 * step] += fix * 0.125;
    p[at - step] += fix * 0.375;
    p[at] -= fix * 0.375;
    p[at + step] -= fix * 0.125;
  };
  for (let y = 0; y < h; y++) for (let x = 8; x < w - 1; x += 8) line(y * w + x, 1);
  for (let y = 8; y < h - 1; y += 8) for (let x = 0; x < w; x++) line(y * w + x, w);
}

/** Richardson–Lucy: looks for the picture that, once blurred, gives the one we have. */
function deconvolve(p: Plane, w: number, h: number, sigma: number, rounds: number, progress: (v: number) => void): Plane {
  let guess = p.slice();
  const ratio = new Float32Array(p.length);
  for (let n = 0; n < rounds; n++) {
    const blurred = gauss(guess, w, h, sigma);
    for (let i = 0; i < p.length; i++) ratio[i] = (p[i] + 1) / (blurred[i] + 1);
    const fix = gauss(ratio, w, h, sigma);
    const next = new Float32Array(p.length);
    for (let i = 0; i < p.length; i++) next[i] = guess[i] * Math.min(1.6, Math.max(0.6, fix[i]));
    guess = next;
    progress((n + 1) / rounds);
  }
  return guess;
}

/** `detail` added on top, held near the local range so that edges get no halo. */
function addDetail(p: Plane, detail: (i: number) => number, w: number, h: number, slack: number): Plane {
  const out = new Float32Array(p.length);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - 1);
    const y1 = Math.min(h - 1, y + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - 1);
      const x1 = Math.min(w - 1, x + 1);
      let lo = 255;
      let hi = 0;
      for (let v = y0; v <= y1; v++) {
        for (let u = x0; u <= x1; u++) {
          const q = p[v * w + u];
          if (q < lo) lo = q;
          if (q > hi) hi = q;
        }
      }
      const i = y * w + x;
      out[i] = Math.min(hi + slack, Math.max(lo - slack, p[i] + detail(i)));
    }
  }
  return out;
}

export function enhance(src: Img, settings: EnhanceSettings, progress: (v: number) => void = () => {}): Img {
  const { width: w, height: h } = src;
  if (w * h * settings.upscale ** 2 > MAX_OUTPUT_PIXELS) throw new Error('memory');
  const power = settings.strength / 100;
  const k = (step: EnhanceStep) => (settings.on[step] ? Math.min(2, Math.max(-2, (settings.amount[step] / 100) * power)) : 0);
  const steps = ENHANCE_STEPS.filter((s) => k(s) !== 0);
  const total = steps.length + (settings.upscale > 1 ? 1 : 0) || 1;
  let finished = 0;
  const part = (v: number) => progress((finished + v) / total);
  const next = () => {
    finished++;
    part(0);
  };

  let img = withPixels(src, new Uint8ClampedArray(src.data));
  if (steps.length) {
    const n = w * h;
    const s = src.data;
    let Y: Plane = new Float32Array(n);
    let U: Plane = new Float32Array(n);
    let V: Plane = new Float32Array(n);
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      Y[i] = 0.299 * s[p] + 0.587 * s[p + 1] + 0.114 * s[p + 2];
      U[i] = s[p + 2] - Y[i];
      V[i] = s[p] - Y[i];
    }
    const jpeg = k('jpeg');
    if (jpeg) {
      deblock(Y, w, h, jpeg);
      Y = guided(Y, w, h, 2, 1 + 5 * jpeg);
      // JPEG stores colour at half size, so its blocks are twice as big.
      U = guided(U, w, h, 4, 2 + 14 * jpeg);
      V = guided(V, w, h, 4, 2 + 14 * jpeg);
      next();
    }
    const noise = k('denoise');
    if (noise) {
      Y = guided(Y, w, h, 2, 22 * noise);
      part(0.4);
      // Colour noise is ugly and colour detail is hardly seen: clean it harder.
      U = guided(U, w, h, 4, 40 * noise);
      V = guided(V, w, h, 4, 40 * noise);
      next();
    }
    const blur = k('deblur');
    if (blur) {
      Y = deconvolve(Y, w, h, 0.6 + 1.2 * Math.min(1, blur), Math.round(4 + 8 * Math.min(1, blur)), part);
      next();
    }
    const light = k('lighting');
    if (light) {
      const base = guided(Y, w, h, Math.max(4, Math.round(Math.max(w, h) / 24)), 40);
      for (let i = 0; i < n; i++) {
        const b = Math.min(1, Math.max(0, base[i] / 255));
        // Lifts the dark areas and calms the brightest, moving detail along with them.
        const target = b + light * (0.9 * b * (1 - b) ** 3 - 0.25 * b ** 4 * (1 - b)) * 1.6;
        const gain = (target + 0.02) / (b + 0.02);
        Y[i] *= gain;
        U[i] *= gain;
        V[i] *= gain;
      }
      next();
    }
    const detail = k('detail');
    if (detail) {
      const fine = guided(Y, w, h, 2, 12);
      const coarse = guided(Y, w, h, 8, 18);
      const from = Y;
      Y = addDetail(from, (i) => detail * (1.6 * (from[i] - fine[i]) + 0.8 * (fine[i] - coarse[i])), w, h, 6 + 20 * detail);
      next();
    }
    const sharp = k('sharpen');
    if (sharp) {
      const soft = gauss(Y, w, h, 1);
      const from = Y;
      Y = addDetail(
        from,
        (i) => {
          const d = from[i] - soft[i];
          // Very small differences are noise, not edges.
          return Math.abs(d) < 0.8 ? 0 : d * 2.2 * sharp;
        },
        w,
        h,
        3 + 14 * sharp,
      );
      next();
    }
    const contrast = k('contrast');
    if (contrast) {
      for (let i = 0; i < n; i++) {
        const v = Math.min(1, Math.max(0, Y[i] / 255));
        // An S-curve keeps black and white where they are.
        Y[i] += 255 * contrast * 0.9 * v * (1 - v) * (2 * v - 1);
      }
      next();
    }
    const color = k('color');
    if (color) {
      for (let i = 0; i < n; i++) {
        const now = Math.max(Math.abs(U[i]), Math.abs(V[i])) / 128;
        // Pale colours gain more than ones that are strong already.
        const gain = Math.max(0, color > 0 ? 1 + color * (1.4 - Math.min(1, now)) : 1 + color);
        U[i] *= gain;
        V[i] *= gain;
      }
      next();
    }
    const bright = k('brightness');
    if (bright) {
      const gamma = 2 ** -bright;
      for (let i = 0; i < n; i++) {
        const old = Math.max(0, Y[i]);
        const now = 255 * Math.min(1, old / 255) ** gamma;
        const gain = (now + 1) / (old + 1);
        Y[i] = now;
        U[i] *= gain;
        V[i] *= gain;
      }
      next();
    }
    const d = img.data;
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      const y = Y[i];
      const r = y + V[i];
      const b = y + U[i];
      d[p] = r;
      d[p + 1] = (y - 0.299 * r - 0.114 * b) / 0.587;
      d[p + 2] = b;
    }
  }
  if (settings.upscale > 1) img = resample(img, w * settings.upscale, h * settings.upscale, part);
  progress(1);
  return img;
}
