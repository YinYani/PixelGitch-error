import type { Rng } from '../engine/glitchRng';

/**
 * A fractal is a function over the picture plane. The long side of the frame is
 * x (or y) in [-1, 1]; the camera is already part of the function.
 *
 * It fills `out`:
 *   out[0] tone   any real number; later spread evenly over the palette
 *   out[1] line   0..1 closeness to the fractal set itself (thin bright structure)
 *   out[2] shade  0..1 light on the relief, 0.6 is neutral
 *   out[3] body   0..1 how much of the pixel belongs to the drawing, 0 is empty space
 */
export type Sampler = (x: number, y: number, out: Float64Array) => void;

export const TAU = Math.PI * 2;
export const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** Turns, scales and moves the picture plane into the plane of the formula. */
interface Camera {
  cx: number;
  cy: number;
  /** Half of the long side in formula units. */
  scale: number;
  angle: number;
}

export function withCamera(cam: Camera, sample: Sampler): Sampler {
  const c = Math.cos(cam.angle) * cam.scale;
  const s = Math.sin(cam.angle) * cam.scale;
  const { cx, cy } = cam;
  return (x, y, out) => sample(cx + x * c - y * s, cy + x * s + y * c, out);
}

/** How close the camera is now; samplers read it for the width of lines and the number of steps. */
export interface Closeness {
  closer: number;
  /** The same in doublings. */
  levels: number;
}
export function closeness(): { near: Closeness; focus: (closer: number) => void } {
  const near = { closer: 1, levels: 0 };
  return { near, focus: (closer) => void ((near.closer = closer), (near.levels = Math.max(0, Math.log2(closer)))) };
}

/** Log-uniform random number: every zoom level is equally likely. */
export const logRange = (rng: Rng, a: number, b: number) => Math.exp(rng.range(Math.log(a), Math.log(b)));

/** Light from the upper left on a surface with the given slope. */
export function relief(gx: number, gy: number, lx = -0.6, ly = -0.65): number {
  const n = 1 / Math.sqrt(1 + gx * gx + gy * gy);
  return clamp01((0.75 - (gx * lx + gy * ly)) * n * 0.8);
}

/** Bilinear read of a square grid that covers [-1, 1]². Outside it is zero. */
export function gridRead(grid: Float32Array, n: number, x: number, y: number): number {
  const fx = (x * 0.5 + 0.5) * n - 0.5;
  const fy = (y * 0.5 + 0.5) * n - 0.5;
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  if (ix < 0 || iy < 0 || ix >= n - 1 || iy >= n - 1) return 0;
  const tx = fx - ix;
  const ty = fy - iy;
  const i = iy * n + ix;
  const a = grid[i] + (grid[i + 1] - grid[i]) * tx;
  const b = grid[i + n] + (grid[i + n + 1] - grid[i + n]) * tx;
  return a + (b - a) * ty;
}

/** Folds the plane into [-1, 1] by reflection, so a finite picture has no outer edge. */
export function foldUnit(v: number): number {
  let t = (v + 1) * 0.25;
  t -= Math.floor(t);
  return t < 0.5 ? t * 4 - 1 : 3 - t * 4;
}

