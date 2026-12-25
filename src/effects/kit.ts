import { createNoise2D } from '../engine/glitchRng';
import type { Img } from './types';

/**
 * Shared tools of the effects: a small cached "reading" of the picture (brightness,
 * edges, shapes), smooth noise, glow and sampling. The reading is made at a
 * fixed size, so the preview and the full-size export see the same picture.
 */

/** A plane of numbers stretched over the whole picture. */
export interface Plane {
  w: number;
  h: number;
  d: Float32Array;
}

const plane = (w: number, h: number): Plane => ({ w, h, d: new Float32Array(w * h) });

/**
 * Box blur, repeated twice so that it looks smooth. The radius may be fractional, so
 * that small and large copies of a picture are blurred alike. The input is not changed.
 */
export function blur(src: Plane, radius: number, passes = 2): Plane {
  const { w, h } = src;
  let from = src.d;
  if (!(radius > 0.02)) return { w, h, d: from.slice() };
  const side = new Float32Array(w * h);
  let to = new Float32Array(w * h);
  const r = Math.floor(radius),
    part = radius - r;
  const rx = Math.min(r, w - 1),
    ry = Math.min(r, h - 1);
  const col = new Float32Array(w);
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < h; y++) {
      const o = y * w;
      const first = from[o],
        last = from[o + w - 1];
      let sum = first * rx;
      for (let x = 0; x < rx; x++) sum += from[o + x];
      const k = 1 / (2 * rx + 1 + 2 * part);
      for (let x = 0; x < w; x++) {
        sum += x + rx < w ? from[o + x + rx] : last;
        const a = x - rx - 1 >= 0 ? from[o + x - rx - 1] : first,
          b = x + rx + 1 < w ? from[o + x + rx + 1] : last;
        side[o + x] = (sum + part * (a + b)) * k;
        sum -= x - rx >= 0 ? from[o + x - rx] : first;
      }
    }
    const k = 1 / (2 * ry + 1 + 2 * part);
    const end = (h - 1) * w;
    for (let x = 0; x < w; x++) col[x] = side[x] * ry;
    for (let y = 0; y < ry; y++) for (let x = 0; x < w; x++) col[x] += side[y * w + x];
    for (let y = 0; y < h; y++) {
      const add = y + ry < h ? (y + ry) * w : end,
        next = y + ry + 1 < h ? (y + ry + 1) * w : end;
      const sub = y - ry >= 0 ? (y - ry) * w : 0,
        prev = y - ry - 1 >= 0 ? (y - ry - 1) * w : 0;
      const o = y * w;
      for (let x = 0; x < w; x++) {
        col[x] += side[add + x];
        to[o + x] = (col[x] + part * (side[next + x] + side[prev + x])) * k;
        col[x] -= side[sub + x];
      }
    }
    from = to;
    if (p + 1 < passes) to = new Float32Array(w * h);
  }
  return { w, h, d: from };
}

/** Blur radius whose window is `width` pixels of a 1000 px picture, at any real size. */
export const window1000 = (width: number, scale: number) => Math.max(0, (width * scale - 1) / 2);

interface Look {
  w: number;
  h: number;
  /** Small copy of the picture, 0..255. */
  r: Plane;
  g: Plane;
  b: Plane;
  /** Brightness 0..1, sharp and strongly smoothed. */
  lum: Plane;
  soft: Plane;
  /** Outlines 0..1, measured against the contrast of this very picture. */
  edge: Plane;
  /** How busy the surroundings are, 0..1. */
  busy: Plane;
  /** Direction towards the brighter side, length 0..1. */
  dx: Plane;
  dy: Plane;
  mean: number;
  /** Spread of brightness (standard deviation), 0..0.5. */
  spread: number;
}

const LOOK_SIDE = 320;
const looks = new WeakMap<Img, Look>();

