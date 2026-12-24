import { fitSegments, clamp01, logRange, polyline, relief, TAU, withCamera, type Build, type Sampler } from './core';
import { aimAt, inkSampler } from './curves';

/**
 * Weierstrass function in two variables (Ausloos and Berman): plane waves whose
 * frequency grows as γⁿ while the amplitude falls as γ^((D−3)n). Continuous
 * everywhere, smooth nowhere, with surface dimension D.
 */
export const weierstrass: Build = (rng) => {
  const dim = rng.range(2.15, 2.62);
  const gamma = rng.range(1.55, 2.6);
  const rays = rng.int(3, 7);
  const octaves = 8;
  const count = rays * octaves;
  const kx = new Float64Array(count),
    ky = new Float64Array(count),
    amp = new Float64Array(count),
    phase = new Float64Array(count);
  for (let m = 0, i = 0; m < rays; m++) {
    const angle = (Math.PI * m) / rays + rng.range(-0.12, 0.12);
    for (let n = 0; n < octaves; n++, i++) {
      const f = gamma ** n * 2.2;
      kx[i] = f * Math.cos(angle);
      ky[i] = f * Math.sin(angle);
      amp[i] = gamma ** ((dim - 3) * n);
      phase[i] = rng.range(0, TAU);
    }
  }
  const lines = rng.range(0.4, 1.4);
  const sample: Sampler = (x, y, out) => {
    let v = 0,
      gx = 0,
      gy = 0;
    for (let i = 0; i < count; i++) {
      const t = kx[i] * x + ky[i] * y + phase[i];
      v += amp[i] * Math.cos(t);
      const s = amp[i] * Math.sin(t);
      gx -= s * kx[i];
      gy -= s * ky[i];
    }
    const level = v * lines;
    const near = Math.abs(level - Math.round(level));
    out[0] = v * 0.7;
    out[1] = Math.exp(-near / (0.004 * (Math.hypot(gx, gy) * lines + 1))) * 0.6;
    out[2] = relief(gx * 0.035, gy * 0.035);
    out[3] = 1;
  };
  const cam = { cx: rng.range(-9, 9), cy: rng.range(-9, 9), scale: logRange(rng, 0.7, 2.4), angle: rng.range(0, TAU) };
  return { sample: withCamera(cam, sample), note: `D = ${dim.toFixed(2)}, γ = ${gamma.toFixed(2)}, M = ${rays}` };
};

/** Points of φ(t) = Σ e^(iπn²t) / (iπn²), t from 0 to 2: Riemann's almost nowhere smooth function as a curve. */
function riemannCurve(points: number, terms: number): Float64Array {
  const out = new Float64Array((points + 1) * 2);
  for (let i = 0; i <= points; i++) {
    const t = (2 * i) / points;
    let x = 0,
      y = 0;
    for (let n = 1; n <= terms; n++) {
      // n²·t is reduced modulo the period first to keep the precision.
      const a = Math.PI * ((n * n * t) % 2);
      x += Math.sin(a) / (n * n);
      y -= Math.cos(a) / (n * n);
    }
    out[i * 2] = x;
    out[i * 2 + 1] = y;
  }
  return out;
}

/**
 * θ(τ) = 1 + 2·Σ q^(n²), q = e^(iπτ), and the Riemann series Σ q^(n²)/n², both in
 * the upper half-plane. Riemann's function is the boundary value on the real axis,
 * and near the axis θ repeats itself at every rational number.
 * out = [Re θ, Im θ, Re R, Im R].
 */
export function theta(x: number, y: number, out: Float64Array): void {
  const m = Math.exp(-Math.PI * y);
  const a = Math.PI * (x - 2 * Math.floor(x / 2));
  const qr = m * Math.cos(a),
    qi = m * Math.sin(a);
  const q2r = qr * qr - qi * qi,
    q2i = 2 * qr * qi;
  // q^(n²) = q^((n−1)²) · q^(2n−1)
  let pr = qr,
    pi = qi,
    sr = qr,
    si = qi;
  let tr = 0,
    ti = 0,
    rr = 0,
    ri = 0;
  for (let n = 1; n < 80; n++) {
    tr += pr;
    ti += pi;
    rr += pr / (n * n);
    ri += pi / (n * n);
    if (pr * pr + pi * pi < 1e-9) break;
    const u = sr * q2r - si * q2i;
    si = sr * q2i + si * q2r;
    sr = u;
    const v = pr * sr - pi * si;
    pi = pr * si + pi * sr;
    pr = v;
  }
  out[0] = 1 + 2 * tr;
  out[1] = 2 * ti;
  out[2] = rr;
  out[3] = ri;
}

export const riemann: Build = (rng) => {
  if (rng.next() < 0.35) {
    const seg = fitSegments(polyline(riemannCurve(24000, 130)));
    return { sample: withCamera(aimAt(seg, rng, 0.12, 0.5), inkSampler(seg, rng, 0.03)), note: 'φ(t) = Σ e^(iπn²t)/(iπn²)' };
  }
  const f = new Float64Array(4);
  const bands = rng.range(1.5, 5);
  const turns = rng.int(1, 3);
  const scale = logRange(rng, 0.06, 0.8);
  const disc = rng.next() < 0.5;
  const sample: Sampler = (x, y, out) => {
    if (disc) {
      // The half-plane rolled up into the unit disc: q = e^(iπτ).
      const r2 = x * x + y * y;
      const flip = r2 > 1 ? 1 / r2 : 1;
      const r = Math.sqrt(r2 * flip * flip) + 1e-9;
      const angle = Math.atan2(y, x) / Math.PI;
      x = angle;
      y = -Math.log(r) / Math.PI;
    } else y = Math.abs(y);
    theta(x, y + 0.0009, f);
    const size = Math.log(f[0] * f[0] + f[1] * f[1] + 1e-12);
    const arg = Math.atan2(f[1], f[0]) / TAU;
    const level = size * bands * 0.5;
    const wave = 0.5 + 0.5 * Math.cos(TAU * level);
    out[0] = 0.5 + 0.5 * Math.cos(TAU * (arg * turns)) + size * 0.28 + f[2] * 0.5;
    out[1] = clamp01(wave ** 14) * 0.6;
    out[2] = clamp01(0.32 + 0.35 * wave + 0.12 * size);
    out[3] = 1;
  };
  const cam = disc
    ? { cx: rng.range(-0.75, 0.75), cy: rng.range(-0.75, 0.75), scale: rng.range(0.35, 0.95), angle: rng.range(0, TAU) }
    : { cx: rng.range(-1, 1), cy: scale * rng.range(0.1, 0.7), scale, angle: rng.range(-0.5, 0.5) };
  return { sample: withCamera(cam, sample), note: disc ? 'θ(τ) = 1 + 2·Σ qⁿ², |q| < 1' : 'θ(τ) = 1 + 2·Σ e^(iπn²τ)' };
};