const HASH_X = 374761393;
const HASH_Y = 668265263;
export function hash(x: number, y: number, seed: number): number {
  let h = (Math.imul(x | 0, HASH_X) + Math.imul(y | 0, HASH_Y) + Math.imul(seed | 0, 362437)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  h = Math.imul(h, 2246822519);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

/** Value noise in [-1, 1] with its exact gradient: out = [value, d/dx, d/dy]. */
export function noiseGrad(x: number, y: number, seed: number, out: Float64Array): void {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const du = 30 * fx * fx * (fx * (fx - 2) + 1);
  const dv = 30 * fy * fy * (fy * (fy - 2) + 1);
  const a = hash(ix, iy, seed);
  const b = hash(ix + 1, iy, seed) - a;
  const c = hash(ix, iy + 1, seed) - a;
  const d = hash(ix + 1, iy + 1, seed) - a - b - c;
  out[0] = 2 * (a + b * u + c * v + d * u * v) - 1;
  out[1] = 2 * du * (b + d * v);
  out[2] = 2 * dv * (c + d * u);
}

/**
 * For every cell of a grid the index of the nearest seed cell (or -1 if there are
 * none): the exact Euclidean feature transform of Felzenszwalb and Huttenlocher.
 */
function nearestFeature(owner: Int32Array, n: number): Int32Array {
  const INF = 1e12;
  const dist = new Float64Array(n * n);
  const feat = new Int32Array(n * n);
  const f = new Float64Array(n);
  const g = new Int32Array(n);
  const v = new Int32Array(n);
  const z = new Float64Array(n + 1);
  const pass = (read: (q: number) => void, write: (q: number, d: number, k: number) => void) => {
    read(0);
    let k = 0;
    v[0] = 0;
    z[0] = -INF;
    z[1] = INF;
    for (let q = 1; q < n; q++) {
      let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * (q - v[k]));
      while (s <= z[k]) {
        k--;
        s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * (q - v[k]));
      }
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < n; q++) {
      while (z[k + 1] < q) k++;
      const p = v[k];
      write(q, (q - p) * (q - p) + f[p], g[p]);
    }
  };
  for (let x = 0; x < n; x++) {
    pass(
      () => {
        for (let y = 0; y < n; y++) {
          const o = owner[y * n + x];
          f[y] = o < 0 ? INF : 0;
          g[y] = o;
        }
      },
      (y, d, o) => {
        dist[y * n + x] = d;
        feat[y * n + x] = o;
      },
    );
  }
  for (let y = 0; y < n; y++) {
    const row = y * n;
    pass(
      () => {
        for (let x = 0; x < n; x++) {
          f[x] = dist[row + x];
          g[x] = feat[row + x];
        }
      },
      (x, _d, o) => {
        feat[row + x] = o;
      },
    );
  }
  return feat;
}

/** A drawing made of straight segments: x0, y0, x1, y1 for each, plus its tone. */
export interface Segments {
  xy: Float32Array;
  tone: Float32Array;
  count: number;
}

export function polyline(points: ArrayLike<number>): Segments {
  const count = points.length / 2 - 1;
  const xy = new Float32Array(count * 4);
  const tone = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    for (let k = 0; k < 4; k++) xy[i * 4 + k] = points[i * 2 + k];
    tone[i] = i / count;
  }
  return { xy, tone, count };
}

/** Scales a drawing into [-size, size]² keeping its proportions. */
export function fitSegments(seg: Segments, size = 0.96): Segments {
  let x0 = Infinity,
    x1 = -Infinity,
    y0 = Infinity,
    y1 = -Infinity;
  const { xy, count } = seg;
  for (let i = 0; i < count * 4; i += 2) {
    if (xy[i] < x0) x0 = xy[i];
    if (xy[i] > x1) x1 = xy[i];
    if (xy[i + 1] < y0) y0 = xy[i + 1];
    if (xy[i + 1] > y1) y1 = xy[i + 1];
  }
  const k = (2 * size) / Math.max(x1 - x0, y1 - y0, 1e-9);
  for (let i = 0; i < count * 4; i += 2) {
    xy[i] = (xy[i] - (x0 + x1) / 2) * k;
    xy[i + 1] = (xy[i + 1] - (y0 + y1) / 2) * k;
  }
  return seg;
}

/**
 * Exact distance to a drawing of thousands of segments. A grid remembers the
 * nearest segment of every node; a sample measures the true distance to the
 * candidates of the four nodes around it, so lines stay sharp at any size.
 * `out` receives [distance, tone, side].
 */
