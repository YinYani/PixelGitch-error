import type { Rng } from '../engine/glitchRng';
import { clamp01, smooth, TAU, type Build, type Sampler } from './core';

/**
 * Three-dimensional fractals. Each one is a distance estimator: a lower bound of
 * the distance from a point to the surface. Rays step by that distance until they
 * touch the surface; the colour comes from the orbit traps left in `trap`.
 */
export type Solid = (x: number, y: number, z: number, trap: Float64Array) => number;

interface SolidView {
  /** Camera distance from the centre. */
  distance: number;
  /** Half of the field of view as a slope. */
  lens: number;
  /** Radius of the sphere that contains the solid. */
  bound: number;
  aimX?: number;
  aimY?: number;
}

export function randomRotation(rng: Rng): Float64Array {
  // Uniform unit quaternion (Shoemake).
  const u = rng.next(),
    a = rng.range(0, TAU),
    b = rng.range(0, TAU);
  const w = Math.sqrt(1 - u) * Math.sin(a),
    x = Math.sqrt(1 - u) * Math.cos(a);
  const y = Math.sqrt(u) * Math.sin(b),
    z = Math.sqrt(u) * Math.cos(b);
  return Float64Array.of(
    1 - 2 * (y * y + z * z),
    2 * (x * y - z * w),
    2 * (x * z + y * w),
    2 * (x * y + z * w),
    1 - 2 * (x * x + z * z),
    2 * (y * z - x * w),
    2 * (x * z - y * w),
    2 * (y * z + x * w),
    1 - 2 * (x * x + y * y),
  );
}

export function renderSolid(
  solid: Solid,
  view: SolidView,
  rng: Rng,
  steps = 110,
  backdrop?: Sampler,
  finish?: (trap: Float64Array) => void,
): Sampler {
  const m = randomRotation(rng);
  const la = rng.range(0, TAU);
  const light = [0.62 * Math.cos(la), 0.62 * Math.sin(la), -0.55];
  const ll = Math.hypot(light[0], light[1], light[2]);
  const trap = new Float64Array(4);
  const { distance, lens, bound, aimX = 0, aimY = 0 } = view;
  const at = (x: number, y: number, z: number) =>
    solid(m[0] * x + m[1] * y + m[2] * z, m[3] * x + m[4] * y + m[5] * z, m[6] * x + m[7] * y + m[8] * z, trap);
  return (px, py, out) => {
    let dx = px * lens + aimX,
      dy = py * lens + aimY,
      dz = 1;
    const inv = 1 / Math.sqrt(dx * dx + dy * dy + 1);
    dx *= inv;
    dy *= inv;
    dz *= inv;
    // Skip the empty space in front of the bounding sphere.
    const b = -distance * dz;
    const disc = b * b - distance * distance + bound * bound;
    let near = 1e9;
    if (disc > 0) {
      const root = Math.sqrt(disc);
      let t = Math.max(0, -b - root);
      const far = -b + root;
      let n = 0;
      for (; n < steps && t < far; n++) {
        const x = dx * t,
          y = dy * t,
          z = dz * t - distance;
        const d = at(x, y, z);
        const eps = 0.0007 * (t + 0.2);
        if (d < eps) {
          finish?.(trap);
          const v = trap[0];
          const v2 = trap[1];
          const e = eps * 1.5;
          const a1 = at(x + e, y - e, z - e),
            a2 = at(x - e, y - e, z + e),
            a3 = at(x - e, y + e, z - e),
            a4 = at(x + e, y + e, z + e);
          let nx = a1 - a2 - a3 + a4,
            ny = -a1 - a2 + a3 + a4,
            nz = -a1 + a2 - a3 + a4;
          const nl = 1 / (Math.sqrt(nx * nx + ny * ny + nz * nz) + 1e-30);
          nx *= nl;
          ny *= nl;
          nz *= nl;
          const diffuse = Math.max(0, (nx * light[0] + ny * light[1] + nz * light[2]) / ll);
          // Ambient occlusion: how open the space in front of the surface is.
          let open = 0;
          const k = bound * 0.03;
          for (let i = 1; i <= 3; i++) open += Math.min(1, at(x + nx * k * i, y + ny * k * i, z + nz * k * i) / (k * i)) / 3;
          const rim = 1 + (nx * dx + ny * dy + nz * dz);
          const depth = Math.exp(-Math.max(0, t - (distance - bound)) * (0.35 / bound));
          out[0] = v;
          out[1] = clamp01(v2 * 0.5 + rim * rim * rim * 0.35 * open);
          out[2] = clamp01((0.16 + 0.95 * diffuse) * (0.25 + 0.75 * open) * (0.35 + 0.65 * depth) + 0.08 * rim);
          out[3] = 1;
          return;
        }
        if (d < near) near = d;
        t += d;
      }
    }
    // A ray that missed keeps a halo of how close it came; it fades out before the
    // bounding sphere, whose edge must not be seen.
    const miss = Math.sqrt(Math.max(0, distance * distance - b * b)) / bound;
    const halo = disc > 0 ? Math.exp((-near * 9) / bound) * (1 - smooth(0.6, 1, miss)) : 0;
    if (backdrop) backdrop(px, py, out);
    else {
      out[0] = 0.3 * (px * light[0] + py * light[1]);
      out[1] = 0;
      out[2] = 0.32;
      out[3] = 0.35;
    }
    out[1] = Math.max(out[1], halo * 0.45);
    out[2] = Math.min(1, out[2] + halo * 0.25);
  };
}

