import type { Rng } from '../engine/glitchRng';
import {
  clamp01,
  fitSegments,
  gridRead,
  hash,
  logRange,
  noiseGrad,
  relief,
  TAU,
  withCamera,
  type Build,
  type Sampler,
  type Segments,
} from './core';
import { aimAt, inkSampler } from './curves';

/**
 * Fractional Brownian surface: octaves of noise whose amplitude falls as 2^(−H·k).
 * Level lines of such a surface have dimension 2 − H, the surface itself 3 − H.
 */
export function brownianField(seed: number, hurst: number, octaves: number) {
  const n = new Float64Array(3);
  const gain = 2 ** -hurst;
  return (x: number, y: number, out: Float64Array) => {
    let amp = 1,
      freq = 1,
      v = 0,
      gx = 0,
      gy = 0;
    for (let i = 0; i < octaves; i++) {
      noiseGrad(x * freq + i * 17.3, y * freq - i * 9.1, seed + i, n);
      v += amp * n[0];
      // Slopes of the finest octaves would only make the light noisy.
      const soft = (amp * freq) / (1 + i * 0.35);
      gx += soft * n[1];
      gy += soft * n[2];
      amp *= gain;
      freq *= 2;
    }
    out[0] = v;
    out[1] = gx;
    out[2] = gy;
  };
}

export const brownian: Build = (rng) => {
  const h = rng.range(0.45, 0.95);
  const field = brownianField(rng.int(0, 1e9), h, 10);
  const f = new Float64Array(3);
  const lines = rng.range(1.5, 6);
  const light = rng.range(0.12, 0.3);
  const sample: Sampler = (x, y, out) => {
    field(x, y, f);
    const level = f[0] * lines;
    const near = Math.abs(level - Math.round(level));
    const slope = Math.hypot(f[1], f[2]) * lines + 0.2;
    out[0] = f[0] * 2;
    out[1] = Math.exp(-near / (slope * 0.006)) * 0.7;
    out[2] = relief(f[1] * light, f[2] * light);
    out[3] = 1;
  };
  const cam = { cx: rng.range(-50, 50), cy: rng.range(-50, 50), scale: logRange(rng, 0.8, 2.6), angle: rng.range(0, TAU) };
  return { sample: withCamera(cam, sample), note: `H = ${h.toFixed(2)}, D = ${(3 - h).toFixed(2)}` };
};

/** Path of a random walker; the tone is the time. Its dimension in the plane is 2. */
function walkSegments(rng: Rng, walkers: number, steps: number, lattice: number): Segments {
  const xy = new Float32Array(walkers * steps * 4);
  const tone = new Float32Array(walkers * steps);
  let o = 0;
  for (let w = 0; w < walkers; w++) {
    let x = rng.range(-1, 1) * Math.sqrt(steps) * 0.5 * (walkers > 1 ? 1 : 0);
    let y = rng.range(-1, 1) * Math.sqrt(steps) * 0.5 * (walkers > 1 ? 1 : 0);
    x = Math.round(x);
    y = Math.round(y);
    for (let i = 0; i < steps; i++, o++) {
      const angle = lattice ? (TAU * rng.int(0, lattice - 1)) / lattice : rng.range(0, TAU);
      const nx = x + Math.cos(angle),
        ny = y + Math.sin(angle);
      xy[o * 4] = x;
      xy[o * 4 + 1] = y;
      xy[o * 4 + 2] = nx;
      xy[o * 4 + 3] = ny;
      tone[o] = (w + i / steps) / walkers;
      x = nx;
      y = ny;
    }
  }
  return { xy, tone, count: o };
}

export const randomWalk: Build = (rng) => {
  const walkers = rng.int(1, 6);
  const lattice = rng.pick([0, 4, 6, 8]);
  const steps = Math.round(rng.range(9000, 22000) / walkers);
  const seg = fitSegments(walkSegments(rng, walkers, steps, lattice));
  const gap = Math.hypot(seg.xy[2] - seg.xy[0], seg.xy[3] - seg.xy[1]);
  return {
    sample: withCamera(aimAt(seg, rng, 0.25, 0.7), inkSampler(seg, rng, Math.max(0.004, gap * 1.1))),
    note: `${walkers} × ${steps}`,
  };
};

