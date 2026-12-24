import type { Rng } from '../engine/glitchRng';
import { FRACTALS, fractalDef, type FractalId } from './catalog';
import { cliffordSpread, drawCloud, type Affine } from './chaos';
import { blur, clamp01, foldUnit, gridRead, logRange, mix, relief, smooth, TAU, withCamera, type Built, type Sampler } from './core';
import { arrivalTimes, brownianField } from './growth';
import { toneCurve } from './scene';
import { bulbPower, renderSolid, type Solid } from './solids';

/**
 * The generator of new fractals. It does not paint ready pictures over each other:
 * it writes a new formula out of the operations the known fractals are made of,
 * then draws that formula. There are five ways to put a formula together:
 *
 *   orbit   one iterated map of the plane from the steps of several fractals; the
 *           orbit is caught by a trap that has the shape of another fractal
 *   solid   the same in space: folds, inversions and powers of different solids
 *   flame   one chaos game over the maps of several self-similar sets, bent by
 *           non-linear maps
 *   medium  a growth front spreading through a fractal medium
 *   lens    one fractal seen through the refraction of another
 *
 * Whatever comes out is then looked at through deformations of the plane that are
 * themselves fractal functions.
 */
type HybridKind = 'orbit' | 'solid' | 'flame' | 'medium' | 'lens';

interface Hybrid extends Built {
  recipe: FractalId[];
  kind: HybridKind;
}

class Recipe {
  readonly list: FractalId[] = [];
  add(...ids: FractalId[]): void {
    for (const id of ids) if (!this.list.includes(id)) this.list.push(id);
  }
}

/** Any fractal, drawn once into a small grid that a formula can read thousands of times. */
interface Baked {
  tone: (x: number, y: number) => number;
  line: (x: number, y: number) => number;
  toneGrid: Float32Array;
  lineGrid: Float32Array;
  n: number;
}

function bake(sample: Sampler, n: number): Baked {
  const curve = toneCurve(sample, 1, 1, 32);
  const toneGrid = new Float32Array(n * n);
  const lineGrid = new Float32Array(n * n);
  const out = new Float64Array(4);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      sample(((i + 0.5) / n) * 2 - 1, ((j + 0.5) / n) * 2 - 1, out);
      toneGrid[j * n + i] = curve(out[0]) * (0.25 + 0.75 * out[3]) * (0.5 + 0.7 * out[2]);
      lineGrid[j * n + i] = Math.min(1, out[1]);
    }
  }
  const inner = 1 - 2 / n;
  const read = (grid: Float32Array) => (x: number, y: number) => gridRead(grid, n, foldUnit(x) * inner, foldUnit(y) * inner);
  return { tone: read(toneGrid), line: read(lineGrid), toneGrid, lineGrid, n };
}

const SLOW: readonly string[] = [
  'mandelbulb',
  'mandelbox',
  'quaternionJulia',
  'mengerSponge',
  'sierpinskiTetrahedron',
  'lyapunov',
  'weierstrass',
];

function bakeAny(rng: Rng, recipe: Recipe, pool: readonly FractalId[] = ALL): Baked {
  const id = rng.pick(pool);
  recipe.add(id);
  return bake(fractalDef(id).build(rng.fork(`bake-${id}`), 0.7).sample, SLOW.includes(id) ? 200 : 300);
}

const ALL: readonly FractalId[] = FRACTALS.map((f) => f.id);
/** Drawings with clear thin lines: they make readable orbit traps. */
const LINEAR_TRAPS: readonly FractalId[] = [
  'koch',
  'gosper',
  'pythagorasTree',
  'dla',
  'randomWalk',
  'apollonian',
  'kleinian',
  'cantor',
  'riemann',
  'vicsek',
  'sierpinskiCarpet',
  'lorenz',
  'rossler',
  'aizawa',
  'clifford',
  'hutchinson',
  'mandelbrot',
  'julia',
];

/**
 * Square meanders are not used as orbit traps or thin overlays: single hooks get cut
 * out of them, and a lone rectangular hook looks like a symbol rather than a pattern.
 */
const MEANDERS: readonly FractalId[] = ['hilbert', 'moore', 'peano', 'dragon', 'levy'];
const TRAPS = ALL.filter((id) => !MEANDERS.includes(id));

/* ---------------------------------------------------------------- deformations */

type Warp = (p: Float64Array) => void;