/** Mandelbulb: z → zⁿ + c in spherical coordinates (White, Nylander). */
export const mandelbulb: Build = (rng) => {
  const power = rng.int(3, 9);
  const isJulia = rng.next() < 0.35;
  const q = new Float64Array(3);
  const jx = rng.range(-0.7, 0.7),
    jy = rng.range(-0.7, 0.7),
    jz = rng.range(-0.7, 0.7);
  const solid: Solid = (x, y, z, trap) => {
    const cx = isJulia ? jx : x,
      cy = isJulia ? jy : y,
      cz = isJulia ? jz : z;
    let dr = 1;
    let r = Math.sqrt(x * x + y * y + z * z);
    let t0 = 1e9,
      t1 = 1e9;
    for (let i = 0; i < 7 && r < 2; i++) {
      let rp = 1;
      for (let k = 1; k < power; k++) rp *= r;
      dr = rp * power * dr + (isJulia ? 0 : 1);
      q[0] = x;
      q[1] = y;
      q[2] = z;
      bulbPower(q, r, power, rp * r);
      x = q[0] + cx;
      y = q[1] + cy;
      z = q[2] + cz;
      r = Math.sqrt(x * x + y * y + z * z);
      if (r < t0) t0 = r;
      const p = Math.abs(z) + 0.3 * Math.abs(x);
      if (p < t1) t1 = p;
    }
    trap[0] = t0 * 2 + t1;
    trap[1] = Math.exp(-t1 * 26);
    return (0.5 * Math.log(r) * r) / dr;
  };
  const near = rng.next() < 0.5;
  return {
    sample: renderSolid(
      solid,
      {
        distance: near ? rng.range(1.35, 1.7) : 2.4,
        lens: near ? 0.62 : 0.52,
        bound: 1.25,
        aimX: rng.range(-0.15, 0.15),
        aimY: rng.range(-0.12, 0.12),
      },
      rng,
    ),
    note: `n = ${power}`,
  };
};

/**
 * The Mandelbulb "power": both spherical angles times n, radius set to `radius`.
 * The angles are multiplied as powers of unit complex numbers, without trigonometry.
 */
export function bulbPower(p: Float64Array, r: number, n: number, radius: number): void {
  const x = p[0],
    y = p[1];
  const rho = Math.sqrt(x * x + y * y);
  const ct = p[2] / (r + 1e-30),
    st = rho / (r + 1e-30);
  const cp = rho > 0 ? x / rho : 1,
    sp = rho > 0 ? y / rho : 0;
  let a = ct,
    b = st,
    c = cp,
    d = sp;
  for (let k = 1; k < n; k++) {
    const t = a * ct - b * st;
    b = a * st + b * ct;
    a = t;
    const u = c * cp - d * sp;
    d = c * sp + d * cp;
    c = u;
  }
  p[0] = radius * b * c;
  p[1] = radius * b * d;
  p[2] = radius * a;
}

