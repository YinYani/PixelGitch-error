import type { Rng } from '../engine/glitchRng';
import {
  clamp01,
  fitSegments,
  logRange,
  polyline,
  segmentField,
  smooth,
  TAU,
  withCamera,
  type Build,
  type Sampler,
  type Segments,
} from './core';

/** Lindenmayer system: rewrites the axiom, then a turtle draws every "F", "A" and "B" marked as a step. */
interface LSystem {
  axiom: string;
  rules: Record<string, string>;
  /** Degrees. */
  angle: number;
  draw: string;
  order: [number, number];
}

const SYSTEMS = {
  koch: { axiom: 'F--F--F', rules: { F: 'F+F--F+F' }, angle: 60, draw: 'F', order: [5, 7] },
  hilbert: { axiom: 'A', rules: { A: '+BF-AFA-FB+', B: '-AF+BFB+FA-' }, angle: 90, draw: 'F', order: [5, 7] },
  moore: { axiom: 'LFL+F+LFL', rules: { L: '-RF+LFL+FR-', R: '+LF-RFR-FL+' }, angle: 90, draw: 'F', order: [4, 6] },
  peano: {
    axiom: 'X',
    rules: { X: 'XFYFX+F+YFXFY-F-XFYFX', Y: 'YFXFY-F-XFYFX+F+YFXFY' },
    angle: 90,
    draw: 'F',
    order: [3, 4],
  },
  dragon: { axiom: 'FX', rules: { X: 'X+YF+', Y: '-FX-Y' }, angle: 90, draw: 'F', order: [11, 15] },
  levy: { axiom: 'F', rules: { F: '+F--F+' }, angle: 45, draw: 'F', order: [11, 14] },
  gosper: { axiom: 'A', rules: { A: 'A-B--B+A++AA+B-', B: '+A-BB--B-A++A+B' }, angle: 60, draw: 'AB', order: [4, 5] },
} satisfies Record<string, LSystem>;

type CurveName = keyof typeof SYSTEMS;

/** Vertices x, y of the curve after `order` rewrites. */
function curvePoints(name: CurveName, order: number): Float64Array {
  const sys: LSystem = SYSTEMS[name];
  const points: number[] = [0, 0];
  const step = (sys.angle * Math.PI) / 180;
  let x = 0,
    y = 0,
    dir = 0;
  const walk = (word: string, depth: number) => {
    for (let i = 0; i < word.length; i++) {
      const ch = word[i];
      if (ch === '+') dir++;
      else if (ch === '-') dir--;
      else {
        const rule = sys.rules[ch];
        if (rule && depth > 0) walk(rule, depth - 1);
        else if (sys.draw.includes(ch)) {
          x += Math.cos(dir * step);
          y += Math.sin(dir * step);
          points.push(x, y);
        }
      }
    }
  };
  walk(sys.axiom, order);
  return Float64Array.from(points);
}

/** Paints a line drawing so that it fills the plane: tubes, tiles or echoes around the line. */
export function inkSampler(seg: Segments, rng: Rng, gap: number): Sampler {
  const field = segmentField(seg);
  const f = new Float64Array(3);
  const style = rng.int(0, 2);
  const width = gap * rng.range(0.16, 0.36);
  const cycles = rng.range(1.2, 5);
  const echo = rng.range(0.5, 1.6) / gap;
  return (x, y, out) => {
    field(x, y, f);
    const d = f[0];
    const q = d / width;
    const near = Math.exp(-d / (gap * 5));
    const ink = 1 - smooth(0.85, 1.15, q);
    if (style === 0) {
      // Round tubes with a dark gap between them.
      const h = q < 1 ? Math.sqrt(1 - q * q) : 0;
      out[0] = f[1] * cycles + (q < 1 ? 0 : 0.35 + d * echo * 0.15);
      out[1] = h > 0.93 ? (h - 0.93) * 9 : 0;
      out[2] = ink * (0.25 + 0.7 * h) + (1 - ink) * 0.24;
      out[3] = ink + (1 - ink) * 0.55 * near;
    } else if (style === 1) {
      // Every point takes the colour of the nearest moment of the curve.
      out[0] = f[1] * cycles + 0.12 * Math.min(4, d / gap);
      out[1] = Math.exp(-q * q * 1.6);
      out[2] = clamp01(0.75 - 0.4 * Math.min(1, d / gap));
      out[3] = 0.35 + 0.65 * near;
    } else {
      // Echo lines at equal distances from the curve.
      const wave = 0.5 + 0.5 * Math.cos(d * echo * TAU);
      out[0] = f[1] * cycles + d * echo * 0.5;
      out[1] = Math.exp(-q * q) + 0.3 * wave ** 8 * near;
      out[2] = 0.3 + 0.45 * wave;
      out[3] = 0.3 + 0.7 * near;
    }
  };
}