const WARPS: Record<string, (rng: Rng, recipe: Recipe) => Warp> = {
  weierstrass: (rng, recipe) => {
    recipe.add('weierstrass');
    const a = rng.range(0.42, 0.6),
      b = rng.range(1.9, 2.8),
      amp = rng.range(0.05, 0.16);
    const f = rng.range(1.2, 3),
      p0 = rng.range(0, TAU),
      p1 = rng.range(0, TAU);
    const w = (t: number, phase: number) => {
      let v = 0,
        k = 1,
        q = f;
      for (let i = 0; i < 6; i++) {
        v += k * Math.cos(q * t + phase * (i + 1));
        k *= a;
        q *= b;
      }
      return v;
    };
    return (p) => {
      const x = p[0];
      p[0] += amp * w(p[1], p0);
      p[1] += amp * w(x, p1);
    };
  },
  brownian: (rng, recipe) => {
    recipe.add('brownian');
    const h = rng.range(0.6, 1),
      amp = rng.range(0.1, 0.4),
      f = rng.range(0.8, 2);
    const u = brownianField(rng.int(0, 1e9), h, 5),
      v = brownianField(rng.int(0, 1e9), h, 5);
    const o = new Float64Array(3);
    return (p) => {
      const x = p[0] * f,
        y = p[1] * f;
      u(x, y, o);
      p[0] += amp * o[0];
      v(x, y, o);
      p[1] += amp * o[0];
    };
  },
  riemann: (rng, recipe) => {
    recipe.add('riemann');
    const amp = rng.range(0.06, 0.18),
      f = rng.range(0.3, 0.9),
      shift = rng.range(0, 2);
    const series = (t: number) => {
      let v = 0;
      for (let n = 1; n <= 14; n++) v += Math.sin(Math.PI * n * n * t) / (n * n);
      return v;
    };
    return (p) => {
      const x = p[0];
      p[0] += amp * series(p[1] * f + shift);
      p[1] += amp * series(x * f - shift);
    };
  },
  kleinian: (rng, recipe) => {
    recipe.add('kleinian');
    // A Möbius map: circles stay circles, the plane is turned inside out around a point.
    const at = rng.range(0, TAU),
      r = rng.range(0.35, 1.3);
    const cx = r * Math.cos(at),
      cy = r * Math.sin(at);
    const power = rng.range(0.4, 1.1),
      turn = rng.range(0, TAU);
    const c = Math.cos(turn),
      s = Math.sin(turn);
    return (p) => {
      const x = p[0] - cx,
        y = p[1] - cy;
      const k = power / (x * x + y * y + 0.03);
      p[0] = (x * c + y * s) * k;
      p[1] = (x * s - y * c) * k;
    };
  },
  koch: (rng, recipe) => {
    recipe.add('koch');
    // Mirror folds of the snowflake, repeated: every fold makes the symmetry deeper.
    const n = rng.pick([3, 5, 6, 7, 8]),
      depth = rng.int(1, 3),
      k = rng.range(1.2, 1.9),
      off = rng.range(0.25, 0.7);
    const wedge = TAU / n;
    const spin = rng.range(0, TAU);
    return (p) => {
      for (let i = 0; i < depth; i++) {
        const r = Math.hypot(p[0], p[1]);
        let a = Math.atan2(p[1], p[0]) + spin;
        a -= wedge * Math.floor(a / wedge);
        a = Math.abs(a - wedge / 2);
        p[0] = r * Math.cos(a) * k - off;
        p[1] = r * Math.sin(a) * k - off * 0.35;
      }
    };
  },
  rossler: (rng, recipe) => {
    recipe.add('rossler');
    const time = rng.range(0.5, 1.6),
      a = rng.range(0.1, 0.35);
    return (p) => {
      let x = p[0] * 7,
        y = p[1] * 7,
        z = 0.2;
      const h = time / 8;
      for (let i = 0; i < 8; i++) {
        x += (-y - z) * h;
        y += (x + a * y) * h;
        z = Math.min(12, z + (0.2 + z * (x - 5.7)) * h * 0.5);
        if (z < 0) z = 0;
      }
      p[0] = x / 7;
      p[1] = y / 7;
    };
  },
  lorenz: (rng, recipe) => {
    recipe.add('lorenz');
    const time = rng.range(0.03, 0.09),
      rho = rng.range(20, 34),
      z0 = rng.range(15, 32);
    return (p) => {
      let x = p[0] * 16,
        y = p[1] * 20,
        z = z0;
      const h = time / 12;
      for (let i = 0; i < 12; i++) {
        const dx = 10 * (y - x),
          dy = x * (rho - z) - y,
          dz = x * y - 2.667 * z;
        x += dx * h;
        y += dy * h;
        z += dz * h;
      }
      p[0] = x / 16;
      p[1] = y / 20;
    };
  },
  clifford: (rng, recipe) => {
    recipe.add('clifford');
    const a = rng.range(1.3, 2.4),
      b = rng.range(1.3, 2.4),
      c = rng.range(-1, 1),
      d = rng.range(-1, 1),
      k = rng.range(0.25, 0.8);
    return (p) => {
      const x = p[0],
        y = p[1];
      p[0] = mix(x, Math.sin(a * y) + c * Math.cos(a * x), k);
      p[1] = mix(y, Math.sin(b * x) + d * Math.cos(b * y), k);
    };
  },
};
const WARP_NAMES = Object.keys(WARPS);

function warped(sample: Sampler, warps: Warp[]): Sampler {
  if (!warps.length) return sample;
  const p = new Float64Array(2);
  return (x, y, out) => {
    p[0] = x;
    p[1] = y;
    for (const w of warps) w(p);
    sample(p[0], p[1], out);
  };
}

function pickWarps(rng: Rng, recipe: Recipe, chances: number[]): Warp[] {
  const count = chances.filter((c) => rng.next() < c).length;
  const names = new Set<string>();
  while (names.size < count) names.add(rng.pick(WARP_NAMES));
  return [...names].map((name) => WARPS[name](rng, recipe));
}

/* ----------------------------------------------------------------------- orbit */

/** z and its 2×2 Jacobian: [x, y, a, b, c, d]. */
type State = Float64Array;
type Step = (s: State) => void;

const rowMix = (s: State, m00: number, m01: number, m10: number, m11: number) => {
  const a = s[2],
    b = s[3],
    c = s[4],
    d = s[5];
  s[2] = m00 * a + m01 * c;
  s[3] = m00 * b + m01 * d;
  s[4] = m10 * a + m11 * c;
  s[5] = m10 * b + m11 * d;
};