export function segmentField(seg: Segments, n = 1024): (x: number, y: number, out: Float64Array) => void {
  const owner = new Int32Array(n * n).fill(-1);
  const { xy, tone, count } = seg;
  const cell = (v: number) => Math.min(n - 1, Math.max(0, Math.floor((v * 0.5 + 0.5) * n)));
  for (let i = 0; i < count; i++) {
    const o = i * 4;
    const dx = xy[o + 2] - xy[o];
    const dy = xy[o + 3] - xy[o + 1];
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) * n * 0.75));
    for (let s = 0; s <= steps; s++) owner[cell(xy[o + 1] + (dy * s) / steps) * n + cell(xy[o] + (dx * s) / steps)] = i;
  }
  const feat = nearestFeature(owner, n);
  return (x, y, out) => {
    const fx = (x * 0.5 + 0.5) * n - 0.5;
    const fy = (y * 0.5 + 0.5) * n - 0.5;
    const ix = fx < 0 ? 0 : fx >= n - 1 ? n - 2 : Math.floor(fx);
    const iy = fy < 0 ? 0 : fy >= n - 1 ? n - 2 : Math.floor(fy);
    let best = 1e9;
    let bestTone = 0;
    let side = 0;
    let last = -1;
    for (let k = 0; k < 4; k++) {
      const i = feat[(iy + (k >> 1)) * n + ix + (k & 1)];
      if (i === last || i < 0) continue;
      last = i;
      const o = i * 4;
      const ax = xy[o];
      const ay = xy[o + 1];
      const dx = xy[o + 2] - ax;
      const dy = xy[o + 3] - ay;
      const len = dx * dx + dy * dy;
      const t = len > 0 ? clamp01(((x - ax) * dx + (y - ay) * dy) / len) : 0;
      const ex = x - ax - dx * t;
      const ey = y - ay - dy * t;
      const d = ex * ex + ey * ey;
      if (d < best) {
        best = d;
        bestTone = tone[i];
        side = dx * ey - dy * ex;
      }
    }
    out[0] = Math.sqrt(best);
    out[1] = bestTone;
    out[2] = side;
  };
}

/** Accumulates points of an orbit; density and the average colour of each cell. */
export class Density {
  readonly hits: Float32Array;
  readonly tint: Float32Array;
  points = 0;
  constructor(readonly n: number) {
    this.hits = new Float32Array(n * n);
    this.tint = new Float32Array(n * n);
  }

  add(x: number, y: number, tone: number): void {
    this.points++;
    const n = this.n;
    const fx = (x * 0.5 + 0.5) * n - 0.5;
    const fy = (y * 0.5 + 0.5) * n - 0.5;
    if (!(fx >= 0 && fy >= 0 && fx < n - 1 && fy < n - 1)) return;
    const ix = fx | 0;
    const iy = fy | 0;
    const tx = fx - ix;
    const ty = fy - iy;
    const i = iy * n + ix;
    const a = (1 - tx) * (1 - ty);
    const b = tx * (1 - ty);
    const c = (1 - tx) * ty;
    const d = tx * ty;
    const { hits, tint } = this;
    hits[i] += a;
    hits[i + 1] += b;
    hits[i + n] += c;
    hits[i + n + 1] += d;
    tint[i] += a * tone;
    tint[i + 1] += b * tone;
    tint[i + n] += c * tone;
    tint[i + n + 1] += d * tone;
  }

