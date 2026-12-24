import { createRng } from '../engine/glitchRng';
import { fractalDef, type FractalId } from './catalog';
import { clamp01, smooth, type Built, type Sampler } from './core';
import { buildHybrid } from './hybrid';
import { createPalette } from './palette';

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

/**
 * Tone values of a fractal are unevenly spread. A coarse probe gives their
 * distribution, and its (softened) cumulative curve maps them evenly to 0..1.
 */
export function toneCurve(sample: Sampler, halfW: number, halfH: number, side = 56): (tone: number) => number {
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
    return curve[i] + (curve[i + 1] - curve[i]) * (t - i);
  };
}

export function createScene(req: SceneRequest): Scene {
  const rng = createRng(`${req.seed}::fractal::${req.fractal}::${req.attempt}`);
  const halfW = Math.min(1, req.aspect);
  const halfH = Math.min(1, 1 / req.aspect);
  let built: Built;
  let recipe: FractalId[];
  let kind = 'single';
  if (req.fractal === 'hybrid') {
    const hybrid = buildHybrid(rng.fork('shape'), req.detail);
    built = hybrid;
    recipe = hybrid.recipe;
    kind = hybrid.kind;
  } else {
    built = fractalDef(req.fractal).build(rng.fork('shape'), req.detail);
    recipe = [req.fractal];
  }
  const { sample } = built;
  const look = rng.fork('look');
  const { ramp, line, ground } = createPalette(look);
  const curve = toneCurve(sample, halfW, halfH);
  const cycles = look.pick([1, 1, 1.5, 2, 2.6]);
  const shift = look.range(0, 2);
  const glow = look.range(0.45, 0.95);
  const contrast = look.range(0.75, 1.1);
  const s = new Float64Array(4);
  const colour = (x: number, y: number, rgb: Float64Array) => {
    sample(x, y, s);
    let t = curve(s[0]) * cycles + shift;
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
  return { colour, recipe, kind, note: built.note ?? '', halfW, halfH };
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

const EDGE = 26;

/**
 * Rows y0..y1 of the picture. Pixels that differ from their neighbours get three
 * more samples, so edges are smooth and flat places stay cheap.
 */
export function renderRows(scene: Scene, width: number, height: number, y0: number, y1: number): Uint8ClampedArray<ArrayBuffer> {
  const { colour, halfW, halfH } = scene;
  const rows = y1 - y0;
  const stride = width + 1;
  const rgb = new Float64Array(3);
  // One extra row below and one extra column on the right for the comparison.
  const raw = new Float32Array(stride * (rows + 1) * 3);
  const kx = (2 * halfW) / width,
    ky = (2 * halfH) / height;
  for (let j = 0, o = 0; j <= rows; j++) {
    const y = (y0 + j + 0.25) * ky - halfH;
    for (let i = 0; i <= width; i++, o += 3) {
      colour((i + 0.25) * kx - halfW, y, rgb);
      raw[o] = rgb[0];
      raw[o + 1] = rgb[1];
      raw[o + 2] = rgb[2];
    }
  }
  const out = new Uint8ClampedArray(width * rows * 4);
  for (let j = 0, o = 0; j < rows; j++) {
    for (let i = 0; i < width; i++, o += 4) {
      const a = (j * stride + i) * 3;
      const r = a + 3;
      const d = a + stride * 3;
      const diff =
        Math.max(Math.abs(raw[a] - raw[r]), Math.abs(raw[a] - raw[d])) +
        Math.max(Math.abs(raw[a + 1] - raw[r + 1]), Math.abs(raw[a + 1] - raw[d + 1])) +
        Math.max(Math.abs(raw[a + 2] - raw[r + 2]), Math.abs(raw[a + 2] - raw[d + 2]));
      let v0 = raw[a],
        v1 = raw[a + 1],
        v2 = raw[a + 2];
      if (diff > EDGE) {
        for (let k = 1; k < 4; k++) {
          colour((i + 0.25 + (k & 1) * 0.5) * kx - halfW, (y0 + j + 0.25 + (k >> 1) * 0.5) * ky - halfH, rgb);
          v0 += rgb[0];
          v1 += rgb[1];
          v2 += rgb[2];
        }
        v0 /= 4;
        v1 /= 4;
        v2 /= 4;
      }
      out[o] = v0;
      out[o + 1] = v1;
      out[o + 2] = v2;
      out[o + 3] = 255;
    }
  }
  return out;
}

export const detailFor = (width: number, height: number) => Math.max(1, Math.max(width, height) / 1400);