/** Steps of known fractals. Each moves the point and multiplies the Jacobian. */
const STEPS: Record<string, { from: FractalId; make: (rng: Rng) => Step; power?: boolean }> = {
  square: {
    from: 'mandelbrot',
    power: true,
    make: () => (s) => {
      const x = s[0],
        y = s[1];
      rowMix(s, 2 * x, -2 * y, 2 * y, 2 * x);
      s[0] = x * x - y * y;
      s[1] = 2 * x * y;
    },
  },
  power: {
    from: 'multibrot',
    power: true,
    make: (rng) => {
      const p = rng.int(3, 5);
      return (s) => {
        const x = s[0],
          y = s[1];
        let wr = x,
          wi = y;
        for (let k = 2; k < p; k++) {
          const t = wr * x - wi * y;
          wi = wr * y + wi * x;
          wr = t;
        }
        rowMix(s, p * wr, -p * wi, p * wi, p * wr);
        s[0] = wr * x - wi * y;
        s[1] = wr * y + wi * x;
      };
    },
  },
  ship: {
    from: 'burningShip',
    make: () => (s) => {
      if (s[0] < 0) {
        s[0] = -s[0];
        s[2] = -s[2];
        s[3] = -s[3];
      }
      if (s[1] < 0) {
        s[1] = -s[1];
        s[4] = -s[4];
        s[5] = -s[5];
      }
    },
  },
  conjugate: {
    from: 'tricorn',
    make: () => (s) => {
      s[1] = -s[1];
      s[4] = -s[4];
      s[5] = -s[5];
    },
  },
  box: {
    from: 'mandelbox',
    make: (rng) => {
      const l = rng.range(0.6, 1.2),
        min = rng.range(0.1, 0.5);
      return (s) => {
        if (s[0] > l) {
          s[0] = 2 * l - s[0];
          s[2] = -s[2];
          s[3] = -s[3];
        } else if (s[0] < -l) {
          s[0] = -2 * l - s[0];
          s[2] = -s[2];
          s[3] = -s[3];
        }
        if (s[1] > l) {
          s[1] = 2 * l - s[1];
          s[4] = -s[4];
          s[5] = -s[5];
        } else if (s[1] < -l) {
          s[1] = -2 * l - s[1];
          s[4] = -s[4];
          s[5] = -s[5];
        }
        const r2 = s[0] * s[0] + s[1] * s[1];
        if (r2 < min) {
          const k = 1 / min;
          rowMix(s, k, 0, 0, k);
          s[0] *= k;
          s[1] *= k;
        } else if (r2 < 1) invert(s, 1);
      };
    },
  },
  inversion: {
    from: 'apollonian',
    make: (rng) => {
      const a = rng.range(0, TAU),
        r = rng.range(0.3, 0.9),
        k = rng.range(0.4, 1.1);
      const cx = r * Math.cos(a),
        cy = r * Math.sin(a);
      return (s) => {
        s[0] -= cx;
        s[1] -= cy;
        invert(s, k);
        s[0] += cx;
        s[1] += cy;
      };
    },
  },
  carpet: {
    from: 'sierpinskiCarpet',
    make: (rng) => {
      const k = rng.range(1.5, 2.6),
        o = rng.range(0.6, 1.1);
      return (s) => {
        s[0] = Math.abs(s[0]);
        s[1] = Math.abs(s[1]);
        if (s[0] < s[1]) {
          const t = s[0];
          s[0] = s[1];
          s[1] = t;
          rowMix(s, 0, 1, 1, 0);
        }
        s[0] = s[0] * k - o * (k - 1);
        s[1] = s[1] * k;
        if (s[1] > 0.5 * o * (k - 1)) s[1] -= o * (k - 1);
        rowMix(s, k, 0, 0, k);
      };
    },
  },
  snowflake: {
    from: 'koch',
    make: (rng) => {
      const n = rng.int(3, 7),
        k = rng.range(1.15, 1.7);
      const wedge = Math.PI / n;
      const nx = Math.sin(wedge),
        ny = -Math.cos(wedge);
      return (s) => {
        if (s[1] < 0) {
          s[1] = -s[1];
          s[4] = -s[4];
          s[5] = -s[5];
        }
        for (let i = 0; i < n; i++) {
          const d = s[0] * nx + s[1] * ny;
          if (d < 0) {
            s[0] -= 2 * d * nx;
            s[1] -= 2 * d * ny;
            rowMix(s, 1 - 2 * nx * nx, -2 * nx * ny, -2 * nx * ny, 1 - 2 * ny * ny);
          }
          if (s[1] < 0) {
            s[1] = -s[1];
            s[4] = -s[4];
            s[5] = -s[5];
          }
        }
        s[0] = s[0] * k - 0.5;
        s[1] *= k;
        rowMix(s, k, 0, 0, k);
      };
    },
  },
  newton: {
    from: 'newton',
    make: (rng) => {
      const a = rng.range(0.6, 1.4);
      return (s) => {
        // One relaxed Newton step for z³ = 1: z(1 − a/3) + a/(3z²).
        const x = s[0],
          y = s[1];
        const r2 = x * x + y * y + 0.004;
        const ur = x / r2,
          ui = -y / r2;
        const vr = ur * ur - ui * ui,
          vi = 2 * ur * ui;
        const wr = vr * ur - vi * ui,
          wi = vr * ui + vi * ur;
        const k = 1 - a / 3;
        const dr = k - ((2 * a) / 3) * wr,
          di = -((2 * a) / 3) * wi;
        rowMix(s, dr, -di, di, dr);
        s[0] = x * k + (a / 3) * vr;
        s[1] = y * k + (a / 3) * vi;
      };
    },
  },
  clifford: {
    from: 'clifford',
    make: (rng) => {
      const a = rng.range(1.2, 2.2),
        b = rng.range(1.2, 2.2),
        c = rng.range(-1, 1),
        d = rng.range(-1, 1);
      return (s) => {
        const x = s[0],
          y = s[1];
        rowMix(s, -c * a * Math.sin(a * x), a * Math.cos(a * y), b * Math.cos(b * x), -d * b * Math.sin(b * y));
        s[0] = Math.sin(a * y) + c * Math.cos(a * x);
        s[1] = Math.sin(b * x) + d * Math.cos(b * y);
      };
    },
  },
  logistic: {
    from: 'lyapunov',
    make: (rng) => {
      const a = rng.range(2.8, 3.9),
        b = rng.range(2.8, 3.9);
      return (s) => {
        // The logistic map on both coordinates, coupled crosswise.
        const x = s[0] * 0.5 + 0.5,
          y = s[1] * 0.5 + 0.5;
        rowMix(s, 0, a * (1 - 2 * y), b * (1 - 2 * x), 0);
        s[0] = 2 * a * y * (1 - y) - 1;
        s[1] = 2 * b * x * (1 - x) - 1;
      };
    },
  },
  dragon: {
    from: 'dragon',
    make: (rng) => {
      const k = rng.range(1.2, 1.55),
        fold = rng.range(0.2, 0.9);
      const c = Math.SQRT1_2 * k;
      return (s) => {
        // Paper folding: turn by 45° and fold along the middle.
        const x = s[0],
          y = s[1];
        rowMix(s, c, -c, c, c);
        s[0] = (x - y) * c;
        s[1] = (x + y) * c;
        if (s[0] < 0) {
          s[0] = -s[0];
          s[2] = -s[2];
          s[3] = -s[3];
        }
        s[0] -= fold;
      };
    },
  },
};