export function look(img: Img): Look {
  const known = looks.get(img);
  if (known) return known;
  const { width: W, height: H, data: s } = img;
  const k = Math.min(1, LOOK_SIDE / Math.max(W, H));
  const w = Math.max(1, Math.round(W * k)),
    h = Math.max(1, Math.round(H * k));
  const n = w * h;
  const r = plane(w, h),
    g = plane(w, h),
    b = plane(w, h),
    lum = plane(w, h);
  const count = new Float32Array(n);
  const xs = Int32Array.from({ length: W }, (_, x) => Math.min(w - 1, Math.floor(((x + 0.5) * w) / W)));
  for (let y = 0; y < H; y++) {
    const row = Math.min(h - 1, Math.floor(((y + 0.5) * h) / H)) * w;
    for (let x = 0, i = y * W * 4; x < W; x++, i += 4) {
      const c = row + xs[x];
      r.d[c] += s[i];
      g.d[c] += s[i + 1];
      b.d[c] += s[i + 2];
      count[c]++;
    }
  }
  let sum = 0,
    sq = 0;
  for (let c = 0; c < n; c++) {
    const q = 1 / Math.max(1, count[c]);
    r.d[c] *= q;
    g.d[c] *= q;
    b.d[c] *= q;
    const l = (0.299 * r.d[c] + 0.587 * g.d[c] + 0.114 * b.d[c]) / 255;
    lum.d[c] = l;
    sum += l;
    sq += l * l;
  }
  const mean = sum / n;
  const long = Math.max(w, h);
  const near = blur(lum, long / 320, 1);
  const soft = blur(lum, long / 40);
  const edge = plane(w, h),
    dx = plane(w, h),
    dy = plane(w, h);
  const shape = blur(lum, long / 64);
  let power = 0,
    turn = 0;
  for (let y = 0; y < h; y++) {
    const up = Math.max(0, y - 1) * w,
      down = Math.min(h - 1, y + 1) * w;
    for (let x = 0; x < w; x++) {
      const c = y * w + x,
        a = Math.max(0, x - 1),
        e = Math.min(w - 1, x + 1);
      const gx = near.d[y * w + e] - near.d[y * w + a],
        gy = near.d[down + x] - near.d[up + x];
      const m = Math.sqrt(gx * gx + gy * gy);
      edge.d[c] = m;
      power += m * m;
      const sx = shape.d[y * w + e] - shape.d[y * w + a],
        sy = shape.d[down + x] - shape.d[up + x];
      dx.d[c] = sx;
      dy.d[c] = sy;
      turn += sx * sx + sy * sy;
    }
  }
  const unit = 1 / (1.5 * Math.sqrt(power / n) + 0.01);
  const shy = 0.7 * Math.sqrt(turn / n) + 0.0015;
  for (let c = 0; c < n; c++) {
    edge.d[c] = 1 - Math.exp(-edge.d[c] * unit);
    const q = 1 / (Math.sqrt(dx.d[c] ** 2 + dy.d[c] ** 2) + shy);
    dx.d[c] *= q;
    dy.d[c] *= q;
  }
  const busy = blur(edge, long / 48);
  const out: Look = {
    w,
    h,
    r,
    g,
    b,
    lum,
    soft,
    edge,
    busy,
    dx,
    dy,
    mean,
    spread: Math.sqrt(Math.max(0, sq / n - mean * mean)),
  };
  looks.set(img, out);
  return out;
}

const rankings = new WeakMap<Img, Float32Array>();

/** The brightness (0..255) that a share (0..1) of the picture stays below. */
export function brightnessAt(img: Img, share: number): number {
  let ranked = rankings.get(img);
  if (!ranked) rankings.set(img, (ranked = look(img).lum.d.slice().sort()));
  return 255 * ranked[Math.round(Math.min(1, Math.max(0, share)) * (ranked.length - 1))];
}

/** Value at u, v (0..1 across the picture), smoothly interpolated. */
export function at(p: Plane, u: number, v: number): number {
  const { w, h, d } = p;
  let x = u * w - 0.5,
    y = v * h - 0.5;
  x = x < 0 ? 0 : x > w - 1 ? w - 1 : x;
  y = y < 0 ? 0 : y > h - 1 ? h - 1 : y;
  const x0 = x | 0,
    y0 = y | 0;
  const x1 = x0 + 1 < w ? x0 + 1 : x0,
    o = y0 * w,
    q = y0 + 1 < h ? o + w : o;
  const fx = x - x0,
    fy = y - y0;
  const a = d[o + x0] + (d[o + x1] - d[o + x0]) * fx;
  const b = d[q + x0] + (d[q + x1] - d[q + x0]) * fx;
  return a + (b - a) * fy;
}

