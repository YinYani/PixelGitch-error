import type { Rng } from '../engine/glitchRng';
import { clamp01, mix, TAU } from './core';

/** Colours of one picture. The ramp is read with a triangle wave, so it has no seam. */
export interface Palette {
  /** 1024 linear steps of r, g, b in 0..255. */
  ramp: Float32Array;
  line: [number, number, number];
  ground: [number, number, number];
}

const RAMP = 1024;

/** OKLCH → sRGB: equal steps of lightness look equal in every hue. */
function oklch(l: number, c: number, h: number): [number, number, number] {
  return fromLab(l, c * Math.cos(h), c * Math.sin(h));
}

function fromLab(l: number, a: number, b: number): [number, number, number] {
  const p = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const q = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const rgb = [
    4.0767416621 * p - 3.3077115913 * q + 0.2309699292 * s,
    -1.2684380046 * p + 2.6097574011 * q - 0.3413193965 * s,
    -0.0041960863 * p - 0.7034186147 * q + 1.707614701 * s,
  ];
  return rgb.map((v) => 255 * clamp01(v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)) as [number, number, number];
}

/** Steps between the hues of neighbouring stops. */
const HUES: ((rng: Rng) => number[])[] = [
  (r) => {
    const s = r.range(0.15, 0.45) * (r.next() < 0.5 ? -1 : 1);
    return [0, s, 2 * s, 3 * s, 4 * s, 5 * s];
  },
  () => [0, 0.25, Math.PI, Math.PI + 0.25, 0.1, 0.4],
  () => [0, TAU / 3, TAU / 3 + 0.3, (2 * TAU) / 3, (2 * TAU) / 3 + 0.3, 0],
  () => [0, 0.2, 2.6, 2.9, 3.7, 4],
  (r) => {
    const s = r.range(0.7, 1.15);
    return [0, s, 2 * s, 3 * s, 4 * s, 5 * s];
  },
  () => [0, 0.05, 0.1, 0.1, 2.7, 0.15],
];
/** Lightness of the stops: always from near black to near white, by different paths. */
const LIGHTS = [
  [0.12, 0.3, 0.48, 0.66, 0.82, 0.95],
  [0.13, 0.52, 0.24, 0.72, 0.4, 0.93],
  [0.1, 0.2, 0.42, 0.7, 0.92, 0.6],
  [0.16, 0.6, 0.9, 0.55, 0.28, 0.75],
  [0.1, 0.34, 0.62, 0.36, 0.78, 0.96],
];

export function createPalette(rng: Rng): Palette {
  // One picture in five keeps the violet and pink of the app.
  const own = rng.next() < 0.2;
  const start = own ? rng.range(4.9, 5.5) : rng.range(0, TAU);
  const hues = (own ? HUES[0](rng) : rng.pick(HUES)(rng)).map((h) => start + (own ? h * 0.55 : h));
  const lights = rng.pick(LIGHTS);
  const rich = rng.range(0.12, 0.24);
  const stops = lights.map((l, i) => {
    // Very dark and very light colours cannot be saturated.
    const room = Math.min(1, (l * (1.06 - l)) / 0.2);
    return [clamp01(l + rng.range(-0.05, 0.05)), rich * room * rng.range(0.7, 1.2), hues[i]];
  });
  const ramp = new Float32Array((RAMP + 1) * 3);
  for (let i = 0; i <= RAMP; i++) {
    const t = (i / RAMP) * (stops.length - 1);
    const k = Math.min(stops.length - 2, Math.floor(t));
    const f = t - k;
    const s = f * f * (3 - 2 * f);
    // Mix through a and b, not through the hue angle: no accidental rainbow between far hues.
    const [l0, c0, h0] = stops[k],
      [l1, c1, h1] = stops[k + 1];
    const a = mix(c0 * Math.cos(h0), c1 * Math.cos(h1), s),
      b = mix(c0 * Math.sin(h0), c1 * Math.sin(h1), s);
    ramp.set(oklch(mix(l0, l1, s), Math.hypot(a, b), Math.atan2(b, a)), i * 3);
  }
  const accent = start + rng.pick([Math.PI, 0.6, -0.6, 2.4]);
  return {
    ramp,
    line: oklch(rng.range(0.86, 0.96), rng.range(0.04, 0.13), accent),
    ground: oklch(rng.range(0.09, 0.2), rng.range(0.02, 0.06), start + rng.range(-0.5, 0.5)),
  };
}

/** The palette with all its hues turned by so many degrees; light stays as it was. */
export function turnedPalette({ ramp, line, ground }: Palette, degrees: number): Palette {
  const angle = (degrees / 360) * TAU;
  if (Math.abs(Math.sin(angle / 2)) < 1e-6) return { ramp, line, ground };
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const linear = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
  const turn = (r: number, g: number, b: number) => {
    [r, g, b] = [linear(r), linear(g), linear(b)];
    const p = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const q = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    const l = 0.2104542553 * p + 0.793617785 * q - 0.0040720468 * s;
    const u = 1.9779984951 * p - 2.428592205 * q + 0.4505937099 * s;
    const v = 0.0259040371 * p + 0.7827717662 * q - 0.808675766 * s;
    return fromLab(l, u * cos - v * sin, u * sin + v * cos);
  };
  const turned = new Float32Array(ramp.length);
  for (let i = 0; i < ramp.length; i += 3) turned.set(turn(ramp[i], ramp[i + 1], ramp[i + 2]), i);
  return { ramp: turned, line: turn(...line), ground: turn(...ground) };
}