function invert(s: State, power: number): void {
  const x = s[0],
    y = s[1];
  const r2 = x * x + y * y + 1e-9;
  const k = power / r2;
  const ux = (2 * x * x) / r2,
    uy = (2 * y * y) / r2,
    uxy = (2 * x * y) / r2;
  rowMix(s, k * (1 - ux), -k * uxy, -k * uxy, k * (1 - uy));
  s[0] = x * k;
  s[1] = y * k;
}

function orbit(rng: Rng, recipe: Recipe): Built {
  const names = Object.keys(STEPS);
  const count = rng.int(2, 4);
  const chosen: string[] = [];
  // At least one step must stretch the plane, otherwise nothing is chaotic.
  chosen.push(rng.pick(['square', 'square', 'power', 'carpet', 'snowflake', 'dragon', 'box']));
  while (chosen.length < count) {
    const name = rng.pick(names);
    if (!chosen.includes(name)) chosen.splice(rng.int(0, chosen.length), 0, name);
  }
  const steps = chosen.map((name) => {
    recipe.add(STEPS[name].from);
    return STEPS[name].make(rng);
  });
  const trap = bakeAny(rng, recipe, rng.next() < 0.75 ? LINEAR_TRAPS : TRAPS);
  const isJulia = rng.next() < 0.55;
  if (isJulia) recipe.add('julia');
  const angle = rng.range(0, TAU),
    radius = rng.range(0.25, 0.85);
  const jx = radius * Math.cos(angle),
    jy = radius * Math.sin(angle);
  const own = isJulia ? rng.range(0, 0.25) : rng.range(0.6, 1);
  const iterations = rng.int(9, 26);
  const trapScale = rng.range(0.35, 1.1);
  const trapTurn = rng.range(0, TAU);
  const tc = Math.cos(trapTurn) * trapScale,
    ts = Math.sin(trapTurn) * trapScale;
  const tx = rng.range(-0.5, 0.5),
    ty = rng.range(-0.5, 0.5);
  const decay = rng.range(0.72, 0.93);
  const kTone = rng.range(0.6, 1.8),
    kTime = rng.range(0.4, 1.2),
    kNear = rng.range(0.2, 0.9);
  const s = new Float64Array(6);
  const scale = logRange(rng, 0.25, 1.5);
  const sample: Sampler = (px, py, out) => {
    s[0] = px;
    s[1] = py;
    s[2] = 1;
    s[3] = 0;
    s[4] = 0;
    s[5] = 1;
    const cr = jx * (1 - own) + px * own,
      ci = jy * (1 - own) + py * own;
    let time = 0,
      near = 1e9,
      caught = 0,
      tone = 0,
      weight = 1,
      sum = 0;
    let gx = 1,
      gy = 0;
    for (let n = 0; n < iterations; n++) {
      for (const step of steps) step(s);
      s[0] += cr;
      s[1] += ci;
      s[2] += own;
      s[5] += own;
      const r = Math.sqrt(s[0] * s[0] + s[1] * s[1]);
      if (!(r < 1e6)) break;
      time += Math.exp(-r);
      if (r < near) {
        near = r;
        gx = s[0] * s[2] + s[1] * s[4];
        gy = s[0] * s[3] + s[1] * s[5];
      }
      const u = s[0] * tc - s[1] * ts + tx,
        v = s[0] * ts + s[1] * tc + ty;
      // The size of one pixel after the map: too small details of the trap are skipped.
      const stretch = Math.abs(s[2]) + Math.abs(s[3]) + Math.abs(s[4]) + Math.abs(s[5]);
      const visible = 1 / (1 + (stretch * scale * trapScale * 0.004) ** 2);
      const hit = trap.line(u, v) * weight * visible;
      if (hit > caught) caught = hit;
      const w = weight * visible;
      tone += trap.tone(u, v) * w;
      sum += w;
      weight *= decay;
      if (r > 60) break;
    }
    const g = Math.hypot(gx, gy) + 1e-12;
    out[0] = kTone * (tone / (sum + 0.15)) * 2 + kTime * time + kNear * Math.log(near + 0.02);
    out[1] = clamp01(caught * 0.95);
    out[2] = clamp01(relief((gx / g) * 0.7, (gy / g) * 0.7) * (0.72 + 0.4 * Math.min(1, near * 1.4)));
    out[3] = 1;
  };
  const cam = { cx: rng.range(-0.6, 0.6), cy: rng.range(-0.6, 0.6), scale, angle: rng.range(0, TAU) };
  return { sample: withCamera(cam, sample) };
}

/* ----------------------------------------------------------------------- solid */

