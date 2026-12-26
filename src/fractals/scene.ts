import { renderSmooth } from '../engine/antialias';
import { createRng } from '../engine/glitchRng';
import { fractalDef, type FractalId } from './catalog';
import { clamp01, isFinal, smooth, swaying, type Built, type Sampler } from './core';
import { buildHybrid } from './hybrid';
import { createPalette, type Palette } from './palette';

/** 'hybrid' mixes the mathematics of several fractals; otherwise one fractal alone. */
export type FractalChoice = 'hybrid' | FractalId;

export interface SceneRequest {
  seed: number;
  fractal: FractalChoice;
  /** Width divided by height of the final picture. */
  aspect: number;
  /** Which of the candidates of this seed is drawn. */
  attempt: number;
  /** ≥ 1: grid resolution of point clouds, grows with the picture. */
  detail: number;
}

export interface Scene {
  /** r, g, b of a point of the picture plane, 0..255. */
  colour: (x: number, y: number, rgb: Float64Array) => void;
  recipe: FractalId[];
  /** How the hybrid is put together, or 'single'. */
  kind: string;
  note: string;
  halfW: number;
  halfH: number;
}

const CURVE = 256;
/** Slope at a point between two rising pieces (harmonic mean: no overshoot). */
const slope = (a: number, b: number) => (a + b > 0 ? (2 * a * b) / (a + b) : 0);

/**
 * Tone values of a fractal are unevenly spread. A coarse probe gives their
 * distribution, and its (softened) cumulative curve maps them evenly to 0..1.
 */
export function toneCurve(sample: Sampler, halfW: number, halfH: number, side = 56, fine = false): (tone: number) => number {
  const out = new Float64Array(4);
  const values: number[] = [];
  for (let j = 0; j < side; j++) {
    for (let i = 0; i < side; i++) {
      sample((((i + 0.5) / side) * 2 - 1) * halfW, (((j + 0.5) / side) * 2 - 1) * halfH, out);
      if (out[3] > 0.2 && Number.isFinite(out[0])) values.push(out[0]);
    }
  }
  if (values.length < 8) return (t) => clamp01(t * 0.2);
  values.sort((a, b) => a - b);
  const lo = values[Math.floor(values.length * 0.01)];
  const hi = values[Math.min(values.length - 1, Math.floor(values.length * 0.99))];
  const span = hi - lo || 1;
  const curve = new Float32Array(CURVE + 1);
  let k = 0;
  for (let i = 0; i <= CURVE; i++) {
    const v = lo + (span * i) / CURVE;
    while (k < values.length && values[k] <= v) k++;
    curve[i] = 0.72 * (k / values.length) + 0.28 * (i / CURVE);
  }
  return (tone) => {
    const t = ((tone - lo) / span) * CURVE;
    if (!(t > 0)) return curve[0];
    if (t >= CURVE) return 1;
    const i = Math.floor(t);
    const f = t - i;
    const step = curve[i + 1] - curve[i];
    if (!fine) return curve[i] + step * f;
    // Straight pieces meet at angles, which the eye sees as rings in a soft gradient.
    // This curve goes through the same points without corners and never turns back.
    const from = slope(step, i > 0 ? curve[i] - curve[i - 1] : step);
    const to = slope(step, i + 2 <= CURVE ? curve[i + 2] - curve[i + 1] : step);
    return curve[i] + f * (from + f * (3 * step - 2 * from - to + f * (from + to - 2 * step)));
  };
}

/** How tones become colours. */
export interface Look extends Palette {
  cycles: number;
  shift: number;
  glow: number;
  contrast: number;
}

/** What a scene is made of, for those who move or mix it. */
export interface Parts extends Built {
  recipe: FractalId[];
  kind: string;
  look: Look;
}

export function createParts(req: Omit<SceneRequest, 'aspect'>, shape = 0): Parts {
  const rng = createRng(`${req.seed}::fractal::${req.fractal}::${req.attempt}`);
  const own = req.fractal !== 'hybrid' && 'bends' in fractalDef(req.fractal);
  const form = shape && !own ? swaying(rng.fork('shape'), shape) : rng.fork('shape');
  const hybrid = req.fractal === 'hybrid' ? buildHybrid(form, req.detail) : null;
  const built: Built = hybrid ?? fractalDef(req.fractal as FractalId).build(form, req.detail, shape);
  const paint = rng.fork('look');
  const look = {
    ...createPalette(paint),
    cycles: paint.pick([1, 1, 1.5, 2, 2.6]),
    shift: paint.range(0, 2),
    glow: paint.range(0.45, 0.95),
    contrast: paint.range(0.75, 1.1),
  };
  return { ...built, look, recipe: hybrid?.recipe ?? [req.fractal as FractalId], kind: hybrid?.kind ?? 'single' };
}

/** Colours a point: `tone` is 0..1, `s` holds the line, shade and body of the sampler. */
export function pigment({ ramp, line, ground, cycles, shift, glow, contrast }: Look) {
  return (tone: number, s: Float64Array, rgb: Float64Array) => {
    let t = tone * cycles + shift;
    t -= 2 * Math.floor(t / 2);
    if (t > 1) t = 2 - t;
    const p = t * 1024;
    const i = Math.min(1023, p | 0);
    const f = p - i;
    const o = i * 3;
    // 0.6 is neutral light; above it the colour goes towards white.
    const light = 1 + (s[2] / 0.6 - 1) * contrast;
    const dim = light < 1 ? Math.max(0, light) : 1;
    const white = light > 1 ? Math.min(0.5, (light - 1) * 0.55) : 0;
    const body = s[3];
    const edge = Math.min(1, s[1]) * glow;
    for (let c = 0; c < 3; c++) {
      let v = ramp[o + c] + (ramp[o + 3 + c] - ramp[o + c]) * f;
      v = v * dim + (255 - v) * white;
      v = ground[c] + (v - ground[c]) * body;
      rgb[c] = v + (line[c] - v) * edge;
    }
  };
}

