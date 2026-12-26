import type { Rng } from '../engine/glitchRng';
import { clamp01, closeness, logRange, relief, TAU, withCamera, type Build, type Built, type Closeness, type Sampler } from './core';

/**
 * Fractals of iterated maps of the complex plane. Next to every orbit runs its
 * 2×2 Jacobian, which gives the exact slope of the potential: that is what the
 * relief light and the thin boundary lines are computed from.
 */

interface MapSpec {
  power: number;
  /** Burning Ship: both parts are made positive before the power. */
  abs?: boolean;
  /** Tricorn: complex conjugate before the power. */
  conj?: boolean;
  /** Fixed constant = Julia plane; otherwise the pixel itself is the constant. */
  julia?: [number, number];
  /** Where orbits of the parameter plane start; nothing = at zero, as usual. */
  start?: [number, number];
}

/** A closed way of `phase` 0..1 that begins in zero. */
const round = (phase: number, reach: number): [number, number] => [reach * (Math.cos(TAU * phase) - 1), reach * Math.sin(TAU * phase)];

/** Another start of the orbits bends the whole set; the closer the view, the less is needed. */
const bent = (spec: MapSpec, shape: number, scale: number): MapSpec =>
  shape ? { ...spec, start: round(shape, Math.min(0.5, (2 * scale) ** (1 / spec.power)) / 2) } : spec;

const BAILOUT = 1e4;
const LOG_BAILOUT = Math.log(BAILOUT) / 2;

/** Every doubling of the size needs so many steps more. */
const STEPS_PER_LEVEL = 27;

/**
 * The same as below for z^p + c alone, the commonest maps, and a good deal faster: here the
 * Jacobian is a turn with a stretch, so two of its numbers say it all. Every number comes
 * out exactly as from the long way, for the operations and their order are the same.
 */
function plainSampler({ power, julia, start }: MapSpec, steps: number, scale: number, near?: Closeness): Sampler {
  const logP = Math.log(power);
  const add = julia ? 0 : 1;
  return (px, py, out) => {
    const iterations = near ? steps + Math.round(near.levels * STEPS_PER_LEVEL) : steps;
    const cr = julia ? julia[0] : px;
    const ci = julia ? julia[1] : py;
    let x = julia ? px : start ? start[0] : cr;
    let y = julia ? py : start ? start[1] : ci;
    let n = julia || start ? 0 : 1;
    let a = julia || !start ? 1 : 0;
    let b = 0;
    let r2 = x * x + y * y;
    let trap = 1e9;
    let trapX = 0;
    if (power === 2) {
      for (; n < iterations && r2 < BAILOUT; n++) {
        const wr = x * 2;
        const wi = y * 2;
        const nx = x * x - y * y + cr;
        y = x * y + y * x + ci;
        x = nx;
        const na = wr * a + wi * b + add;
        b = wr * b - wi * a;
        a = na;
        r2 = x * x + y * y;
        if (r2 < trap) {
          trap = r2;
          trapX = x;
        }
      }
    } else {
      for (; n < iterations && r2 < BAILOUT; n++) {
        let wr = x;
        let wi = y;
        for (let k = 2; k < power; k++) {
          const t = wr * x - wi * y;
          wi = wr * y + wi * x;
          wr = t;
        }
        const nx = wr * x - wi * y + cr;
        y = wr * y + wi * x + ci;
        x = nx;
        wr *= power;
        wi *= power;
        const na = wr * a + wi * b + add;
        b = wr * b - wi * a;
        a = na;
        r2 = x * x + y * y;
        if (r2 < trap) {
          trap = r2;
          trapX = x;
        }
      }
    }
    if (r2 < BAILOUT) {
      const t = Math.sqrt(trap);
      out[0] = 1.5 * Math.log(t + 1e-3) + 0.6 * trapX;
      out[1] = 0;
      out[2] = clamp01(0.3 + 0.5 * t);
      out[3] = 1;
      return;
    }
    const r = Math.sqrt(r2);
    const gx = (a * x - b * y) / r;
    const gy = (b * x + a * y) / r;
    const g = Math.hypot(gx, gy) + 1e-30;
    const dist = ((r * Math.log(r)) / g / scale) * (near ? near.closer : 1);
    out[0] = n + 1 - Math.log(Math.log(r) / LOG_BAILOUT) / logP;
    out[1] = Math.exp(-dist * 160);
    out[2] = relief((gx / g) * 1.1, (gy / g) * 1.1);
    out[3] = 1;
  };
}