type Step3 = (p: Float64Array) => void;

/** Steps in space: p = [x, y, z, derivative]. */
const STEPS3: Record<string, { from: FractalId; power?: boolean; make: (rng: Rng) => Step3 }> = {
  bulb: {
    from: 'mandelbulb',
    power: true,
    make: (rng) => {
      const n = rng.int(2, 8);
      return (p) => {
        const r = Math.sqrt(p[0] * p[0] + p[1] * p[1] + p[2] * p[2]) + 1e-12;
        let k = 1;
        for (let i = 1; i < n; i++) k *= r;
        p[3] *= n * k;
        bulbPower(p, r, n, k * r);
      };
    },
  },
  quaternion: {
    from: 'quaternionJulia',
    power: true,
    make: () => (p) => {
      const x = p[0],
        y = p[1],
        z = p[2];
      p[3] *= 2 * Math.sqrt(x * x + y * y + z * z);
      p[0] = x * x - y * y - z * z;
      p[1] = 2 * x * y;
      p[2] = 2 * x * z;
    },
  },
  box: {
    from: 'mandelbox',
    make: (rng) => {
      const l = rng.range(0.7, 1.1),
        min = rng.range(0.2, 0.5),
        scale = rng.range(1.5, 2.2) * (rng.next() < 0.5 ? -1 : 1);
      return (p) => {
        for (let i = 0; i < 3; i++) p[i] = Math.abs(p[i] + l) - Math.abs(p[i] - l) - p[i];
        const r2 = p[0] * p[0] + p[1] * p[1] + p[2] * p[2];
        const k = (r2 < min ? 1 / min : r2 < 1 ? 1 / r2 : 1) * scale;
        p[0] *= k;
        p[1] *= k;
        p[2] *= k;
        p[3] *= Math.abs(k);
      };
    },
  },
  menger: {
    from: 'mengerSponge',
    make: (rng) => {
      const k = rng.range(2.2, 3),
        o = rng.range(0.8, 1.05);
      return (p) => {
        let x = Math.abs(p[0]),
          y = Math.abs(p[1]),
          z = Math.abs(p[2]),
          t: number;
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
        p[0] = x * k - o * (k - 1);
        p[1] = y * k - o * (k - 1);
        p[2] = z * k;
        if (p[2] > 0.5 * o * (k - 1)) p[2] -= o * (k - 1);
        p[3] *= k;
      };
    },
  },
  tetra: {
    from: 'sierpinskiTetrahedron',
    make: (rng) => {
      const k = rng.range(1.7, 2.1),
        o = rng.range(0.7, 1);
      return (p) => {
        let t: number;
        if (p[0] + p[1] < 0) {
          t = -p[1];
          p[1] = -p[0];
          p[0] = t;
        }
        if (p[0] + p[2] < 0) {
          t = -p[2];
          p[2] = -p[0];
          p[0] = t;
        }
        if (p[1] + p[2] < 0) {
          t = -p[2];
          p[2] = -p[1];
          p[1] = t;
        }
        for (let i = 0; i < 3; i++) p[i] = p[i] * k - o * (k - 1);
        p[3] *= k;
      };
    },
  },
  turn: {
    from: 'koch',
    make: (rng) => {
      const a = rng.range(0.2, 1.3),
        b = rng.range(0.2, 1.3);
      const ca = Math.cos(a),
        sa = Math.sin(a),
        cb = Math.cos(b),
        sb = Math.sin(b);
      return (p) => {
        const x = Math.abs(p[0]) * ca - p[1] * sa,
          y = Math.abs(p[0]) * sa + p[1] * ca;
        p[0] = x * cb - p[2] * sb;
        p[1] = y;
        p[2] = x * sb + p[2] * cb;
      };
    },
  },
  inversion: {
    from: 'kleinian',
    make: (rng) => {
      const min = rng.range(0.3, 0.6),
        q = rng.range(1, 1.25);
      return (p) => {
        // The step of three-dimensional Kleinian groups: wrap, then invert in a sphere.
        for (let i = 0; i < 3; i++) p[i] -= 2 * q * Math.floor((p[i] / q + 1) / 2);
        const k = Math.max(1, 1.1 / Math.max(min, p[0] * p[0] + p[1] * p[1] + p[2] * p[2]));
        p[0] *= k;
        p[1] *= k;
        p[2] *= k;
        p[3] *= k;
      };
    },
  },
};