/** One picture row (of W pixels) read from a plane; much faster than `at` per pixel. */
export function row(p: Plane, y: number, W: number, H: number, out: Float32Array): Float32Array {
  const { w, h, d } = p;
  let gy = ((y + 0.5) * h) / H - 0.5;
  gy = gy < 0 ? 0 : gy > h - 1 ? h - 1 : gy;
  const y0 = gy | 0,
    fy = gy - y0;
  const o = y0 * w,
    q = y0 + 1 < h ? o + w : o;
  const step = w / W;
  let gx = 0.5 * step - 0.5;
  for (let x = 0; x < W; x++, gx += step) {
    const cx = gx < 0 ? 0 : gx > w - 1 ? w - 1 : gx;
    const x0 = cx | 0,
      x1 = x0 + 1 < w ? x0 + 1 : x0,
      fx = cx - x0;
    const a = d[o + x0] + (d[o + x1] - d[o + x0]) * fx;
    out[x] = a + (d[q + x0] + (d[q + x1] - d[q + x0]) * fx - a) * fy;
  }
  return out;
}

/** A grid with the proportions of the picture, filled by `f(u, v)`. */
export function field(img: Img, side: number, f: (u: number, v: number) => number): Plane {
  const k = side / Math.max(img.width, img.height);
  const out = plane(Math.max(2, Math.round(img.width * k)), Math.max(2, Math.round(img.height * k)));
  for (let y = 0, c = 0; y < out.h; y++) {
    for (let x = 0; x < out.w; x++, c++) out.d[c] = f((x + 0.5) / out.w, (y + 0.5) / out.h);
  }
  return out;
}

const noises = new Map<string, (x: number, y: number) => number>();

/** Smooth 2D noise in about [-1, 1]; the tables are kept between calls. */
export function smoothNoise(seed: number, salt: string): (x: number, y: number) => number {
  const key = `${seed}::${salt}`;
  let f = noises.get(key);
  if (!f) {
    if (noises.size > 60) noises.clear();
    noises.set(key, (f = createNoise2D(key)));
  }
  return f;
}

/** Cloudy noise made of three octaves, about [-1, 1]. */
export function clouds(seed: number, salt: string): (x: number, y: number) => number {
  const f = smoothNoise(seed, salt);
  return (x, y) => f(x, y) + 0.5 * f(x * 2.03 + 9.1, y * 2.03 + 3.7) + 0.25 * f(x * 4.1 + 31.3, y * 4.1 + 17.9);
}

interface Glow {
  r: Plane;
  g: Plane;
  b: Plane;
}

/** Light spreading from the parts brighter than `from` (0..1); `size` is a share of the long side. */
export function glow(img: Img, from: number, size: number): Glow {
  const l = look(img);
  const r = plane(l.w, l.h),
    g = plane(l.w, l.h),
    b = plane(l.w, l.h);
  for (let c = 0; c < r.d.length; c++) {
    const k = ease((l.lum.d[c] - from) / Math.max(0.05, 1 - from));
    r.d[c] = l.r.d[c] * k;
    g.d[c] = l.g.d[c] * k;
    b.d[c] = l.b.d[c] * k;
  }
  const radius = Math.max(1, size * Math.max(l.w, l.h));
  return { r: blur(r, radius), g: blur(g, radius), b: blur(b, radius) };
}

/** Smooth step from 0 to 1 that also clamps. */
export function ease(t: number): number {
  return t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);
}

/** Opacity 0..1 that rises quickly at first and still grows a little at the end. */
export function firstFast(opacity: number): number {
  const k = Math.min(1, Math.max(0, opacity));
  return (1.4 * k) / (k + 0.4);
}