const P_CRITICAL = 0.592746;

/**
 * Site percolation: every cell is open with probability p near the critical value
 * 0.592746, where clusters are fractal (D = 91/48). A breadth-first search gives
 * the walking distance inside each cluster.
 */
function percolationClusters(rng: Rng, n: number, p: number) {
  const open = new Uint8Array(n * n);
  for (let i = 0; i < open.length; i++) open[i] = rng.next() < p ? 1 : 0;
  const label = new Int32Array(n * n).fill(-1);
  const steps = new Int32Array(n * n);
  const sizes: number[] = [];
  const reach: number[] = [];
  const queue = new Int32Array(n * n);
  // Scan from the middle outwards in a fixed shuffled order: big clusters get inner sources.
  for (let k = 0, at = (n * n) >> 1; k < n * n; k++, at = (at + 7919) % (n * n)) {
    if (!open[at] || label[at] >= 0) continue;
    const id = sizes.length;
    let head = 0,
      tail = 0;
    queue[tail++] = at;
    label[at] = id;
    while (head < tail) {
      const i = queue[head++];
      const x = i % n;
      const next = [x > 0 ? i - 1 : -1, x < n - 1 ? i + 1 : -1, i - n, i + n];
      for (const j of next) {
        if (j < 0 || j >= n * n || !open[j] || label[j] >= 0) continue;
        label[j] = id;
        steps[j] = steps[i] + 1;
        queue[tail++] = j;
      }
    }
    sizes.push(tail);
    reach.push(steps[queue[tail - 1]]);
  }
  return { label, steps, sizes, reach };
}

export const percolation: Build = (rng) => {
  const n = 420;
  const p = P_CRITICAL + rng.range(-0.012, 0.035);
  const { label, steps, sizes } = percolationClusters(rng, n, p);
  const salt = rng.int(0, 1e9);
  const pace = rng.range(0.006, 0.02);
  const sample: Sampler = (x, y, out) => {
    const u = (x * 0.5 + 0.5) * n,
      v = (y * 0.5 + 0.5) * n;
    const i = Math.min(n - 1, Math.max(0, Math.floor(u))),
      j = Math.min(n - 1, Math.max(0, Math.floor(v)));
    const at = j * n + i;
    const id = label[at];
    const fx = u - i,
      fy = v - j;
    if (id < 0) {
      out[0] = 0;
      out[1] = 0;
      out[2] = 0.3;
      out[3] = 0.12;
      return;
    }
    // Walls where the neighbour cell is closed.
    const same = (k: number, inside: boolean) => inside && label[k] === id;
    let wall = 1;
    if (!same(at - 1, i > 0)) wall = Math.min(wall, fx);
    if (!same(at + 1, i < n - 1)) wall = Math.min(wall, 1 - fx);
    if (!same(at - n, j > 0)) wall = Math.min(wall, fy);
    if (!same(at + n, j < n - 1)) wall = Math.min(wall, 1 - fy);
    const big = clamp01(Math.log(sizes[id]) / 9);
    out[0] = steps[at] * pace + hash(id, 7, salt) * 1.6;
    out[1] = big > 0.85 && wall < 0.16 ? 0.35 : 0;
    out[2] = (0.3 + 0.45 * big) * (0.72 + 0.4 * Math.min(1, wall * 3)) + 0.06 * (1 - fy);
    out[3] = 0.4 + 0.6 * big;
  };
  const cam = {
    cx: rng.range(-0.3, 0.3),
    cy: rng.range(-0.3, 0.3),
    scale: logRange(rng, 0.2, 0.62),
    angle: rng.next() < 0.5 ? 0 : rng.range(0, TAU),
  };
  return { sample: withCamera(cam, sample), note: `p = ${p.toFixed(4)}, ${n}×${n}` };
};

/**
 * Diffusion-limited aggregation (Witten and Sander): walkers come from far away
 * and stick to the first particle they touch. Every particle remembers the one it
 * stuck to, so the cluster is drawn as a tree of branches.
 */