function solid(rng: Rng, recipe: Recipe): Built {
  const main = rng.pick(['bulb', 'quaternion', 'box', 'menger', 'tetra', 'inversion']);
  const others = Object.keys(STEPS3).filter((n) => n !== main);
  const chosen = [main];
  for (let i = rng.int(1, 2); i > 0; i--) {
    const name = rng.pick(others);
    if (!chosen.includes(name)) chosen.splice(rng.int(0, chosen.length), 0, name);
  }
  const steps = chosen.map((name) => {
    recipe.add(STEPS3[name].from);
    return STEPS3[name].make(rng);
  });
  const powered = chosen.some((name) => STEPS3[name].power);
  const paint = bakeAny(rng, recipe, TRAPS);
  const own = rng.next() < 0.5 ? rng.range(0.5, 1) : 0;
  const jx = rng.range(-0.6, 0.6),
    jy = rng.range(-0.6, 0.6),
    jz = rng.range(-0.6, 0.6);
  const rounds = powered ? rng.int(4, 6) : rng.int(5, 8);
  const limit = powered ? 6 : 400;
  const p = new Float64Array(4);
  const ks = rng.range(0.4, 1.2);
  const shape: Solid = (x, y, z, trap) => {
    const cx = x * own + jx * (1 - own),
      cy = y * own + jy * (1 - own),
      cz = z * own + jz * (1 - own);
    p[0] = x;
    p[1] = y;
    p[2] = z;
    p[3] = 1;
    let near = 1e9,
      lx = x,
      ly = y,
      thin = 1e9;
    let r2 = 0;
    for (let n = 0; n < rounds; n++) {
      for (const step of steps) step(p);
      p[0] += cx;
      p[1] += cy;
      p[2] += cz;
      p[3] += own;
      r2 = p[0] * p[0] + p[1] * p[1] + p[2] * p[2];
      if (r2 < near) {
        near = r2;
        lx = p[0];
        ly = p[1] + p[2] * 0.5;
      }
      thin = Math.min(thin, Math.abs(p[0]) + Math.abs(p[2]) * 0.3);
      if (r2 > limit) break;
    }
    const r = Math.sqrt(r2);
    trap[0] = near;
    trap[1] = thin;
    trap[2] = lx * ks;
    trap[3] = ly * ks;
    return powered ? (0.32 * Math.log(Math.max(r, 1.0001)) * r) / p[3] : (0.7 * (r - 2.2)) / p[3];
  };
  // The surface is painted with another fractal at the place the orbit remembers.
  const finish = (trap: Float64Array) => {
    const [near, thin, u, v] = trap;
    trap[0] = Math.sqrt(near) * 1.2 + paint.tone(u, v) * 1.9;
    trap[1] = Math.max(Math.exp(-thin * 24), paint.line(u, v) * 0.8);
  };
  const bound = 1.5;
  const view = {
    distance: rng.range(1.55, 2.1),
    lens: rng.range(0.5, 0.8),
    bound,
    aimX: rng.range(-0.15, 0.15),
    aimY: rng.range(-0.12, 0.12),
  };
  // The sky behind the solid is one more fractal, far away and dark.
  const sky = bakeAny(rng, recipe, TRAPS);
  const zoom = rng.range(0.35, 0.9),
    dim = rng.range(0.3, 0.55);
  const backdrop: Sampler = (px, py, out) => {
    const t = sky.tone(px * zoom, py * zoom);
    out[0] = t * 2;
    out[1] = sky.line(px * zoom, py * zoom) * 0.25;
    out[2] = 0.1 + dim * t;
    out[3] = 0.9;
  };
  return { sample: renderSolid(shape, view, rng, 90, backdrop, finish) };
}

/* ----------------------------------------------------------------------- flame */

const turnMap = (k: number, deg: number, e: number, f: number): Affine => {
  const a = (deg * Math.PI) / 180;
  return [k * Math.cos(a), -k * Math.sin(a), k * Math.sin(a), k * Math.cos(a), e, f];
};
const gridMaps = (cells: [number, number][], n: number, spread = 1.3): Affine[] =>
  cells.map(([i, j]) => [1 / n, 0, 0, 1 / n, (i - (n - 1) / 2) * (spread / n) * 1.4, (j - (n - 1) / 2) * (spread / n) * 1.4]);

/** Exact self-similarity maps of known sets, centred on zero. */
const SELF_SIMILAR: Partial<Record<FractalId, Affine[]>> = {
  dragon: [turnMap(Math.SQRT1_2, 45, -0.35, 0), turnMap(Math.SQRT1_2, 135, 0.35, 0)],
  levy: [turnMap(Math.SQRT1_2, 45, -0.35, 0.2), turnMap(Math.SQRT1_2, -45, 0.35, 0.2)],
  koch: [turnMap(1 / 3, 0, -0.66, 0), turnMap(1 / 3, 60, -0.17, 0.29), turnMap(1 / 3, -60, 0.17, 0.29), turnMap(1 / 3, 0, 0.66, 0)],
  sierpinskiTetrahedron: [turnMap(0.5, 0, 0, 0.55), turnMap(0.5, 0, -0.48, -0.28), turnMap(0.5, 0, 0.48, -0.28)],
  sierpinskiCarpet: gridMaps(
    [
      [0, 0],
      [1, 0],
      [2, 0],
      [0, 1],
      [2, 1],
      [0, 2],
      [1, 2],
      [2, 2],
    ],
    3,
  ),
  vicsek: gridMaps(
    [
      [1, 0],
      [0, 1],
      [1, 1],
      [2, 1],
      [1, 2],
    ],
    3,
  ),
  cantor: gridMaps(
    [
      [0, 0],
      [2, 0],
      [0, 2],
      [2, 2],
    ],
    3,
  ),
  hilbert: [turnMap(0.5, 90, -0.4, -0.4), turnMap(0.5, 0, -0.4, 0.4), turnMap(0.5, 0, 0.4, 0.4), turnMap(0.5, -90, 0.4, -0.4)],
  gosper: Array.from({ length: 7 }, (_, i) =>
    turnMap(1 / Math.sqrt(7), 19.1, i ? 0.62 * Math.cos((i * Math.PI) / 3) : 0, i ? 0.62 * Math.sin((i * Math.PI) / 3) : 0),
  ),
  pythagorasTree: [turnMap(Math.cos(0.7), 40, -0.25, 0.5), turnMap(Math.sin(0.7), -50, 0.35, 0.45), turnMap(0.25, 0, 0, -0.6)],
};