/** Mandelbox: box fold, sphere fold, scale, shift (Tom Lowe). */
export const mandelbox: Build = (rng) => {
  const scale = rng.next() < 0.55 ? rng.range(-2.1, -1.4) : rng.range(2, 3);
  const min2 = rng.range(0.12, 0.4);
  const solid: Solid = (x, y, z, trap) => {
    const cx = x,
      cy = y,
      cz = z;
    let dr = 1;
    let t0 = 1e9,
      t1 = 1e9;
    for (let i = 0; i < 11; i++) {
      x = Math.abs(x + 1) - Math.abs(x - 1) - x;
      y = Math.abs(y + 1) - Math.abs(y - 1) - y;
      z = Math.abs(z + 1) - Math.abs(z - 1) - z;
      const r2 = x * x + y * y + z * z;
      if (r2 < t0) t0 = r2;
      const p = Math.min(Math.abs(x), Math.abs(y), Math.abs(z));
      if (p < t1) t1 = p;
      const k = r2 < min2 ? 1 / min2 : r2 < 1 ? 1 / r2 : 1;
      x = x * k * scale + cx;
      y = y * k * scale + cy;
      z = z * k * scale + cz;
      dr = dr * k * Math.abs(scale) + 1;
      if (r2 > 900) break;
    }
    trap[0] = Math.sqrt(t0) * 1.6 + t1;
    trap[1] = Math.exp(-t0 * 9) * 0.7;
    return (Math.sqrt(x * x + y * y + z * z) - Math.abs(scale - 1)) / dr;
  };
  const size = scale > 0 ? (2 * (scale + 1)) / (scale - 1) : 2;
  const bound = size * 1.75;
  return {
    sample: renderSolid(
      solid,
      {
        distance: size * rng.range(1.15, 1.9),
        lens: rng.range(0.4, 0.75),
        bound,
        aimX: rng.range(-0.2, 0.2),
        aimY: rng.range(-0.15, 0.15),
      },
      rng,
      130,
    ),
    note: `scale = ${scale.toFixed(2)}, r² = ${min2.toFixed(2)}`,
  };
};

/** Quaternion Julia set: a three-dimensional slice of q → q² + c. */
export const quaternionJulia: Build = (rng) => {
  const list = [
    [-0.2, 0.6, 0.2, 0.2],
    [-0.291, -0.399, 0.339, 0.437],
    [-0.125, -0.256, 0.847, 0.0895],
    [-0.45, -0.447, 0.181, 0.306],
    [-0.213, -0.041, -0.563, -0.56],
    [-1, 0.2, 0, 0],
    [-0.08, 0.0, -0.83, -0.025],
  ];
  const c = rng.pick(list).map((v) => v + rng.range(-0.06, 0.06));
  const slice = rng.range(-0.15, 0.15);
  const solid = quaternionSolid(c, slice);
  return {
    sample: renderSolid(solid, { distance: rng.range(1.9, 2.9), lens: rng.range(0.4, 0.6), bound: 1.6 }, rng),
    note: `c = (${c.map((v) => v.toFixed(2)).join(', ')})`,
  };
};

export function quaternionSolid(c: ArrayLike<number>, slice: number, iterations = 11): Solid {
  const c0 = c[0],
    c1 = c[1],
    c2 = c[2],
    c3 = c[3];
  return (x, y, z, trap) => {
    let a = x,
      b = y,
      q = z,
      w = slice;
    let dr2 = 1;
    let r2 = a * a + b * b + q * q + w * w;
    let t0 = 1e9,
      t1 = 1e9;
    for (let i = 0; i < iterations && r2 < 16; i++) {
      dr2 *= 4 * r2;
      const na = a * a - b * b - q * q - w * w + c0;
      b = 2 * a * b + c1;
      q = 2 * a * q + c2;
      w = 2 * a * w + c3;
      a = na;
      r2 = a * a + b * b + q * q + w * w;
      if (r2 < t0) t0 = r2;
      const p = Math.abs(a) + Math.abs(q) * 0.5;
      if (p < t1) t1 = p;
    }
    trap[0] = Math.sqrt(t0) * 1.8 + t1 * 1.4;
    trap[1] = Math.exp(-t1 * 22);
    return 0.25 * Math.log(r2 + 1e-30) * Math.sqrt(r2 / (dr2 + 1e-300));
  };
}

