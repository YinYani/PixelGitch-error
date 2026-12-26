import { createRng, type RGB } from '../engine/glitchRng';
import { extractImagePalette, generateSeededPalette } from '../engine/palette';
import { hash2 } from '../engine/prng';
import { motion } from './anim';
import { ease, look, ramp, rampAt, row } from './kit';
import type { EffectFn } from './types';
import { cloneImg, createImg, num } from './util';

const lumOf = (c: readonly number[]) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];

/** Spreads the found colours from deep to light and makes them purer, so even a grey photo gets a palette. */
function dress(palette: RGB[]): number[][] {
  const lo = lumOf(palette[0]),
    range = Math.max(20, lumOf(palette[palette.length - 1]) - lo);
  return palette.map((c, k) => {
    const y = lumOf(c);
    const place = (y - lo) / range;
    const even = palette.length > 1 ? k / (palette.length - 1) : 0.5;
    const goal = y * 0.35 + (16 + 222 * (place * 0.5 + even * 0.5)) * 0.65;
    // Deep tones lean to violet, light ones to warm paper.
    const lean = [10 * place - 2, -6 + 8 * place, 20 - 30 * place];
    return c.map((v, q) => Math.min(255, Math.max(0, goal + (v - y) * 1.7 + lean[q])));
  });
}

/**
 * Palette Lock — the whole picture is repainted with a few related colours that lie in
 * calm fields with soft grainy borders. Details of a strikingly different hue keep it as an
 * accent. Mode 0 takes the colours from the picture (k-means on a fixed grid), mode 1
 * makes them up from the seed. 0 leaves the picture as it is.
 */
export const paletteLock: EffectFn = (src, p, ctx) => {
  const lock = num(p.lock, 80, 0, 100) / 100;
  if (lock <= 0) return cloneImg(src);
  const colors = Math.round(num(p.colors, 5, 2, 8));
  const mode = Math.round(num(p.mode, 0, 0, 1));
  const palette = mode === 1 ? generateSeededPalette(createRng(`${ctx.seed}::paletteLock`)) : extractImagePalette(ctx.steady?.colours ?? src, colors);
  const steps = (mode === 1 ? colors : palette.length) - 1;
  const lut = ramp(dress(palette));

  const { width: w, height: h, data: s } = src;
  const out = createImg(w, h);
  const d = out.data;
  const m = motion(ctx.anim);
  const k0 = (Math.PI * 4) / (Math.max(w, h) * m.scale);
  const strength = Math.min(1, Math.max(0, lock * (1 + 0.4 * m.fast())));
  const l = look(src);
  const soft = new Float32Array(w),
    edge = new Float32Array(w),
    dx = new Float32Array(w);
  let ar = 0,
    ab = 0;
  for (let c = 0; c < l.r.d.length; c++) {
    ar += l.r.d[c] - l.g.d[c];
    ab += l.b.d[c] - l.g.d[c];
  }
  ar /= l.r.d.length;
  ab /= l.r.d.length;
  const gain = Math.min(1.9, Math.max(1.15, 0.33 / Math.max(0.07, l.spread)));
  const grain = Math.max(1, 1.5 * ctx.scale);
  for (let y = 0; y < h; y++) {
    row(l.soft, y, w, h, soft);
    row(l.edge, y, w, h, edge);
    row(l.dx, y, w, h, dx);
    const gy = Math.floor(y / grain);
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const r = s[i],
        g = s[i + 1],
        b = s[i + 2];
      const own = lumOf([r, g, b]) / 255;
      let t = 0.47 + (own - l.mean) * gain + (own - soft[x]) * 0.3 + ((r - b) / 255) * 0.1;
      if (m.amount > 0) t += 0.14 * m.wave((x + y) * k0) + 0.06 * m.fast((x + y) * k0 * 2);
      t = t <= 0 ? 0 : t >= 1 ? 1 : t;
      const f = t * steps,
        base = Math.floor(f);
      const dust = hash2(91, Math.floor(x / grain), gy) - 0.5;
      const z = ease((f - base - 0.5 + dust * 0.3) * 3.4 + 0.5);
      const q = rampAt((base + z) / steps);
      // A thin light line on the slopes, like the edge of a paint layer.
      const lip = 4 * z * (1 - z) * edge[x] * dx[x] * 22;
      let pr = lut[q] + lip,
        pg = lut[q + 1] + lip,
        pb = lut[q + 2] + lip;
      // How far this hue is from the average hue of the picture.
      const vr = r - g - ar,
        vb = b - g - ab;
      const accent = ease((Math.sqrt(vr * vr + vb * vb) - 48) / 70) * 0.85;
      if (accent > 0) {
        const y1 = lumOf([pr, pg, pb]) * 0.5 + own * 127;
        pr += (y1 + (r - own * 255) * 1.35 - pr) * accent;
        pg += (y1 + (g - own * 255) * 1.35 - pg) * accent;
        pb += (y1 + (b - own * 255) * 1.35 - pb) * accent;
      }
      d[i] = r + (pr - r) * strength;
      d[i + 1] = g + (pg - g) * strength;
      d[i + 2] = b + (pb - b) * strength;
      d[i + 3] = s[i + 3];
    }
  }
  return out;
};