/** Non-linear maps that bend the self-similar copies. */
const BENDS: { from: FractalId; make: (rng: Rng) => (p: Float64Array) => void }[] = [
  {
    from: 'clifford',
    make: (rng) => {
      let a: number, b: number, c: number, d: number;
      let tries = 0;
      do {
        a = rng.range(-2.2, 2.2);
        b = rng.range(-2.2, 2.2);
        c = rng.range(-1, 1);
        d = rng.range(-1, 1);
      } while (cliffordSpread(a, b, c, d) < 220 && ++tries < 40);
      return (p) => {
        const x = p[0] * 1.5,
          y = p[1] * 1.5;
        p[0] = (Math.sin(a * y) + c * Math.cos(a * x)) * 0.6;
        p[1] = (Math.sin(b * x) + d * Math.cos(b * y)) * 0.6;
      };
    },
  },
  {
    from: 'julia',
    make: (rng) => {
      const cr = rng.range(-1, 0.4),
        ci = rng.range(-0.7, 0.7);
      let side = 1;
      return (p) => {
        // The inverse of z² + c has two branches; they are taken in turn.
        const x = p[0] - cr,
          y = p[1] - ci;
        const r = Math.sqrt(Math.hypot(x, y));
        const a = Math.atan2(y, x) / 2;
        side = -side;
        p[0] = side * r * Math.cos(a) * 0.8;
        p[1] = side * r * Math.sin(a) * 0.8;
      };
    },
  },
  {
    from: 'apollonian',
    make: (rng) => {
      const k = rng.range(0.15, 0.4);
      return (p) => {
        const r = k / (p[0] * p[0] + p[1] * p[1] + 0.12);
        p[0] *= r;
        p[1] *= r;
      };
    },
  },
  {
    from: 'rossler',
    make: (rng) => {
      const k = rng.range(1.5, 4);
      return (p) => {
        const a = (p[0] * p[0] + p[1] * p[1]) * k;
        const c = Math.cos(a),
          s = Math.sin(a),
          x = p[0];
        p[0] = x * c - p[1] * s;
        p[1] = x * s + p[1] * c;
      };
    },
  },
  {
    from: 'newton',
    make: () => (p) => {
      const x = p[0],
        y = p[1],
        r2 = x * x + y * y + 0.12;
      const vr = (x * x - y * y) / (r2 * r2),
        vi = (-2 * x * y) / (r2 * r2);
      p[0] = Math.max(-1.6, Math.min(1.6, x * 0.667 + vr * 0.1));
      p[1] = Math.max(-1.6, Math.min(1.6, y * 0.667 + vi * 0.1));
    },
  },
];

function flame(rng: Rng, recipe: Recipe, detail: number): Built {
  recipe.add('hutchinson');
  const ids = Object.keys(SELF_SIMILAR) as FractalId[];
  const sets: Affine[][] = [];
  for (let i = 0; i < 2; i++) {
    const id = rng.pick(ids);
    recipe.add(id);
    const angle = rng.range(-30, 30);
    const spin = turnMap(rng.range(0.8, 1.05), angle, rng.range(-0.15, 0.15), rng.range(-0.15, 0.15));
    // The second family is turned and moved, so the two never coincide.
    sets.push(SELF_SIMILAR[id]!.map((m) => compose(i ? spin : turnMap(1, 0, 0, 0), m)));
  }
  const bends = [0, 1].map(() => {
    const b = rng.pick(BENDS);
    recipe.add(b.from);
    return { apply: b.make(rng), chance: rng.range(0.12, 0.45) };
  });
  const switchTo = rng.range(0.25, 0.6);
  const symmetry = rng.pick([1, 1, 2, 3, 5, 6]);
  const dice = rng.fork('dice');
  const p = new Float64Array(2);
  let tone = 0;
  const turns = Array.from({ length: symmetry }, (_, i) => [Math.cos((TAU * i) / symmetry), Math.sin((TAU * i) / symmetry)]);
  const cloud = {
    reset: () => {
      p[0] = p[1] = 0.1;
      tone = 0;
    },
    next: (out: Float64Array) => {
      const which = dice.next() < switchTo ? 1 : 0;
      const set = sets[which];
      const i = (dice.next() * set.length) | 0;
      const m = set[i];
      const x = m[0] * p[0] + m[1] * p[1] + m[4];
      p[1] = m[2] * p[0] + m[3] * p[1] + m[5];
      p[0] = x;
      const bend = bends[which];
      let bent = 0;
      if (dice.next() < bend.chance) {
        bend.apply(p);
        bent = 0.5;
      }
      if (!(Math.abs(p[0]) < 1e3 && Math.abs(p[1]) < 1e3)) p[0] = p[1] = 0.1;
      tone = (tone + which + i / set.length + bent) / 2;
      const t = turns[(dice.next() * symmetry) | 0];
      out[0] = p[0] * t[0] - p[1] * t[1];
      out[1] = p[0] * t[1] + p[1] * t[0];
      out[2] = tone;
    },
  };
  const cloudPart = drawCloud(cloud, rng, detail, [1, 2]).sample;
  // Space between the flames is filled with a quiet deep layer of another fractal.
  const back = bakeAny(rng, recipe, TRAPS);
  const zoom = rng.range(0.3, 0.8),
    dim = rng.range(0.25, 0.5);
  const sample: Sampler = (x, y, out) => {
    cloudPart(x, y, out);
    const free = 1 - out[3];
    const t = back.tone(x * zoom + out[0] * 0.04, y * zoom);
    out[0] = out[0] * out[3] + free * t * 0.8;
    out[2] = out[2] * out[3] + free * (0.12 + dim * t);
    out[3] = out[3] + free * 0.85;
  };
  return { sample };
}

function compose(a: Affine, b: Affine): Affine {
  return [
    a[0] * b[0] + a[1] * b[2],
    a[0] * b[1] + a[1] * b[3],
    a[2] * b[0] + a[3] * b[2],
    a[2] * b[1] + a[3] * b[3],
    a[0] * b[4] + a[1] * b[5] + a[4],
    a[2] * b[4] + a[3] * b[5] + a[5],
  ];
}

/* ---------------------------------------------------------------------- medium */