function dlaTree(rng: Rng, particles: number, seeds: number): Segments {
  const n = 640;
  const half = n / 2;
  const owner = new Int32Array(n * n).fill(-1);
  const px = new Int32Array(particles + seeds),
    py = new Int32Array(particles + seeds);
  const parent = new Int32Array(particles + seeds).fill(-1);
  // Marks 8×8 blocks near the cluster: elsewhere a walker may jump 8 cells at once
  // (a walk leaves a circle through a uniformly random point of it).
  const m = n >> 3;
  const busy = new Uint8Array(m * m);
  const occupy = (x: number, y: number) => {
    const bx = x >> 3,
      by = y >> 3;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) busy[(by + j) * m + bx + i] = 1;
  };
  let count = 0;
  let radius = 3;
  for (let s = 0; s < seeds; s++) {
    const angle = rng.range(0, TAU);
    const r = seeds > 1 ? rng.range(20, 90) : 0;
    px[count] = Math.round(half + r * Math.cos(angle));
    py[count] = Math.round(half + r * Math.sin(angle));
    owner[py[count] * n + px[count]] = count;
    occupy(px[count], py[count]);
    radius = Math.max(radius, r + 2);
    count++;
  }
  const next = rng.next;
  const limit = half - 8;
  while (count < particles + seeds && radius < limit - 6) {
    const launch = radius + 4;
    let angle = next() * TAU;
    let x = Math.round(half + launch * Math.cos(angle)),
      y = Math.round(half + launch * Math.sin(angle));
    for (;;) {
      const dx = x - half,
        dy = y - half;
      const r = Math.sqrt(dx * dx + dy * dy);
      if (r > launch + 2) {
        // Outside nothing can happen before the walker crosses the empty ring.
        if (r > launch * 2 + 40) {
          angle = next() * TAU;
          x = Math.round(half + launch * Math.cos(angle));
          y = Math.round(half + launch * Math.sin(angle));
          continue;
        }
        angle = next() * TAU;
        const hop = r - radius - 1;
        x = Math.round(x + hop * Math.cos(angle));
        y = Math.round(y + hop * Math.sin(angle));
        continue;
      }
      if (!busy[(y >> 3) * m + (x >> 3)]) {
        const a = next() * TAU;
        x = Math.round(x + 8 * Math.cos(a));
        y = Math.round(y + 8 * Math.sin(a));
        continue;
      }
      const at = y * n + x;
      const near =
        owner[at - 1] >= 0 ? owner[at - 1] : owner[at + 1] >= 0 ? owner[at + 1] : owner[at - n] >= 0 ? owner[at - n] : owner[at + n];
      if (near >= 0 && owner[at] < 0) {
        owner[at] = count;
        occupy(x, y);
        px[count] = x;
        py[count] = y;
        parent[count] = near;
        count++;
        if (r > radius) radius = r;
        break;
      }
      const step = (next() * 4) | 0;
      if (step === 0) x++;
      else if (step === 1) x--;
      else if (step === 2) y++;
      else y--;
    }
  }
  const xy: number[] = [];
  const tone: number[] = [];
  for (let i = 0; i < count; i++) {
    if (parent[i] < 0) continue;
    xy.push(px[i], py[i], px[parent[i]], py[parent[i]]);
    tone.push(Math.sqrt(i / count));
  }
  return { xy: Float32Array.from(xy), tone: Float32Array.from(tone), count: tone.length };
}

export const dla: Build = (rng) => {
  const seeds = rng.next() < 0.6 ? 1 : rng.int(2, 5);
  const seg = fitSegments(dlaTree(rng, 9000, seeds));
  const gap = Math.hypot(seg.xy[2] - seg.xy[0], seg.xy[3] - seg.xy[1]);
  const cam = aimAt(seg, rng, 0.35, 0.78);
  return { sample: withCamera(cam, inkSampler(seg, rng, gap * 2)), note: `N = ${seg.count}` };
};

