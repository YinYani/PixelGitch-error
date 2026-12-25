import type { Rng } from '../engine/glitchRng';
import { Density, isFinal, logRange, TAU, type Build, type Built } from './core';
import { randomRotation } from './solids';

const gridSize = (detail: number) => Math.round(900 * Math.min(2.4, detail));
const pointCount = (detail: number) => Math.round(1.7e6 * Math.min(2.4, detail) ** 2);

interface Cloud {
  /** Writes the next point: out = [x, y, tone]. */
  next: (out: Float64Array) => void;
  /** Starts again from the same state. */
  reset: () => void;
}

/** Runs an orbit twice: first to find where it lives, then to collect its density. */
export function drawCloud(cloud: Cloud, rng: Rng, detail: number, zoom: [number, number]): Built {
  const p = new Float64Array(3);
  const xs: number[] = [],
    ys: number[] = [],
    ts: number[] = [];
  cloud.reset();
  for (let i = 0; i < 60; i++) cloud.next(p);
  for (let i = 0; i < 24000; i++) {
    cloud.next(p);
    if (i % 4 === 0) {
      xs.push(p[0]);
      ys.push(p[1]);
      ts.push(p[2]);
    }
  }
  const span = (v: number[]) => {
    const s = v.slice().sort((a, b) => a - b);
    return [s[Math.floor(s.length * 0.004)], s[Math.floor(s.length * 0.996)]];
  };
  const [x0, x1] = span(xs),
    [y0, y1] = span(ys),
    [t0, t1] = span(ts);
  // The camera is part of the projection, so zooming in does not lose points per cell.
  const angle = rng.range(0, TAU);
  const c = Math.cos(angle),
    s = Math.sin(angle);
  const k = 1.9 / Math.max(x1 - x0, y1 - y0, 1e-9);
  const pick = rng.int(0, xs.length - 1);
  const zoomK = logRange(rng, zoom[0], zoom[1]);
  const pull = Math.max(0, 1 - 1 / zoomK) * 0.7;
  const mx = (x0 + x1) / 2,
    my = (y0 + y1) / 2;
  const cx = mx + (xs[pick] - mx) * pull,
    cy = my + (ys[pick] - my) * pull;
  const grid = new Density(gridSize(detail));
  const kt = 1.6 / (t1 - t0 || 1);
  const total = pointCount(detail);
  for (let i = 0; i < total; i++) {
    cloud.next(p);
    const x = (p[0] - cx) * k * zoomK,
      y = (p[1] - cy) * k * zoomK;
    grid.add(x * c - y * s, x * s + y * c, (p[2] - t0) * kt);
  }
  return { sample: grid.sampler(isFinal(detail)) };
}

/** A flow dx/dt = f(x) solved with the classic Runge–Kutta step and seen from a random side. */
function flowCloud(rng: Rng, dt: number, start: number[], f: (x: number, y: number, z: number, d: Float64Array) => void): Cloud {
  const m = randomRotation(rng);
  let x = 0,
    y = 0,
    z = 0;
  const a = new Float64Array(3),
    b = new Float64Array(3),
    c = new Float64Array(3),
    d = new Float64Array(3);
  return {
    reset: () => {
      [x, y, z] = start;
      for (let i = 0; i < 6000; i++) step();
    },
    next: (out) => {
      step();
      out[0] = m[0] * x + m[1] * y + m[2] * z;
      out[1] = m[3] * x + m[4] * y + m[5] * z;
      // Colour = speed of the flow plus depth.
      out[2] = Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]) * 0.6 + (m[6] * x + m[7] * y + m[8] * z);
    },
  };
  function step() {
    const h = dt / 2;
    f(x, y, z, a);
    f(x + a[0] * h, y + a[1] * h, z + a[2] * h, b);
    f(x + b[0] * h, y + b[1] * h, z + b[2] * h, c);
    f(x + c[0] * dt, y + c[1] * dt, z + c[2] * dt, d);
    const k = dt / 6;
    x += (a[0] + 2 * b[0] + 2 * c[0] + d[0]) * k;
    y += (a[1] + 2 * b[1] + 2 * c[1] + d[1]) * k;
    z += (a[2] + 2 * b[2] + 2 * c[2] + d[2]) * k;
  }
}

export const lorenz: Build = (rng, detail) => {
  const sigma = rng.range(9, 12),
    rho = rng.range(27, 46),
    beta = rng.range(2.2, 3);
  const cloud = flowCloud(rng, 0.004, [1, 1, 20], (x, y, z, d) => {
    d[0] = sigma * (y - x);
    d[1] = x * (rho - z) - y;
    d[2] = x * y - beta * z;
  });
  return { ...drawCloud(cloud, rng, detail, [1.1, 3]), note: `σ = ${sigma.toFixed(1)}, ρ = ${rho.toFixed(1)}, β = ${beta.toFixed(2)}` };
};

export const rossler: Build = (rng, detail) => {
  const a = rng.range(0.16, 0.24),
    b = rng.range(0.15, 0.3),
    c = rng.range(5.2, 9);
  const cloud = flowCloud(rng, 0.014, [1, 1, 0], (x, y, z, d) => {
    d[0] = -y - z;
    d[1] = x + a * y;
    d[2] = b + z * (x - c);
  });
  return { ...drawCloud(cloud, rng, detail, [1.1, 3]), note: `a = ${a.toFixed(2)}, b = ${b.toFixed(2)}, c = ${c.toFixed(1)}` };
};