function escapeSampler(spec: MapSpec, steps: number, scale: number, near?: Closeness): Sampler {
  const { power, abs, conj, julia, start } = spec;
  if (!abs && !conj) return plainSampler(spec, steps, scale, near);
  const logP = Math.log(power);
  return (px, py, out) => {
    const iterations = near ? steps + Math.round(near.levels * STEPS_PER_LEVEL) : steps;
    let x = julia ? px : start ? start[0] : 0;
    let y = julia ? py : start ? start[1] : 0;
    const cr = julia ? julia[0] : px;
    const ci = julia ? julia[1] : py;
    const add = julia ? 0 : 1;
    let a = julia ? 1 : 0,
      b = 0,
      c = 0,
      d = a;
    let n = 0;
    let r2 = x * x + y * y;
    let trap = 1e9;
    let trapAngle = 0;
    // The first step of z = 0 is c itself, for any power.
    if (!julia && !start) {
      x = cr;
      y = ci;
      a = d = 1;
      r2 = x * x + y * y;
      n = 1;
    }
    for (; n < iterations && r2 < BAILOUT; n++) {
      if (abs) {
        if (x < 0) {
          x = -x;
          a = -a;
          b = -b;
        }
        if (y < 0) {
          y = -y;
          c = -c;
          d = -d;
        }
      }
      if (conj) {
        y = -y;
        c = -c;
        d = -d;
      }
      // w = z^(p-1), then z^p = w·z and the derivative is p·w.
      let wr = x;
      let wi = y;
      for (let k = 2; k < power; k++) {
        const t = wr * x - wi * y;
        wi = wr * y + wi * x;
        wr = t;
      }
      const nx = wr * x - wi * y + cr;
      y = wr * y + wi * x + ci;
      x = nx;
      wr *= power;
      wi *= power;
      const na = wr * a - wi * c + add;
      const nb = wr * b - wi * d;
      c = wi * a + wr * c;
      d = wi * b + wr * d + add;
      a = na;
      b = nb;
      r2 = x * x + y * y;
      if (r2 < trap) {
        trap = r2;
        trapAngle = x;
      }
    }
    if (r2 < BAILOUT) {
      // Inside the set: how close the orbit comes to zero, a second hidden pattern.
      const t = Math.sqrt(trap);
      out[0] = 1.5 * Math.log(t + 1e-3) + 0.6 * trapAngle;
      out[1] = 0;
      out[2] = clamp01(0.3 + 0.5 * t);
      out[3] = 1;
      return;
    }
    const r = Math.sqrt(r2);
    const gx = (a * x + c * y) / r;
    const gy = (b * x + d * y) / r;
    const g = Math.hypot(gx, gy) + 1e-30;
    const dist = ((r * Math.log(r)) / g / scale) * (near ? near.closer : 1);
    out[0] = n + 1 - Math.log(Math.log(r) / LOG_BAILOUT) / logP;
    out[1] = Math.exp(-dist * 160);
    out[2] = relief((gx / g) * 1.1, (gy / g) * 1.1);
    out[3] = 1;
  };
}

/** Walks from a point inside the set to one outside and stops exactly on the coast. */
function findCoast(spec: MapSpec, rng: Rng): [number, number] {
  const probe = new Float64Array(4);
  const test = escapeSampler(spec, 600, 1);
  const inside = (x: number, y: number) => {
    test(x, y, probe);
    return probe[1] === 0;
  };
  for (let tries = 0; tries < 40; tries++) {
    const angle = rng.range(0, TAU);
    // Start from a random point inside, not from zero, to reach every bay.
    let ax = 0;
    let ay = 0;
    for (let k = 0; k < 12; k++) {
      const x = rng.range(-1.6, 0.6);
      const y = rng.range(-1, 1);
      if (inside(x, y)) {
        ax = x;
        ay = y;
        break;
      }
    }
    let bx = ax + 2.6 * Math.cos(angle);
    let by = ay + 2.6 * Math.sin(angle);
    if (inside(bx, by) || !inside(ax, ay)) continue;
    for (let i = 0; i < 44; i++) {
      const mx = (ax + bx) / 2;
      const my = (ay + by) / 2;
      if (inside(mx, my)) {
        ax = mx;
        ay = my;
      } else {
        bx = mx;
        by = my;
      }
    }
    return [bx, by];
  }
  return [-0.7436, 0.1318];
}