/** Menger sponge as an iterated fold: mirror, sort the axes, blow up three times. */
export const mengerSponge: Build = (rng) => {
  const levels = rng.int(4, 6);
  const solid: Solid = (x, y, z, trap) => {
    let s = 1;
    let t0 = 1e9;
    let deep = 0;
    for (let i = 0; i < levels; i++) {
      x = Math.abs(x);
      y = Math.abs(y);
      z = Math.abs(z);
      let t: number;
      if (x < y) {
        t = x;
        x = y;
        y = t;
      }
      if (x < z) {
        t = x;
        x = z;
        z = t;
      }
      if (y < z) {
        t = y;
        y = z;
        z = t;
      }
      x = x * 3 - 2;
      y = y * 3 - 2;
      z = z * 3;
      if (z > 1) z -= 2;
      s *= 3;
      const r = Math.abs(x) + Math.abs(y);
      if (r < t0) {
        t0 = r;
        deep = i;
      }
    }
    trap[0] = t0 * 0.7 + deep * 0.8;
    trap[1] = Math.exp(-t0 * 5) * 0.6;
    const ax = Math.abs(x) - 1,
      ay = Math.abs(y) - 1,
      az = Math.abs(z) - 1;
    const ox = Math.max(ax, 0),
      oy = Math.max(ay, 0),
      oz = Math.max(az, 0);
    return (Math.sqrt(ox * ox + oy * oy + oz * oz) + Math.min(0, Math.max(ax, ay, az))) / s;
  };
  return {
    sample: renderSolid(
      solid,
      { distance: rng.range(1.3, 2.4), lens: rng.range(0.55, 0.8), bound: 1.75, aimX: rng.range(-0.2, 0.2), aimY: rng.range(-0.15, 0.15) },
      rng,
    ),
    note: `n = ${levels}`,
  };
};

/** Sierpinski tetrahedron: folds towards a vertex, scale two (Sierpinski's gasket in space). */
export const sierpinskiTetrahedron: Build = (rng) => {
  const levels = rng.int(5, 8);
  const solid: Solid = (x, y, z, trap) => {
    let s = 1;
    let folds = 0;
    let t0 = 1e9;
    for (let i = 0; i < levels; i++) {
      let t: number;
      if (x + y < 0) {
        t = -y;
        y = -x;
        x = t;
        folds += 0.31;
      }
      if (x + z < 0) {
        t = -z;
        z = -x;
        x = t;
        folds += 0.17;
      }
      if (y + z < 0) {
        t = -z;
        z = -y;
        y = t;
        folds += 0.23;
      }
      x = x * 2 - 1;
      y = y * 2 - 1;
      z = z * 2 - 1;
      s *= 2;
      const r = x * x + y * y + z * z;
      if (r < t0) t0 = r;
    }
    trap[0] = Math.sqrt(t0) + folds * 0.8;
    trap[1] = Math.exp(-t0 * 3) * 0.6;
    // Exact enough distance to the last small tetrahedron.
    const d = Math.max(-x - y - z, x + y - z, x - y + z, -x + y + z) - 1;
    return d / Math.sqrt(3) / s;
  };
  return {
    sample: renderSolid(
      solid,
      { distance: rng.range(1.7, 2.7), lens: rng.range(0.5, 0.72), bound: 1.75, aimX: rng.range(-0.12, 0.12), aimY: rng.range(-0.1, 0.1) },
      rng,
    ),
    note: `n = ${levels}`,
  };
};