/** Bilinear rgba read in pixel-centre coordinates; the border colour continues outside. */
export function tap(img: Img, x: number, y: number, out: Float32Array): void {
  const { width: w, height: h, data: s } = img;
  const cx = x < 0 ? 0 : x > w - 1 ? w - 1 : x,
    cy = y < 0 ? 0 : y > h - 1 ? h - 1 : y;
  const x0 = cx | 0,
    y0 = cy | 0;
  const right = x0 + 1 < w ? 4 : 0,
    down = y0 + 1 < h ? w * 4 : 0;
  const fx = cx - x0,
    fy = cy - y0;
  const a = (y0 * w + x0) * 4;
  const wa = (1 - fx) * (1 - fy),
    wb = fx * (1 - fy),
    wc = (1 - fx) * fy,
    wd = fx * fy;
  for (let k = 0; k < 4; k++) {
    out[k] = s[a + k] * wa + s[a + right + k] * wb + s[a + down + k] * wc + s[a + right + down + k] * wd;
  }
}

/** Same for a single channel. */
export function tap1(img: Img, x: number, y: number, k: number): number {
  const { width: w, height: h, data: s } = img;
  const cx = x < 0 ? 0 : x > w - 1 ? w - 1 : x,
    cy = y < 0 ? 0 : y > h - 1 ? h - 1 : y;
  const x0 = cx | 0,
    y0 = cy | 0;
  const right = x0 + 1 < w ? 4 : 0,
    down = y0 + 1 < h ? w * 4 : 0;
  const fx = cx - x0,
    fy = cy - y0;
  const a = (y0 * w + x0) * 4 + k;
  const p = s[a] + (s[a + right] - s[a]) * fx;
  return p + (s[a + down] + (s[a + right + down] - s[a + down]) * fx - p) * fy;
}

/** Colour table of 256 steps from evenly spaced stops. */
export function ramp(stops: readonly (readonly number[])[]): Float32Array {
  const lut = new Float32Array(256 * 3);
  for (let i = 0; i < 256; i++) {
    const f = (i / 255) * (stops.length - 1);
    const k = Math.min(stops.length - 2, Math.floor(f));
    for (let c = 0; c < 3; c++) lut[i * 3 + c] = stops[k][c] + (stops[k + 1][c] - stops[k][c]) * (f - k);
  }
  return lut;
}

/** Offset of a colour in a `ramp` table. */
export const rampAt = (t: number) => (t <= 0 ? 0 : t >= 1 ? 255 : (t * 255 + 0.5) | 0) * 3;

/** Lays light over a colour without burning it out. */
export const screen = (a: number, b: number) => (b <= 0 ? a : b >= 255 ? 255 : a + b - (a * b) / 255);

/** Average colours of the cells of a grid that starts at (ox, oy). */
interface Cells {
  cols: number;
  rows: number;
  /** Cell column / row of every pixel. */
  xs: Int32Array;
  ys: Int32Array;
  /** rgba of every cell. */
  c: Float32Array;
}

/** `block` keeps the numbering aligned, so that groups of `block` cells stay together. */
export function cells(img: Img, size: number, ox = 0, oy = 0, block = 1): Cells {
  const { width: w, height: h, data: s } = img;
  const axis = (n: number, o: number) => {
    const base = Math.floor((0.5 - o) / size / block) * block;
    return Int32Array.from({ length: n }, (_, i) => Math.floor((i + 0.5 - o) / size) - base);
  };
  const xs = axis(w, ox),
    ys = axis(h, oy);
  const cols = Math.ceil((xs[w - 1] + 1) / block) * block,
    rows = Math.ceil((ys[h - 1] + 1) / block) * block;
  const c = new Float32Array(cols * rows * 4),
    n = new Float32Array(cols * rows);
  for (let y = 0, i = 0; y < h; y++) {
    const o = ys[y] * cols;
    for (let x = 0; x < w; x++, i += 4) {
      const k = o + xs[x],
        j = k * 4;
      c[j] += s[i];
      c[j + 1] += s[i + 1];
      c[j + 2] += s[i + 2];
      c[j + 3] += s[i + 3];
      n[k]++;
    }
  }
  for (let k = 0; k < n.length; k++) {
    // Cells outside the picture have no pixels; they are marked by a negative alpha.
    if (n[k] === 0) c[k * 4 + 3] = -1;
    else for (let q = 0; q < 4; q++) c[k * 4 + q] /= n[k];
  }
  return { cols, rows, xs, ys, c };
}
