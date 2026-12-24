import { createFieldGrid, fieldRows, sampleField, seededFieldParams } from '../engine/fields';
import { identityPaletteLut } from '../engine/palette';
import { motion } from './anim';
import { at, clouds, field as grid, look, row } from './kit';
import type { EffectFn } from './types';
import { cloneImg, createImg, mirror01, num } from './util';

/**
 * Procedural Field — a seeded gradient / plasma / stripes / waves pattern that flows
 * around the shapes of the picture like a contour map: brightness lifts it, outlines
 * bend it, thin lines mark its levels. Coloured by the project palette
 * (black → violet → pink → pale).
 */
export const proceduralField: EffectFn = (src, p, ctx) => {
  const mix = num(p.mix, 60, 0, 100) / 100;
  const pattern = Math.round(num(p.pattern, 1, 0, 3));
  const shift = num(p.shift, 0, 0, 100) / 100;
  if (mix <= 0) return cloneImg(src);

  const { width: w, height: h, data: s } = src;
  const out = createImg(w, h);
  const d = out.data;

  const params = seededFieldParams(ctx.seed, pattern);
  const m = motion(ctx.anim);
  const run = m.travel(Math.PI * 2, 2);
  params.phase1 += run;
  params.phase2 -= run;
  params.angle += 0.9 * m.wave();
  params.cx += 0.2 * m.wave(1.3);
  params.cy += 0.3 * m.pulse();
  params.freq1 /= m.scale;
  params.freq2 /= m.scale;
  const lap = m.travel(2, 1) + 0.2 * m.fast();
  // Optional palette position shift rotates the identity gradient.
  const field = createFieldGrid(128, fieldRows(128, w, h, 16, 192), params);
  const lut = identityPaletteLut();

  const l = look(src);
  const fog = clouds(ctx.seed, 'field');
  const size = 1.6 / m.scale;
  // The pattern is bent by slow clouds and pushed aside by the shapes of the picture.
  const bent = grid(src, 300, (u, v) => {
    const a = fog(u * size + 3.3, v * size + 8.8),
      b = fog(u * size + 14.1, v * size + 2.4);
    return sampleField(field, mirror01(u + 0.13 * a + 0.05 * at(l.dx, u, v)), mirror01(v + 0.13 * b + 0.05 * at(l.dy, u, v)));
  });
  const wave = new Float32Array(w),
    soft = new Float32Array(w),
    busy = new Float32Array(w),
    dx = new Float32Array(w);
  const gain = Math.min(1.8, 0.27 / Math.max(0.07, l.spread));
  for (let y = 0; y < h; y++) {
    row(bent, y, w, h, wave);
    row(l.soft, y, w, h, soft);
    row(l.busy, y, w, h, busy);
    row(l.dx, y, w, h, dx);
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const own = (0.299 * s[i] + 0.587 * s[i + 1] + 0.114 * s[i + 2]) / 255;
      const lit = (own - l.mean) * gain;
      const height = wave[x] * 1.15 + soft[x] * 0.8;
      let t = mirror01(height + shift * 2 + lap);
      // Levels of the map: a bright line on each, a soft shade behind it.
      const f = height * 7 + lap * 3.5;
      const step = f - Math.floor(f);
      const line = Math.max(0, 1 - Math.abs(step - 0.5) * 11);
      t = 0.1 + t * 0.62 + lit * 0.62 + (step - 0.5) * 0.09 + line * 0.24 + dx[x] * 0.05;
      const li = (t <= 0 ? 0 : t >= 1 ? 255 : Math.round(t * 255)) * 3;
      // Faces and fine detail keep more of the original; 100 % covers everything.
      const k = 1 - (1 - mix) ** (1.35 - 0.7 * busy[x]);
      d[i] = s[i] + (lut[li] - s[i]) * k;
      d[i + 1] = s[i + 1] + (lut[li + 1] - s[i + 1]) * k;
      d[i + 2] = s[i + 2] + (lut[li + 2] - s[i + 2]) * k;
      d[i + 3] = s[i + 3];
    }
  }
  return out;
};