function parameterPlane(spec: MapSpec, rng: Rng, minZoom: number, shape = 0): Built {
  const [cx, cy] = findCoast(spec, rng);
  const scale = logRange(rng, minZoom, 0.5);
  const off = scale * 0.35;
  const cam = { cx: cx + rng.range(-off, off), cy: cy + rng.range(-off, off), scale, angle: rng.range(0, TAU) };
  const iterations = Math.round(140 + 55 * Math.log10(1 / scale) * 1.6);
  const { near, focus } = closeness();
  return {
    focus,
    sample: withCamera(cam, escapeSampler(bent(spec, shape, scale), iterations, scale, near)),
    note: `c = ${cx.toFixed(5)} ${cy < 0 ? '−' : '+'} ${Math.abs(cy).toFixed(5)}i, ×${(1.5 / scale).toFixed(0)}`,
  };
}

export const mandelbrot: Build = (rng, _, shape) => parameterPlane({ power: 2 }, rng, 2e-5, shape);
export const tricorn: Build = (rng, _, shape) => parameterPlane({ power: 2, conj: true }, rng, 0.02, shape);

/** The fleet: the big ship, or one of its copies sailing along the antenna on the left. */
export const burningShip: Build = (rng, _, shape = 0) => {
  const spec: MapSpec = { power: 2, abs: true };
  const whole = rng.next() < 0.3;
  const place = whole
    ? [-0.5, -0.55, 1.35]
    : rng.pick([
        [-1.755, -0.03, 0.06],
        [-1.862, -0.003, 0.018],
        [-1.625, -0.02, 0.09],
        [-1.941, -0.002, 0.007],
        [-1.57, -0.03, 0.05],
      ]);
  const scale = place[2] * rng.range(0.6, 1.5);
  const cam = {
    cx: place[0] + rng.range(-0.3, 0.3) * scale,
    cy: place[1] + rng.range(-0.15, 0.1) * scale,
    scale,
    angle: rng.range(-0.35, 0.35),
  };
  const { near, focus } = closeness();
  return {
    focus,
    sample: withCamera(cam, escapeSampler(bent(spec, shape, scale), whole ? 160 : 260, scale, near)),
    note: `c ≈ ${place[0]} − ${-place[1]}i, ×${(1.5 / scale).toFixed(0)}`,
  };
};
export const multibrot: Build = (rng, _, shape) => {
  const power = rng.int(3, 6);
  const built = parameterPlane({ power }, rng, 2e-4, shape);
  return { ...built, note: `z^${power} + c, ${built.note}` };
};

export const julia: Build = (rng, _, shape = 0) => {
  const power = rng.next() < 0.75 ? 2 : 3;
  const [cr, ci] = findCoast({ power }, rng);
  // A step outwards keeps the picture lacy instead of a solid blob.
  const push = rng.range(1, 1.015);
  // The constant walks around a small circle outside of the coast.
  const [out, side] = round(shape, 0.012 / Math.hypot(cr, ci));
  const c: [number, number] = [cr * (push - out) - ci * side, ci * (push - out) + cr * side];
  const scale = logRange(rng, 0.12, 1.25);
  const near = Math.min(0.7, scale);
  const cam = { cx: rng.range(-1, 1) * (0.75 - near), cy: rng.range(-1, 1) * (0.75 - near), scale, angle: rng.range(0, TAU) };
  const { near: lens, focus } = closeness();
  return {
    focus,
    sample: withCamera(cam, escapeSampler({ power, julia: c }, 420, scale, lens)),
    note: `z^${power} + (${c[0].toFixed(4)} ${c[1] < 0 ? '−' : '+'} ${Math.abs(c[1]).toFixed(4)}i)`,
  };
};

/**
 * The Fatou set is where the dynamics is calm: the complement of the Julia set.
 * For z² + c with an attracting cycle its components are coloured by the Koenigs
 * coordinate (how fast the orbit falls into the cycle) and by the phase of the
 * cycle they feed; the unbounded component by the Böttcher potential.
 */