/** Half of the frame on both sides; the long one is 1. */
export const halves = (aspect: number) => ({ halfW: Math.min(1, aspect), halfH: Math.min(1, 1 / aspect) });

export function createScene(req: SceneRequest): Scene {
  const { halfW, halfH } = halves(req.aspect);
  const { sample, look, recipe, kind, note } = createParts(req);
  const curve = toneCurve(sample, halfW, halfH, 56, isFinal(req.detail));
  const paint = pigment(look);
  const s = new Float64Array(4);
  const colour = (x: number, y: number, rgb: Float64Array) => {
    sample(x, y, s);
    paint(curve(s[0]), s, rgb);
  };
  return { colour, recipe, kind, note: note ?? '', halfW, halfH };
}

interface Quality {
  score: number;
  /** Clears every threshold. */
  good: boolean;
  contrast: number;
  entropy: number;
  /** Share of the frame that has something to look at. */
  filled: number;
  /** Difference between neighbouring pixels against the overall contrast. */
  noise: number;
  /** The same over 1.2 % of the frame: low means a blurry picture without detail. */
  detail: number;
  mean: number;
}

/** Looks at a small version of the picture and judges it like a strict viewer. */
export function judge(scene: Scene): Quality {
  const cols = 72;
  const rows = Math.max(12, Math.min(160, Math.round((cols * scene.halfH) / scene.halfW)));
  const rgb = new Float64Array(3);
  const lum = new Float64Array(cols * rows);
  const at = (x: number, y: number) => {
    scene.colour(x, y, rgb);
    return (0.3 * rgb[0] + 0.55 * rgb[1] + 0.15 * rgb[2]) / 255;
  };
  let mean = 0;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const v = at((((i + 0.5) / cols) * 2 - 1) * scene.halfW, (((j + 0.5) / rows) * 2 - 1) * scene.halfH);
      lum[j * cols + i] = v;
      mean += v;
    }
  }
  mean /= lum.length;
  let variance = 0;
  const bins = new Float64Array(24);
  for (const v of lum) {
    variance += (v - mean) ** 2;
    bins[Math.min(23, Math.floor(v * 24))]++;
  }
  const contrast = Math.sqrt(variance / lum.length);
  let entropy = 0;
  for (const b of bins) if (b) entropy -= (b / lum.length) * Math.log2(b / lum.length);
  const bw = 8,
    bh = 6;
  let filled = 0;
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      let n = 0,
        a = 0,
        b = 0;
      for (let j = Math.floor((by * rows) / bh); j < Math.floor(((by + 1) * rows) / bh); j++) {
        for (let i = Math.floor((bx * cols) / bw); i < Math.floor(((bx + 1) * cols) / bw); i++) {
          const v = lum[j * cols + i];
          n++;
          a += v;
          b += v * v;
        }
      }
      if (Math.sqrt(Math.max(0, b / n - (a / n) ** 2)) > 0.032) filled += 1 / (bw * bh);
    }
  }
  let step = 0;
  let far = 0;
  const pairs = 700;
  for (let i = 0; i < pairs; i++) {
    const x = (((i * 0.754877666) % 1) * 2 - 1) * scene.halfW,
      y = (((i * 0.569840296) % 1) * 2 - 1) * scene.halfH;
    const here = at(x, y);
    step += Math.abs(here - at(x + 0.002, y)) / pairs;
    far += Math.abs(here - at(x + 0.012, y + 0.012)) / pairs;
  }
  const noise = step / (contrast + 0.02);
  const detail = far / (contrast + 0.02);
  const score =
    1.2 * smooth(0.06, 0.2, contrast) +
    smooth(2.2, 4, entropy) +
    1.6 * smooth(0.45, 0.95, filled) +
    1.4 * (1 - smooth(0.28, 0.6, noise)) +
    1.4 * smooth(0.1, 0.4, detail) +
    0.6 * smooth(0.08, 0.2, mean) * (1 - smooth(0.7, 0.86, mean));
  return {
    score,
    good: contrast > 0.135 && entropy > 3.1 && filled > 0.8 && noise < 0.42 && detail > 0.28 && mean > 0.13 && mean < 0.78,
    contrast,
    entropy,
    filled,
    noise,
    detail,
    mean,
  };
}

export const MAX_ATTEMPTS = 10;
export const JUDGE_DETAIL = 0.55;

/** Rows y0..y1 of the picture. */
export function renderRows(scene: Scene, width: number, height: number, y0: number, y1: number): Uint8ClampedArray<ArrayBuffer> {
  const { colour, halfW, halfH } = scene;
  const kx = (2 * halfW) / width,
    ky = (2 * halfH) / height;
  return renderSmooth((x, y, rgb) => colour(x * kx - halfW, y * ky - halfH, rgb), width, y0, y1, { dither: true });
}

export const detailFor = (width: number, height: number) => Math.max(1, Math.max(width, height) / 1400);

/** The first candidate of a seed that looks good, or else the best of them. */
export function bestAttempt(base: Pick<SceneRequest, 'seed' | 'fractal' | 'aspect'>): number {
  let best = { attempt: 0, score: -1 };
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const { good, score } = judge(createScene({ ...base, attempt, detail: JUDGE_DETAIL }));
    if (good) return attempt;
    if (score > best.score) best = { attempt, score };
  }
  return best.attempt;
}