  /**
   * Log-density display. A little of the average of ever wider neighbourhoods is
   * mixed in: it hides the sampling grain and gives a natural glow.
   */
  sampler(fine = false): Sampler {
    const n = this.n;
    const { hits, tint } = this;
    const lit = new Float32Array(n * n);
    let sum = 0;
    let used = 0;
    for (let i = 0; i < hits.length; i++)
      if (hits[i] > 0) {
        sum += hits[i];
        used++;
      }
    const mean = sum / Math.max(1, used);
    // Where points are few, single dots are noise: there the average around them counts.
    const near = fine ? blur(hits, n, 1) : hits;
    for (let i = 0; i < hits.length; i++) {
      const trust = fine ? smooth(0.5, 4, near[i]) : 1;
      lit[i] = Math.log1p((mix(near[i], hits[i], trust) / mean) * 2.2);
      tint[i] = hits[i] > 0 ? tint[i] / hits[i] : 0;
    }
    const glow = blur(lit, n, Math.max(2, Math.round(n / 90)));
    // Spread colours into empty cells so that interpolation has no black fringe.
    const weight = new Float32Array(n * n);
    const carried = new Float32Array(n * n);
    for (let i = 0; i < hits.length; i++)
      if (hits[i] > 0) {
        weight[i] = 1;
        carried[i] = tint[i];
      }
    const r = Math.max(2, Math.round(n / 60));
    const bw = blur(weight, n, r);
    const bc = blur(carried, n, r);
    for (let i = 0; i < hits.length; i++) if (hits[i] <= 0) tint[i] = bw[i] > 1e-6 ? bc[i] / bw[i] : 0;
    const e = 2 / n;
    return (x, y, out) => {
      const d = gridRead(lit, n, x, y);
      const g = gridRead(glow, n, x, y);
      const gx = gridRead(glow, n, x + e, y) - gridRead(glow, n, x - e, y);
      const gy = gridRead(glow, n, x, y + e) - gridRead(glow, n, x, y - e);
      out[0] = gridRead(tint, n, x, y) + 0.22 * d;
      out[1] = clamp01(d * 0.42 - 0.35);
      out[2] = clamp01(0.3 + 0.35 * d + 0.5 * (relief(gx * 6, gy * 6) - 0.6));
      out[3] = clamp01(1 - Math.exp(-1.6 * d - 1.1 * g));
    };
  }
}

/** Two box blurs in each direction, close to a Gaussian. */
export function blur(src: Float32Array, n: number, r: number): Float32Array {
  let a = src.slice();
  let b = new Float32Array(n * n);
  const k = 1 / (2 * r + 1);
  for (let round = 0; round < 2; round++) {
    for (let axis = 0; axis < 2; axis++) {
      const step = axis === 0 ? 1 : n;
      const line = axis === 0 ? n : 1;
      for (let j = 0; j < n; j++) {
        const base = j * line;
        let sum = 0;
        for (let i = -r; i <= r; i++) if (i >= 0 && i < n) sum += a[base + i * step];
        for (let i = 0; i < n; i++) {
          b[base + i * step] = sum * k;
          const out = i - r;
          const into = i + r + 1;
          if (out >= 0) sum -= a[base + out * step];
          if (into < n) sum += a[base + into * step];
        }
      }
      [a, b] = [b, a];
    }
  }
  return a;
}

/** The picture itself, not a rough one for judging: extra care that must not change which candidate wins. */
export const isFinal = (detail: number) => detail >= 1;

/** What a fractal hands to the renderer. */
export interface Built {
  sample: Sampler;
  /** Human-readable numbers of this instance, shown with the recipe. */
  note?: string;
  /** The camera came this many times closer than it was built for: finer lines, more steps. */
  focus?: (closer: number) => void;
}

/**
 * `detail` ≥ 1 grows the resolution of point clouds for large exports. `shape`
 * bends the formula itself, for formulas that `swaying` numbers would make jump;
 * whole numbers are the original.
 */
export type Build = (rng: Rng, detail: number, shape?: number) => Built;

/** How far `swaying` numbers go from their places, as a share of their range. */
const SWAY = 0.05;

/** The same random numbers, but those of ranges sway around their places; after `phase` 1 all are back. */
export function swaying(rng: Rng, phase: number): Rng {
  let count = 0;
  return {
    ...rng,
    range: (min, max) => {
      const own = hash(count++, 11, 5);
      let u = rng.next() + SWAY * (Math.sin(TAU * (phase + own)) - Math.sin(TAU * own));
      u = u < 0 ? -u : u > 1 ? 2 - u : u;
      return min + u * (max - min);
    },
    fork: (salt) => swaying(rng.fork(salt), phase),
  };
}