/** Eden growth: a random free neighbour of the colony becomes occupied at every step. */
function edenAges(rng: Rng, n: number, seeds: number): { age: Float32Array; colony: Uint8Array } {
  const age = new Float32Array(n * n).fill(-1);
  const colony = new Uint8Array(n * n);
  const rim: number[] = [];
  const listed = new Uint8Array(n * n);
  const push = (i: number, c: number) => {
    const x = i % n;
    for (const j of [x > 0 ? i - 1 : -1, x < n - 1 ? i + 1 : -1, i - n, i + n]) {
      if (j < 0 || j >= n * n || age[j] >= 0 || listed[j]) continue;
      listed[j] = 1;
      colony[j] = c;
      rim.push(j);
    }
  };
  for (let s = 0; s < seeds; s++) {
    const i = rng.int(Math.floor(n * 0.15), Math.floor(n * 0.85)) * n + rng.int(Math.floor(n * 0.15), Math.floor(n * 0.85));
    age[i] = 0;
    colony[i] = s;
    push(i, s);
  }
  const total = n * n;
  for (let t = 1; rim.length && t < total; t++) {
    const k = (rng.next() * rim.length) | 0;
    const i = rim[k];
    rim[k] = rim[rim.length - 1];
    rim.pop();
    age[i] = Math.sqrt(t / total);
    push(i, colony[i]);
  }
  return { age, colony };
}

export const eden: Build = (rng) => {
  const n = 460;
  const seeds = rng.int(1, 7);
  const { age, colony } = edenAges(rng, n, seeds);
  const rings = rng.range(5, 16);
  const e = 2.2 / n;
  const sample: Sampler = (x, y, out) => {
    const a = gridRead(age, n, x, y);
    const gx = gridRead(age, n, x + e, y) - gridRead(age, n, x - e, y);
    const gy = gridRead(age, n, x, y + e) - gridRead(age, n, x, y - e);
    const i = Math.min(n - 1, Math.max(0, Math.floor((x * 0.5 + 0.5) * n)));
    const j = Math.min(n - 1, Math.max(0, Math.floor((y * 0.5 + 0.5) * n)));
    const t = a * rings;
    const f = t - Math.floor(t);
    out[0] = a * 2.2 + (Math.floor(t) & 1) * 0.35 + colony[j * n + i] * 0.8;
    out[1] = f > 0.86 ? (f - 0.86) * 5 : 0;
    out[2] = clamp01(relief(gx * 34, gy * 34) * (0.75 + 0.35 * f));
    out[3] = 1;
  };
  const cam = { cx: rng.range(-0.2, 0.2), cy: rng.range(-0.2, 0.2), scale: rng.range(0.3, 0.66), angle: rng.range(0, TAU) };
  return { sample: withCamera(cam, sample), note: `N = ${n * n}` };
};

/**
 * First-passage percolation: the Eden model in a medium. `cost` says how slowly a
 * place is overgrown; the result is the arrival time of the front.
 */
export function arrivalTimes(cost: Float32Array, n: number, sources: readonly number[]): Float32Array {
  const time = new Float32Array(n * n).fill(Infinity);
  const heapKey = new Float32Array(n * n * 5 + 16);
  const heapAt = new Int32Array(n * n * 5 + 16);
  let size = 0;
  const push = (key: number, at: number) => {
    let i = size++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heapKey[p] <= key) break;
      heapKey[i] = heapKey[p];
      heapAt[i] = heapAt[p];
      i = p;
    }
    heapKey[i] = key;
    heapAt[i] = at;
  };
  for (const s of sources) {
    time[s] = 0;
    push(0, s);
  }
  while (size > 0) {
    const key = heapKey[0];
    const at = heapAt[0];
    const lk = heapKey[--size];
    const la = heapAt[size];
    let i = 0;
    for (;;) {
      let c = 2 * i + 1;
      if (c >= size) break;
      if (c + 1 < size && heapKey[c + 1] < heapKey[c]) c++;
      if (heapKey[c] >= lk) break;
      heapKey[i] = heapKey[c];
      heapAt[i] = heapAt[c];
      i = c;
    }
    heapKey[i] = lk;
    heapAt[i] = la;
    if (key > time[at]) continue;
    const x = at % n;
    for (let k = 0; k < 4; k++) {
      const j = k === 0 ? (x > 0 ? at - 1 : -1) : k === 1 ? (x < n - 1 ? at + 1 : -1) : k === 2 ? at - n : at + n;
      if (j < 0 || j >= n * n) continue;
      const t = Math.fround(key + cost[j]);
      if (t < time[j]) {
        time[j] = t;
        push(t, j);
      }
    }
  }
  return time;
}