export const fatou: Build = (rng) => {
  let cr = -0.12,
    ci = 0.6,
    period = 1,
    mult = 0.5;
  let wx = 0,
    wy = 0;
  for (let tries = 0; tries < 400; tries++) {
    const x = rng.range(-1.4, 0.45);
    const y = rng.range(-1, 1);
    let zx = 0,
      zy = 0;
    let ok = true;
    for (let i = 0; i < 3000 && ok; i++) {
      const t = zx * zx - zy * zy + x;
      zy = 2 * zx * zy + y;
      zx = t;
      ok = zx * zx + zy * zy < 16;
    }
    if (!ok) continue;
    const sx = zx,
      sy = zy;
    let dx = 1,
      dy = 0,
      p = 0;
    do {
      const t = 2 * (dx * zx - dy * zy);
      dy = 2 * (dx * zy + dy * zx);
      dx = t;
      const u = zx * zx - zy * zy + x;
      zy = 2 * zx * zy + y;
      zx = u;
      p++;
    } while (p < 12 && Math.hypot(zx - sx, zy - sy) > 1e-7);
    const m = Math.hypot(dx, dy);
    if (p >= 12 || m < 0.35 || m > 0.93 || (p === 1 && Math.hypot(x, y) < 0.3)) continue;
    [cr, ci, period, mult, wx, wy] = [x, y, p, m, sx, sy];
    break;
  }
  const eps = 1e-3;
  const logM = Math.log(mult) / period;
  const { near, focus } = closeness();
  const outer = escapeSampler({ power: 2, julia: [cr, ci] }, 160, 1, near);
  const sample: Sampler = (x, y, out) => {
    let zx = x,
      zy = y,
      dx = 1,
      dy = 0;
    const most = 420 + near.levels * STEPS_PER_LEVEL;
    for (let n = 0; n < most; n++) {
      const ex = zx - wx,
        ey = zy - wy;
      const d = Math.hypot(ex, ey);
      if (d < eps) {
        const smoothN = n + Math.log(d / eps) / -logM;
        const gx = ex * dx + ey * dy;
        const gy = ey * dx - ex * dy;
        const g = Math.hypot(gx, gy) + 1e-30;
        out[0] = smoothN * 0.9 + (n % period) * 7;
        out[1] = Math.exp(-(d / Math.hypot(dx, dy)) * 5e4 * near.closer) * 0.8;
        out[2] = relief((gx / g) * 0.9, (gy / g) * 0.9);
        out[3] = 1;
        return;
      }
      if (zx * zx + zy * zy > 16) break;
      const t = 2 * (dx * zx - dy * zy);
      dy = 2 * (dx * zy + dy * zx);
      dx = t;
      const u = zx * zx - zy * zy + cr;
      zy = 2 * zx * zy + ci;
      zx = u;
    }
    outer(x, y, out);
    out[0] = -out[0] * 2.5;
  };
  const scale = rng.range(0.45, 1.15);
  const free = Math.max(0, 0.9 - scale);
  return {
    focus,
    sample: withCamera({ cx: rng.range(-free, free), cy: rng.range(-free, free), scale, angle: rng.range(0, TAU) }, sample),
    note: `z² + (${cr.toFixed(3)} ${ci < 0 ? '−' : '+'} ${Math.abs(ci).toFixed(3)}i), p = ${period}, |λ| = ${mult.toFixed(2)}`,
  };
};