export const aizawa: Build = (rng, detail) => {
  const a = rng.range(0.9, 0.97),
    b = 0.7,
    c = rng.range(0.55, 0.65),
    dd = 3.5,
    e = rng.range(0.2, 0.28),
    f = 0.1;
  const cloud = flowCloud(rng, 0.008, [0.1, 0, 0], (x, y, z, d) => {
    d[0] = (z - b) * x - dd * y;
    d[1] = dd * x + (z - b) * y;
    d[2] = c + a * z - (z * z * z) / 3 - (x * x + y * y) * (1 + e * z) + f * z * x * x * x;
  });
  return { ...drawCloud(cloud, rng, detail, [1.1, 2.8]), note: `a = ${a.toFixed(3)}, c = ${c.toFixed(3)}, e = ${e.toFixed(3)}` };
};

/** Clifford attractor: x′ = sin(a·y) + c·cos(a·x), y′ = sin(b·x) + d·cos(b·y). */
export const clifford: Build = (rng, detail) => {
  let a = 1.7,
    b = 1.7,
    c = 0.6,
    d = 1.2;
  // Keep only parameters whose orbit is chaotic and wide.
  for (let tries = 0; tries < 60; tries++) {
    a = rng.range(1.2, 2.2) * (rng.next() < 0.5 ? -1 : 1);
    b = rng.range(1.2, 2.2) * (rng.next() < 0.5 ? -1 : 1);
    c = rng.range(-1.3, 1.3);
    d = rng.range(-1.3, 1.3);
    if (cliffordSpread(a, b, c, d) > 260) break;
  }
  let x = 0.1,
    y = 0.1;
  const cloud: Cloud = {
    reset: () => {
      x = 0.1;
      y = 0.1;
    },
    next: (out) => {
      const nx = Math.sin(a * y) + c * Math.cos(a * x);
      const ny = Math.sin(b * x) + d * Math.cos(b * y);
      out[2] = Math.hypot(nx - x, ny - y);
      out[0] = x = nx;
      out[1] = y = ny;
    },
  };
  return { ...drawCloud(cloud, rng, detail, [1, 2.6]), note: [a, b, c, d].map((v) => v.toFixed(2)).join(', ') };
};

/** Number of different cells of a 32×32 net that a short orbit visits. */
export function cliffordSpread(a: number, b: number, c: number, d: number): number {
  const seen = new Uint8Array(1024);
  let x = 0.1,
    y = 0.1,
    count = 0;
  for (let i = 0; i < 3000; i++) {
    const nx = Math.sin(a * y) + c * Math.cos(a * x);
    y = Math.sin(b * x) + d * Math.cos(b * y);
    x = nx;
    if (i < 100) continue;
    const k = Math.min(31, Math.floor((x + 2.4) * 6.6)) * 32 + Math.min(31, Math.floor((y + 2.4) * 6.6));
    if (!seen[k]) {
      seen[k] = 1;
      count++;
    }
  }
  return count;
}

/** Affine map x′ = a·x + b·y + e, y′ = c·x + d·y + f. */
export type Affine = readonly [a: number, b: number, c: number, d: number, e: number, f: number];

/**
 * Hutchinson's theorem: a finite family of contractions has exactly one compact
 * set with K = f₁(K) ∪ … ∪ fₙ(K). The family here is random; the chaos game with
 * probabilities |det fᵢ| draws its invariant measure.
 */
export const hutchinson: Build = (rng, detail) => {
  const count = rng.int(3, 5);
  const maps: Affine[] = [];
  const weights: number[] = [];
  for (let i = 0; i < count; i++) {
    const angle = rng.range(0, TAU);
    const s = rng.range(0.42, 0.78),
      t = rng.range(0.3, 0.72) * (rng.next() < 0.3 ? -1 : 1);
    const skew = rng.range(-0.35, 0.35);
    const c = Math.cos(angle),
      n = Math.sin(angle);
    const place = (TAU * i) / count + rng.range(-0.4, 0.4);
    maps.push([s * c, -t * n + skew * t * c, s * n, t * c + skew * t * n, 0.75 * Math.cos(place), 0.75 * Math.sin(place)]);
    weights.push(Math.abs(s * t) + 0.02);
  }
  const sum = weights.reduce((p, w) => p + w, 0);
  const limits = weights.map((_, i) => weights.slice(0, i + 1).reduce((p, w) => p + w, 0) / sum);
  const dice = rng.fork('dice');
  let x = 0,
    y = 0,
    tone = 0;
  const cloud: Cloud = {
    reset: () => {
      x = y = tone = 0;
    },
    next: (out) => {
      const r = dice.next();
      let i = 0;
      while (r > limits[i] && i < count - 1) i++;
      const m = maps[i];
      const nx = m[0] * x + m[1] * y + m[4];
      y = m[2] * x + m[3] * y + m[5];
      x = nx;
      // The address of the point: its latest maps, the newest one first.
      tone = (tone + i) / 2;
      out[0] = x;
      out[1] = y;
      out[2] = tone;
    },
  };
  return { ...drawCloud(cloud, rng, detail, [1, 2.4]), note: `K = f₁(K) ∪ … ∪ f${'₀₁₂₃₄₅'[count]}(K)` };
};
