import { hash2, mulberry32 } from '../engine/prng';
import { motion } from './anim';
import { trailsCrumble, trailsDashes, trailsDown, trailsRows } from './dropout';
import type { EffectFn } from './types';
import { createImg, lum, pickVariant, smoothstep } from './util';

/**
 * Pixel melting: columns "drip" downward from a random start line.
 * Drip length/start are smooth random curves across the width (in 0–1 coordinates).
 */
export const melt: EffectFn = (src, p, ctx) => {
  const { width: w, height: h, data: s } = src;
  const out = createImg(w, h);
  const d = out.data;
  const m = motion(ctx.anim);
  const drips = Math.max(2, Math.round(p.drips / m.scale));
  const strength = (p.amount / 100) * ctx.g;
  const curve = (salt: number, nx: number) => {
    const f = nx * drips;
    const i = Math.floor(f);
    const t = smoothstep(f - i);
    const a = hash2(ctx.seed, i, salt);
    const b = hash2(ctx.seed, i + 1, salt);
    return a + (b - a) * t;
  };
  for (let x = 0; x < w; x++) {
    const nx = x / w;
    const start = curve(1, nx) * 0.7 * h + 0.08 * h * m.wave(nx * drips * 1.3 + 1);
    // k = how much this column stretches below its start line (0 = no melt)
    const k = Math.min(
      0.97,
      Math.max(0, Math.pow(curve(2, nx), 1.5) * strength * (1 + 0.6 * m.wave(nx * drips * 2.1) + 0.2 * m.fast(nx * drips))),
    );
    for (let y = 0; y < h; y++) {
      const sy = y <= start ? y : Math.round(start + (y - start) * (1 - k));
      const i = (y * w + x) * 4;
      const j = (sy * w + x) * 4;
      d[i] = s[j];
      d[i + 1] = s[j + 1];
      d[i + 2] = s[j + 2];
      d[i + 3] = s[j + 3];
    }
  }
  return out;
};

/** Liquid distortion: wavy sine displacement, defined in 0–1 coordinates so it scales with the image. */
export const liquid: EffectFn = (src, p, ctx) => {
  const { width: w, height: h, data: s } = src;
  const out = createImg(w, h);
  const d = out.data;
  const rand = mulberry32(ctx.seed ^ 0x11c0);
  const m = motion(ctx.anim);
  const run = m.travel(Math.PI * 2, 2);
  const ph = [rand(), rand(), rand(), rand()].map((v, i) => v * Math.PI * 2 + [1, -1, 1, -1][i] * run);
  const amp = (p.amplitude / 100) * 0.06 * Math.max(w, h) * ctx.g * (1 + 0.3 * m.fast());
  const f = (p.frequency * Math.PI * 2) / m.scale;
  const long = Math.max(w, h);
  for (let y = 0; y < h; y++) {
    const ny = y / long;
    for (let x = 0; x < w; x++) {
      const nx = x / long;
      const dx = amp * (Math.sin(ny * f + ph[0]) + 0.5 * Math.sin((nx * 0.7 + ny * 1.3) * f + ph[1]));
      const dy = amp * 0.7 * (Math.cos(nx * f * 0.8 + ph[2]) + 0.4 * Math.sin((nx - ny) * f * 1.6 + ph[3]));
      let sx = Math.round(x + dx);
      let sy = Math.round(y + dy);
      sx = sx < 0 ? 0 : sx >= w ? w - 1 : sx;
      sy = sy < 0 ? 0 : sy >= h ? h - 1 : sy;
      const i = (y * w + x) * 4;
      const j = (sy * w + sx) * 4;
      d[i] = s[j];
      d[i + 1] = s[j + 1];
      d[i + 2] = s[j + 2];
      d[i + 3] = s[j + 3];
    }
  }
  return out;
};

/** Classic pixel trails: bright pixels leave a fading smear to the right. */
const trailsClassic: EffectFn = (src, p, ctx) => {
  const { width: w, height: h, data: s } = src;
  const out = createImg(w, h);
  const d = out.data;
  const m = motion(ctx.anim);
  const len = p.length * ctx.scale * ctx.g * m.scale * Math.max(0, 1 + 0.8 * m.wave());
  const decay = len > 0.5 ? Math.exp(-1 / len) : 0;
  const thr = p.threshold + 50 * m.fast(2);
  const phase = m.travel(Math.PI * 2, 3);
  const k = (Math.PI * 2) / Math.max(4, len * 0.6);
  for (let y = 0; y < h; y++) {
    let r = 0,
      g = 0,
      b = 0;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const sr = s[i],
        sg = s[i + 1],
        sb = s[i + 2];
      r *= decay;
      g *= decay;
      b *= decay;
      if (lum(sr, sg, sb) >= thr) {
        if (sr > r) r = sr;
        if (sg > g) g = sg;
        if (sb > b) b = sb;
      }
      // Brightness pulses run along the tail.
      const gain = phase === 0 ? 1 : 1 - 0.25 * m.amount * Math.abs(Math.sin(x * k - phase) - Math.sin(x * k));
      d[i] = Math.max(sr, r * gain);
      d[i + 1] = Math.max(sg, g * gain);
      d[i + 2] = Math.max(sb, b * gain);
      // Animated tails may leave the silhouette of a transparent picture.
      d[i + 3] = ctx.anim ? Math.max(s[i + 3], Math.max(r, g, b) * gain) : s[i + 3];
    }
  }
  return out;
};

/** The order matches the names in the registry; 0 there means "chosen by the seed". */
const TRAIL_VARIANTS = [trailsClassic, trailsDashes, trailsRows, trailsCrumble, trailsDown];

/** Pixel trails: the classic smear or one of the ways its pixels can drop out. */
export const trails: EffectFn = (src, p, ctx) => TRAIL_VARIANTS[pickVariant(p.variant, TRAIL_VARIANTS.length, ctx.seed, 502)](src, p, ctx);