/** A camera that always looks at some part of the drawing. */
export function aimAt(seg: Segments, rng: Rng, minScale: number, maxScale: number) {
  const i = rng.int(0, seg.count - 1) * 4;
  const scale = logRange(rng, minScale, maxScale);
  const pull = Math.min(1, scale * 1.05);
  return { cx: seg.xy[i] * (1 - pull), cy: seg.xy[i + 1] * (1 - pull), scale, angle: rng.range(0, TAU) };
}

function curve(name: CurveName): Build {
  return (rng) => {
    const [lo, hi] = SYSTEMS[name].order as [number, number];
    const order = rng.int(lo, hi);
    const points = curvePoints(name, order);
    const seg = fitSegments(polyline(points));
    const gap = Math.hypot(seg.xy[2] - seg.xy[0], seg.xy[3] - seg.xy[1]) * (name === 'koch' ? 4 : 1);
    // About 20 to 60 windings across the picture.
    const min = Math.min(0.75, Math.max(0.12, gap * 9));
    const cam = aimAt(seg, rng, min, Math.max(min * 1.05, Math.min(0.85, gap * 45)));
    return { sample: withCamera(cam, inkSampler(seg, rng, gap)), note: `n = ${order}` };
  };
}

export const hilbert = curve('hilbert');
export const moore = curve('moore');
export const peano = curve('peano');
export const dragon = curve('dragon');
export const levy = curve('levy');
export const gosper = curve('gosper');

/** Koch snowflake; nested copies fill the inside the way the classic tiling does. */
export const koch: Build = (rng) => {
  const order = rng.int(4, 6);
  const points = curvePoints('koch', order);
  const rings = rng.int(3, 7);
  const shrink = rng.next() < 0.5 ? 1 / Math.sqrt(3) : rng.range(0.6, 0.82);
  const seg0 = fitSegments(polyline(points));
  const all: Segments = {
    xy: new Float32Array(seg0.count * 4 * rings),
    tone: new Float32Array(seg0.count * rings),
    count: seg0.count * rings,
  };
  for (let r = 0; r < rings; r++) {
    // √3 smaller and turned by 30° is again a snowflake that fits the first one.
    const k = shrink ** r;
    const angle = (Math.PI / 6) * r;
    const c = Math.cos(angle) * k,
      s = Math.sin(angle) * k;
    for (let i = 0; i < seg0.count; i++) {
      const o = (r * seg0.count + i) * 4;
      for (let e = 0; e < 4; e += 2) {
        const x = seg0.xy[i * 4 + e],
          y = seg0.xy[i * 4 + e + 1];
        all.xy[o + e] = x * c - y * s;
        all.xy[o + e + 1] = x * s + y * c;
      }
      all.tone[r * seg0.count + i] = r / rings + (0.25 * i) / seg0.count;
    }
  }
  const cam = aimAt(all, rng, 0.28, 0.8);
  return { sample: withCamera(cam, inkSampler(all, rng, 0.06)), note: `n = ${order}` };
};

/** Pythagoras tree: a square carries two smaller ones on the legs of a right triangle. */
function pythagorasSegments(angle: number, depth: number): Segments {
  const xy: number[] = [];
  const tone: number[] = [];
  const cos = Math.cos(angle),
    sin = Math.sin(angle);
  const grow = (x: number, y: number, ux: number, uy: number, level: number) => {
    // Base edge from (x, y) along u; the square stands on its left side.
    const vx = -uy,
      vy = ux;
    const p = [x, y, x + ux, y + uy, x + ux + vx, y + uy + vy, x + vx, y + vy];
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      xy.push(p[i * 2], p[i * 2 + 1], p[j * 2], p[j * 2 + 1]);
      tone.push(level / depth);
    }
    if (level + 1 >= depth) return;
    const lx = (ux * cos - uy * sin) * cos,
      ly = (ux * sin + uy * cos) * cos;
    grow(p[6], p[7], lx, ly, level + 1);
    grow(p[6] + lx, p[7] + ly, ux - lx, uy - ly, level + 1);
  };
  grow(0, 0, 1, 0, 0);
  return { xy: Float32Array.from(xy), tone: Float32Array.from(tone), count: tone.length };
}

export const pythagorasTree: Build = (rng) => {
  const angle = (rng.range(28, 62) * Math.PI) / 180;
  const depth = rng.int(10, 12);
  const seg = fitSegments(pythagorasSegments(angle, depth));
  const sample = inkSampler(seg, rng, rng.range(0.02, 0.035));
  const cam = aimAt(seg, rng, 0.25, 0.7);
  return {
    sample: withCamera({ ...cam, angle: Math.PI + rng.range(-0.6, 0.6) }, sample),
    note: `${Math.round((angle * 180) / Math.PI)}°, n = ${depth}`,
  };
};
