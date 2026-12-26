import { renderSmooth, type Shader } from '../engine/antialias';
import { FRACTALS, type FractalId } from './catalog';
import { mix, TAU } from './core';
import { fieldOf, fieldRoom } from './field';
import { turnedPalette } from './palette';
import { createParts, halves, pigment, toneCurve, type FractalChoice, type Look, type Parts } from './scene';

/**
 * Fractals in motion. One frame is the fractal of the studio looked at from
 * nearer, turned, with moved colours, a bent formula, or on its way to another
 * fractal. With all of that at zero it is the same picture.
 */

export interface FilmScene {
  seed: number;
  fractal: FractalChoice;
  attempt: number;
}

export interface FilmFrame {
  from: FilmScene;
  /** The fractal it turns into. */
  to?: FilmScene;
  /** 0 = the first one, 1 = the second. */
  morph: number;
  /** Doublings: 1 = twice as close, 2 = four times. */
  zoom: number;
  /** Degrees. */
  turn: number;
  /** Shift of the picture as a share of its size. */
  x: number;
  y: number;
  /** The formula goes around and comes back at every whole number. */
  shape: number;
  /** Colours move along the palette and come back at every whole number. */
  colour: number;
  /** Degrees around the colour wheel. */
  hue: number;
  /** 1 = as it is; more = the colours change more often. */
  bands: number;
  /** Brightness of the thin lines, 1 = as it is. */
  glow: number;
}

export const DEEPEST = 20;
/** Formulas that show something new at every depth. The others are drawings and grids: they only become larger. */
const DEPTHS: Partial<Record<FractalChoice, number>> = {
  mandelbrot: DEEPEST,
  julia: DEEPEST,
  burningShip: DEEPEST,
  tricorn: DEEPEST,
  multibrot: DEEPEST,
  fatou: DEEPEST,
  apollonian: DEEPEST,
  kleinian: DEEPEST,
  newton: 7,
  // Clouds of points fall apart into grains.
  lorenz: 1.5,
  rossler: 1.5,
  aizawa: 1.5,
  clifford: 1.5,
  hutchinson: 1.5,
  hybrid: 3,
};
const SHALLOW = 4;
/** How close the camera may come, in doublings. */
export const depthOf = (fractal: FractalChoice) => DEPTHS[fractal] ?? SHALLOW;

/** Grown by chance: another number is another picture, not the same one a little bent. */
const STIFF: readonly FractalChoice[] = ['hybrid', 'clifford', 'lorenz', 'brownian', 'randomWalk', 'dla'];
export const bends = (fractal: FractalChoice) => !STIFF.includes(fractal);
export const FILM_CHOICES: readonly FractalChoice[] = ['hybrid', ...FRACTALS.map((f): FractalId => f.id)];

/** Scenes are slow to build, so the last ones stay. */
const KEEP = 6;
/** Between two of these depths the colours pass from one spread to the next. */
const PROBE = 56;

interface Reel extends Parts {
  /** Spread of the tones over the palette at a whole depth. */
  curve: (level: number) => (tone: number) => number;
}

const reels = new Map<string, Reel>();
const targets = new Map<string, [number, number]>();

function kept<T>(map: Map<string, T>, key: string, make: () => T, most: number): T {
  const old = map.get(key);
  const value = old ?? make();
  map.delete(key);
  map.set(key, value);
  if (map.size > most) map.delete(map.keys().next().value!);
  return value;
}

const nameOf = (s: FilmScene, aspect: number) => `${s.fractal}|${s.seed}|${s.attempt}|${aspect.toFixed(4)}`;

function reel(scene: FilmScene, aspect: number, detail: number, shape: number): Reel {
  const bend = bends(scene.fractal) ? shape - Math.floor(shape) : 0;
  return kept(
    reels,
    `${nameOf(scene, aspect)}|${detail}|${bend}`,
    () => {
      const parts = createParts({ ...scene, detail }, bend);
      const { halfW, halfH } = halves(aspect);
      const curves = new Map<number, (tone: number) => number>();
      return {
        ...parts,
        curve: (level) => {
          let curve = curves.get(level);
          if (!curve) {
            const [tx, ty] = level ? targetOf(scene, aspect) : [0, 0];
            const k = 2 ** -level;
            parts.focus?.(1 / k);
            curve = toneCurve((x, y, out) => parts.sample(tx + (x - tx) * k, ty + (y - ty) * k, out), halfW, halfH, PROBE, true);
            curves.set(level, curve);
          }
          return curve;
        },
      };
    },
    KEEP,
  );
}

/**
 * The place the camera goes to: from the whole picture always on to the part
 * with the most to see, so that there is something at every depth.
 */
