import { hash2 } from '../engine/prng';
import { motion } from './anim';
import { at, field, look, smoothNoise } from './kit';
import type { EffectFn } from './types';
import { cloneImg, createImg, num } from './util';

/** Fine random threads that the current combs into strands. */
const THREAD = 256;
const threads = Float32Array.from({ length: THREAD * THREAD }, (_, k) => hash2(77, k % THREAD, Math.floor(k / THREAD)) - 0.5);

/**
 * Drifting paint: the picture is carried along a smooth current and combed into brush
 * strands. Mode: 0 = ribbons running sideways, 1 = whirlpools, 2 = strokes that follow
 * the shapes in the picture. Works in relative coordinates, so preview and export match.
 */
export const perlinDrift: EffectFn = (src, p, ctx) => {
  const amplitude = num(p.amplitude, 50, 0, 100);
  const m = motion(ctx.anim);
  const frequency = num(p.frequency, 4, 1, 20) / m.scale;
  const mode = Math.round(num(p.mode, 2, 0, 2));
  const g = ctx.g < 0 ? 0 : ctx.g;
  if (amplitude <= 0 || g <= 0) return cloneImg(src);

  const { width: w, height: h, data: s } = src;
  const out = createImg(w, h);
  const d = out.data;
  const long = Math.max(w, h);
  const force = (amplitude / 100) * g;
  // The noise sampling point moves on a closed path.
  const ox = 0.5 * m.wave(),
    oy = 0.8 * m.pulse();
  const noise = smoothNoise(ctx.seed, 'perlinDrift');
  const l = look(src);
  const ax = w / long,
    ay = h / long;
  const flow = (u: number, v: number): [number, number] => {
    const x = u * ax * frequency,
      y = v * ay * frequency;
    if (mode === 0) {
      const a = noise(x * 0.35 + 3.7 + ox, y * 1.5 + 8.1 + oy) * 2.1;
      const b = noise(x * 0.7 + 21.3 + oy, y * 0.8 + 5.9 + ox);
      const way = noise(5.5 + ox * 0.5, y * 1.9 + 40.2) > 0 ? 1 : -1;
      return [way * (0.75 + 0.5 * Math.abs(a)), 0.55 * b + 0.3 * a];
    }
    // Whirlpools: the current runs around the hills of the noise.
    const e = 0.02;
    const at0 = (px0: number, py0: number) =>
      noise(px0 + 7.3 + ox, py0 + 2.1 + oy) + 0.45 * noise(px0 * 2.1 + 31.7 - oy, py0 * 2.1 + 19.4 + ox);
    const cx = (at0(x, y + e) - at0(x, y - e)) / (2 * e),
      cy = -(at0(x + e, y) - at0(x - e, y)) / (2 * e);
    const len = Math.sqrt(cx * cx + cy * cy) + 0.35;
    if (mode === 1) return [(cx / len) * 1.15, (cy / len) * 1.15];
    // Around bright and dark shapes; the noise leads where the picture is empty.
    const tx = -at(l.dy, u, v),
      ty = at(l.dx, u, v);
    const hold = Math.min(1, Math.sqrt(tx * tx + ty * ty) * 1.5);
    const k = 1.25 - 0.85 * hold;
    return [tx * 1.25 + (cx / len) * k, ty * 1.25 + (cy / len) * k];
  };
  const vx = field(src, 200, (u, v) => flow(u, v)[0]);
  const vy = field(src, 200, (u, v) => flow(u, v)[1]);
  const { w: gw, h: gh } = vx;
  const STEPS = 9;
  const step = (force * 0.052 * long * (1 + 0.3 * m.fast())) / STEPS;
  const grain = 1 / Math.max(0.75, 1.15 * ctx.scale);
  const strand = Math.min(1, force * 1.6) * 2.5;
  const kx = gw / w,
    ky = gh / h;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0,
        gg = 0,
        b = 0,
        a = 0,
        n = 0,
        sum = 0;
      let qx = x,
        qy = y;
      for (let k = 0; k < STEPS; k++) {
        const cx = qx < 0 ? 0 : qx > w - 1 ? w - 1 : (qx + 0.5) | 0,
          cy = qy < 0 ? 0 : qy > h - 1 ? h - 1 : (qy + 0.5) | 0;
        const j = (cy * w + cx) * 4;
        // The far end of the stroke weighs most: the paint has really moved.
        const wt = 0.35 + k * 0.3;
        r += s[j] * wt;
        gg += s[j + 1] * wt;
        b += s[j + 2] * wt;
        a += s[j + 3] * wt;
        sum += wt;
        n += threads[(((qy * grain) | 0) & (THREAD - 1)) * THREAD + (((qx * grain) | 0) & (THREAD - 1))];
        let fx = (qx + 0.5) * kx - 0.5,
          fy = (qy + 0.5) * ky - 0.5;
        fx = fx < 0 ? 0 : fx > gw - 1.001 ? gw - 1.001 : fx;
        fy = fy < 0 ? 0 : fy > gh - 1.001 ? gh - 1.001 : fy;
        const x0 = fx | 0,
          y0 = fy | 0,
          tx = fx - x0,
          ty = fy - y0,
          c = y0 * gw + x0;
        const w00 = (1 - tx) * (1 - ty),
          w10 = tx * (1 - ty),
          w01 = (1 - tx) * ty,
          w11 = tx * ty;
        qx += step * (vx.d[c] * w00 + vx.d[c + 1] * w10 + vx.d[c + gw] * w01 + vx.d[c + gw + 1] * w11);
        qy += step * (vy.d[c] * w00 + vy.d[c + 1] * w10 + vy.d[c + gw] * w01 + vy.d[c + gw + 1] * w11);
      }
      const q = 1 / sum;
      r *= q;
      gg *= q;
      b *= q;
      const lum = 0.3 * r + 0.59 * gg + 0.11 * b;
      const t = (n / STEPS) * strand;
      const light = 1 + t * 0.62,
        add = t * 26;
      const i = (y * w + x) * 4;
      d[i] = (lum + (r - lum) * 1.25) * light + add;
      d[i + 1] = (lum + (gg - lum) * 1.25) * light + add;
      d[i + 2] = (lum + (b - lum) * 1.25) * light + add * 1.15;
      d[i + 3] = Math.round(a * q);
    }
  }
  return out;
};