/** Newton's method for a random polynomial, z − a·p(z)/p′(z): which root wins and how fast. */
export const newton: Build = (rng) => {
  const degree = rng.int(3, 6);
  const rx = new Float64Array(degree);
  const ry = new Float64Array(degree);
  const wobble = rng.range(0, 0.55);
  const turn = rng.range(0, TAU);
  for (let i = 0; i < degree; i++) {
    const angle = turn + (TAU * i) / degree + rng.range(-1, 1) * wobble;
    const r = 1 + rng.range(-1, 1) * wobble;
    rx[i] = r * Math.cos(angle);
    ry[i] = r * Math.sin(angle);
  }
  // Relaxation 1 is the classic method, others bend the basins into spirals.
  const ar = rng.range(0.75, 1.5);
  const ai = rng.next() < 0.5 ? 0 : rng.range(-0.6, 0.6);
  const sample: Sampler = (x, y, out) => {
    let last = 1;
    for (let n = 0; n < 70; n++) {
      // p/p′ = 1 / Σ 1/(z − rootᵢ)
      let sx = 0,
        sy = 0;
      let near = 1e9;
      let root = 0;
      for (let i = 0; i < degree; i++) {
        const dx = x - rx[i];
        const dy = y - ry[i];
        const r2 = dx * dx + dy * dy + 1e-30;
        if (r2 < near) {
          near = r2;
          root = i;
        }
        sx += dx / r2;
        sy -= dy / r2;
      }
      if (near < 1e-5) {
        const part = clamp01(Math.log(1e-5 / last) / Math.log((near + 1e-20) / last));
        const t = n - 1 + part;
        out[0] = root * 3.2 + t * 0.55;
        out[1] = clamp01((t - 7) / 14);
        out[2] = clamp01(1.05 - t * 0.055);
        out[3] = 1;
        return;
      }
      last = near;
      const s2 = sx * sx + sy * sy + 1e-30;
      const qx = sx / s2;
      const qy = -sy / s2;
      x -= ar * qx - ai * qy;
      y -= ar * qy + ai * qx;
    }
    out[0] = degree * 3.2;
    out[1] = 1;
    out[2] = 0.2;
    out[3] = 1;
  };
  const scale = logRange(rng, 0.25, 2.4);
  const cam = { cx: rng.range(-0.5, 0.5), cy: rng.range(-0.5, 0.5), scale, angle: rng.range(0, TAU) };
  return {
    sample: withCamera(cam, sample),
    note: `n = ${degree}, a = ${ar.toFixed(2)}${ai ? ` ${ai < 0 ? '−' : '+'} ${Math.abs(ai).toFixed(2)}i` : ''}`,
  };
};

/** Markus–Lyapunov: the exponent of x → r·x·(1 − x) when r alternates between a and b. */
export const lyapunov: Build = (rng) => {
  const length = rng.int(2, 8);
  let word = '';
  while (!word.includes('A') || !word.includes('B')) {
    word = Array.from({ length }, () => (rng.next() < 0.5 ? 'A' : 'B')).join('');
  }
  const seq = Array.from(word, (ch) => ch === 'B');
  const sample: Sampler = (a, b, out) => {
    a = a < 2 ? 4 - a : a > 4 ? 8 - a : a;
    b = b < 2 ? 4 - b : b > 4 ? 8 - b : b;
    let x = 0.5;
    let k = 0;
    for (let i = 0; i < 60; i++) {
      x *= (seq[k] ? b : a) * (1 - x);
      if (++k === length) k = 0;
    }
    let sum = 0;
    let product = 1;
    let swing = 0;
    const rounds = 160;
    for (let i = 0; i < rounds; i++) {
      const r = seq[k] ? b : a;
      if (++k === length) k = 0;
      product *= Math.abs(r * (1 - 2 * x)) + 1e-12;
      const nx = r * x * (1 - x);
      swing += Math.abs(nx - x);
      x = nx;
      if ((i & 7) === 7) {
        sum += Math.log(product);
        product = 1;
      }
    }
    const l = sum / rounds;
    if (l < 0) {
      // Order: the well-known swallow shapes; −∞ along the superstable spines.
      out[0] = -Math.log1p(-l * 3);
      out[1] = clamp01((-l - 1.1) * 1.6);
      out[2] = clamp01(0.25 + 0.75 / (1 + 1.6 * -l));
    } else {
      out[0] = 0.9 + l * 2.4 + (swing / rounds) * 0.5;
      out[1] = 0;
      out[2] = clamp01(0.42 - l * 0.5);
    }
    out[3] = 1;
  };
  const scale = logRange(rng, 0.12, 0.6);
  const cam = {
    cx: rng.range(3 + scale * 0.3, 3.95 - scale * 0.6),
    cy: rng.range(3 + scale * 0.3, 3.95 - scale * 0.6),
    scale,
    angle: rng.range(0, TAU),
  };
  return { sample: withCamera(cam, sample), note: `${word}` };
};