function targetOf(scene: FilmScene, aspect: number): [number, number] {
  return kept(
    targets,
    nameOf(scene, aspect),
    () => {
      const { sample, focus } = createParts({ ...scene, detail: 1 });
      const { halfW, halfH } = halves(aspect);
      const side = 27;
      const cells = 9;
      const out = new Float64Array(4);
      const seen = new Float64Array(side * side * 2);
      // Not at the very edge, or most of the way would lead past the picture.
      let [cx, cy, w, h] = [0, 0, halfW * 0.6, halfH * 0.6];
      for (let level = 0; level <= depthOf(scene.fractal); level += 2, w /= 4, h /= 4) {
        focus?.(2 ** level);
        for (let j = 0, o = 0; j < side; j++)
          for (let i = 0; i < side; i++, o += 2) {
            sample(cx + (((i + 0.5) / side) * 2 - 1) * w, cy + (((j + 0.5) / side) * 2 - 1) * h, out);
            seen[o] = Number.isFinite(out[0]) ? out[0] * out[3] : 0;
            seen[o + 1] = out[1] + out[2];
          }
        let best = -1;
        let at = [0, 0];
        for (let v = 0; v < cells; v++)
          for (let u = 0; u < cells; u++) {
            // Many different neighbours, but no single far-off value that decides alone.
            let lively = 0;
            for (let j = 0; j < 3; j++)
              for (let i = 0; i < 2; i++) {
                const a = ((v * 3 + j) * side + u * 3 + i) * 2;
                const b = ((v * 3 + i) * side + u * 3 + j) * 2;
                const down = b + side * 2;
                lively += Math.min(1.5, Math.abs(seen[a] - seen[a + 2])) + Math.min(1.5, Math.abs(seen[b] - seen[down]));
                lively += Math.abs(seen[a + 1] - seen[a + 3]) + Math.abs(seen[b + 1] - seen[down + 1]);
              }
            const [x, y] = [((u + 0.5) / cells) * 2 - 1, ((v + 0.5) / cells) * 2 - 1];
            lively *= 1 - 0.35 * Math.hypot(x, y);
            if (lively > best) [best, at] = [lively, [x, y]];
          }
        cx += at[0] * w;
        cy += at[1] * h;
      }
      return [cx, cy];
    },
    KEEP * 4,
  );
}

function mixLooks(a: Look, b: Look, m: number): Look {
  const each = <T extends ArrayLike<number>>(p: T, q: T) => Float32Array.from(p, (v, i) => mix(v, q[i], m));
  const three = (p: Look['line'], q: Look['line']) => [...each(p, q)] as Look['line'];
  return {
    ramp: each(a.ramp, b.ramp),
    line: three(a.line, b.line),
    ground: three(a.ground, b.ground),
    cycles: mix(a.cycles, b.cycles, m),
    shift: mix(a.shift, b.shift, m),
    glow: mix(a.glow, b.glow, m),
    contrast: mix(a.contrast, b.contrast, m),
  };
}

/** Writes tone (already spread over the palette), line, shade and body of one fractal at a place of the frame. */
function sight(scene: FilmScene, f: FilmFrame, aspect: number, detail: number) {
  const zoom = Math.min(depthOf(scene.fractal), Math.max(0, f.zoom));
  const level = Math.floor(zoom);
  const part = zoom - level;
  const { sample, focus, curve, look } = reel(scene, aspect, detail, f.shape);
  const [tx, ty] = zoom ? targetOf(scene, aspect) : [0, 0];
  const low = curve(level);
  const high = part ? curve(level + 1) : low;
  const k = 2 ** -zoom;
  return {
    look,
    focus: () => focus?.(1 / k),
    read: (x: number, y: number, out: Float64Array) => {
      sample(tx + (x - tx) * k, ty + (y - ty) * k, out);
      const tone = low(out[0]);
      out[0] = part ? tone + (high(out[0]) - tone) * part : tone;
    },
  };
}

/** The same for frames that differ in their colours only. */
export const formOf = ({ from, to, morph, zoom, turn, x, y, shape }: Omit<FilmFrame, 'from' | 'to'> & { from: object; to?: object }): string =>
  JSON.stringify([from, to, morph, zoom, turn, x, y, shape]);

/** Rows y0..y1 of a frame. `quick` = fewer samples for a pixel. */
export function filmRows(f: FilmFrame, aspect: number, width: number, height: number, y0: number, y1: number, quick: boolean) {
  const { halfW, halfH } = halves(aspect);
  const detail = Math.max(1, Math.max(width, height) / 1400);
  const m = f.to ? Math.min(1, Math.max(0, f.morph)) : 0;
  const a = m < 1 ? sight(f.from, f, aspect, detail) : null;
  const b = m > 0 ? sight(f.to!, f, aspect, detail) : null;
  const own = a && b ? mixLooks(a.look, b.look, m) : (a ?? b)!.look;
  const paint = pigment({
    ...own,
    ...turnedPalette(own, f.hue),
    cycles: own.cycles * f.bands,
    shift: own.shift + 2 * (f.colour - Math.floor(f.colour)),
    glow: own.glow * f.glow,
  });
  a?.focus();
  b?.focus();
  const angle = (-f.turn / 360) * TAU;
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const [kx, ky] = [(2 * halfW) / width, (2 * halfH) / height];
  const [ox, oy] = [halfW * (1 + 2 * f.x), halfH * (1 + 2 * f.y)];
  const p = new Float64Array(4);
  const q = new Float64Array(4);
  const sample = (px: number, py: number, out: Float64Array) => {
    const x = px * kx - ox;
    const y = py * ky - oy;
    const u = x * c - y * s;
    const v = x * s + y * c;
    (a ?? b)!.read(u, v, out);
    if (a && b) {
      // The fields are mixed, not the pictures: outlines travel from one form to the other.
      b.read(u, v, q);
      for (let i = 0; i < 4; i++) out[i] += (q[i] - out[i]) * m;
    }
  };
  const field = quick ? fieldOf(`${formOf(f)}|${aspect}|${width}x${height}|${y0}-${y1}`, width, y0, y1 - y0) : null;
  const read = field?.reader(sample, fieldRoom) ?? sample;
  const shade: Shader = (px, py, rgb) => {
    read(px, py, p);
    paint(p[0], p, rgb);
  };
  return renderSmooth(shade, width, y0, y1, { dither: true, quick });
}