function medium(rng: Rng, recipe: Recipe): Built {
  recipe.add(rng.pick(['eden', 'percolation']));
  const ground = bakeAny(rng, recipe);
  const veins = bakeAny(rng, recipe, LINEAR_TRAPS);
  const n = 480;
  const inv = 1 / n;
  const hard = rng.range(2.5, 9),
    fast = rng.range(0.55, 0.95),
    rough = rng.range(0.2, 1.3);
  const cost = new Float32Array(n * n);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = (i + 0.5) * inv * 2 - 1,
        y = (j + 0.5) * inv * 2 - 1;
      // Bright places resist, lines of the second fractal are rivers for the front.
      const c = (0.25 + hard * ground.tone(x, y) ** 2) * (1 - fast * Math.min(1, veins.line(x, y))) * (1 + rough * rng.next());
      cost[j * n + i] = Math.max(0.02, c);
    }
  }
  const sources = Array.from({ length: rng.int(1, 6) }, () => rng.int(0, n - 1) * n + rng.int(0, n - 1));
  const raw = arrivalTimes(cost, n, sources);
  const time = blur(raw, n, 1);
  let top = 0;
  for (const t of time) if (t > top) top = t;
  for (let i = 0; i < time.length; i++) time[i] /= top;
  const rings = rng.range(4, 18),
    kGround = rng.range(0.15, 0.6),
    kLine = rng.range(0.3, 0.8);
  const e = 2.5 / n;
  const light = rng.range(9, 20);
  const sample: Sampler = (x, y, out) => {
    x = foldUnit(x) * 0.985;
    y = foldUnit(y) * 0.985;
    const t = gridRead(time, n, x, y);
    const gx = gridRead(time, n, x + e, y) - gridRead(time, n, x - e, y);
    const gy = gridRead(time, n, x, y + e) - gridRead(time, n, x, y - e);
    const f = t * rings - Math.floor(t * rings);
    out[0] = t * 2.4 + 0.22 * f + kGround * ground.tone(x, y);
    out[1] = clamp01(Math.max(kLine * veins.line(x, y), f > 0.9 ? (f - 0.9) * 5 : 0));
    out[2] = clamp01(relief(gx * light, gy * light) * (0.75 + 0.35 * f));
    out[3] = 1;
  };
  const scale = rng.range(0.4, 0.95);
  return { sample: withCamera({ cx: rng.range(-0.3, 0.3), cy: rng.range(-0.3, 0.3), scale, angle: rng.range(0, TAU) }, sample) };
}

/* ------------------------------------------------------------------------ lens */

function lens(rng: Rng, recipe: Recipe, detail: number): Built {
  const id = rng.pick(ALL);
  recipe.add(id);
  const main = fractalDef(id).build(rng.fork('main'), detail).sample;
  const curve = toneCurve(main, 1, 1, 40);
  const glass = bakeAny(rng, recipe);
  const seam = bakeAny(rng, recipe, LINEAR_TRAPS);
  const n = glass.n;
  const height = blur(glass.toneGrid, n, 3);
  const inner = 1 - 4 / n;
  const h = (x: number, y: number) => gridRead(height, n, foldUnit(x) * inner, foldUnit(y) * inner);
  const gs = rng.range(0.4, 0.95),
    bend = rng.range(0.03, 0.12),
    twist = rng.range(-1.2, 1.2),
    kGlass = rng.range(0.3, 0.9);
  const ss = rng.range(0.4, 1),
    kSeam = rng.range(0.35, 0.8);
  const step = 3 / n;
  const split = rng.next() < 0.5 ? rng.range(0.35, 0.65) : 2;
  const e = 0.03;
  const sample: Sampler = (x, y, out) => {
    const u = x * gs,
      v = y * gs;
    const g = h(u, v);
    const gx = (h(u + step, v) - h(u - step, v)) / (2 * step),
      gy = (h(u, v + step) - h(u, v - step)) / (2 * step);
    // Refraction along the slope and a turn by the height.
    const a = twist * g;
    const c = Math.cos(a),
      s = Math.sin(a);
    let qx = x * c - y * s + bend * gx,
      qy = x * s + y * c + bend * gy;
    let other = 0;
    if (g > split) {
      // High places show the same fractal turned inside out.
      const k = 0.42 / (qx * qx + qy * qy + 0.12);
      qx *= k;
      qy *= k;
      other = smooth(split, split + e, g);
    }
    main(qx, qy, out);
    out[0] = curve(out[0]) * 1.6 + kGlass * g + other * 0.4;
    out[1] = clamp01(Math.max(out[1] * 0.8, kSeam * seam.line(x * ss + g * 0.1, y * ss)));
    out[2] = clamp01(out[2] * (0.62 + 0.62 * relief(gx * 0.35, gy * 0.35)));
    out[3] = 0.25 + 0.75 * out[3];
  };
  return { sample };
}

/* ------------------------------------------------------------------------------ */

const KINDS: [HybridKind, number][] = [
  ['orbit', 0.36],
  ['solid', 0.16],
  ['flame', 0.14],
  ['medium', 0.14],
  ['lens', 0.2],
];

export function buildHybrid(rng: Rng, detail: number): Hybrid {
  const recipe = new Recipe();
  let dice = rng.next();
  let kind: HybridKind = 'orbit';
  for (const [name, share] of KINDS) {
    kind = name;
    if ((dice -= share) < 0) break;
  }
  const make = { orbit, solid, flame, medium, lens }[kind];
  const built = make(rng, recipe, detail);
  const chances = { orbit: [0.5, 0.2], solid: [0.15], flame: [0.35], medium: [0.55, 0.25], lens: [0.45, 0.15] }[kind];
  let warps = pickWarps(rng, recipe, chances);
  // Every new fractal is made of at least three known ones.
  while (recipe.list.length < 3) warps = [...warps, WARPS[rng.pick(WARP_NAMES)](rng, recipe)];
  return { kind, recipe: recipe.list, sample: warped(built.sample, warps) };
}
