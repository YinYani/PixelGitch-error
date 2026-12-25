import { hash2 } from '../engine/prng';
import { motion } from './anim';
import { clouds, look, row, tap1 } from './kit';
import type { EffectFn, Img } from './types';
import { createImg, px } from './util';

/**
 * Digital noise as a failing sensor makes it: grain that lives in the midtones, islands of
 * larger data blocks, lost lines, and sparks of pink and cyan along the outlines.
 */
export const noise: EffectFn = (src, p, ctx) => {
  const { width: w, height: h, data: s } = src;
  const out = createImg(w, h);
  const d = out.data;
  const m = motion(ctx.anim);
  const cell = px(p.grain, ctx.scale) * m.scale;
  const amount = (p.amount / 100) * Math.max(0, 1 + 0.5 * m.fast());
  const chroma = p.chroma / 100;
  const l = look(src);
  const cols = Math.ceil(w / cell) + 1;
  const seed = ctx.seed;
  const map = clouds(seed, 'noise');
  const island = (cx: number, cy: number) => map((cx * cell * 6) / Math.max(w, h) + 3.1, (cy * cell * 6) / Math.max(w, h) + 7.7);
  // What is added to a row of grains, and how far their content is shifted.
  const ar = new Float32Array(cols),
    ag = new Float32Array(cols),
    ab = new Float32Array(cols);
  const edge = new Float32Array(cols),
    slip = new Float32Array(cols),
    spark = new Float32Array(cols);
  const state = (salt: number, x: number, y: number) =>
    m.amount > 0 ? m.state(hash2(seed + 9 + salt, x, y), hash2(seed + 10 + salt, x, y)) * 1009 : 0;
  let last = -1;
  for (let y = 0; y < h; y++) {
    const cy = Math.floor(y / cell);
    if (cy !== last) {
      last = cy;
      row(l.edge, Math.min(h - 1, (cy + 0.5) * cell), cols - 1, h, edge);
      const by = cy >> 1;
      const lineState = state(500, 1, cy);
      const lost = hash2(seed + lineState + 21, 3, cy) < 0.035 + 0.05 * amount;
      const x0 = hash2(seed + lineState + 22, 3, cy),
        len = 0.05 + 0.4 * hash2(seed + lineState + 23, 3, cy) ** 2;
      for (let cx = 0; cx < cols; cx++) {
        const q = seed + state(0, cx, cy);
        const mono = hash2(q, cx, cy) - 0.5;
        const keep = 1 - chroma;
        let r = mono * keep + (hash2(q + 1, cx, cy) - 0.5) * chroma;
        let g = mono * keep + (hash2(q + 2, cx, cy) - 0.5) * chroma;
        let b = mono * keep + (hash2(q + 3, cx, cy) - 0.5) * chroma;
        slip[cx] = 0;
        spark[cx] = 0;
        // Islands of blocks, 4×2 grains each.
        const bx = cx >> 2;
        const wave = island(bx * 4, by * 2);
        if (wave > 0.1) {
          const z = seed + state(100, bx, by) + 40;
          const hit = hash2(z, bx, by);
          if (hit < (wave - 0.1) * 1.6 * (0.35 + 0.65 * amount)) {
            const tone = hash2(z + 1, bx, by) - 0.45;
            r = r * 0.5 + tone * (1 + 0.8 * chroma * (hash2(z + 2, bx, by) - 0.3));
            g = g * 0.5 + tone * (1 - 0.9 * chroma);
            b = b * 0.5 + tone * (1 + 0.8 * chroma * (hash2(z + 3, bx, by) - 0.1));
            slip[cx] = (hash2(z + 4, bx, by) - 0.5) * 14 * cell * amount;
          }
        }
        const u = cx / cols;
        if (lost && u > x0 && u < x0 + len) {
          const v = (hash2(seed + lineState + 24, 3, cy) - 0.35) * 1.5;
          r += v;
          g += v * (1 - 0.5 * chroma);
          b += v;
          slip[cx] = 9 * cell * amount;
        }
        const e = edge[Math.min(cols - 2, cx)];
        if (e > 0.45 && hash2(q + 6, cx, cy) < (e - 0.4) * 0.42 * amount) spark[cx] = hash2(q + 7, cx, cy) < 0.6 ? 1 : -1;
        ar[cx] = r * amount * 215;
        ag[cx] = g * amount * 215;
        ab[cx] = b * amount * 215;
      }
    }
    for (let x = 0; x < w; x++) {
      const cx = Math.floor(x / cell);
      const i = (y * w + x) * 4;
      const from = slip[cx] === 0 ? i : (y * w + Math.min(w - 1, Math.max(0, Math.round(x + slip[cx])))) * 4;
      const r = s[from],
        g = s[from + 1],
        b = s[from + 2];
      const t = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      // Grain lives in the midtones and fades in pure white.
      const k = 0.42 + 2.1 * t * (1 - t);
      d[i] = r + ar[cx] * k;
      d[i + 1] = g + ag[cx] * k;
      d[i + 2] = b + ab[cx] * k;
      if (spark[cx] !== 0) {
        const hot = 0.35 + 0.65 * chroma,
          z = 0.75;
        d[i] += ((spark[cx] > 0 ? 255 : 255 - 200 * hot) - d[i]) * z;
        d[i + 1] += ((spark[cx] > 0 ? 235 - 165 * hot : 240) - d[i + 1]) * z;
        d[i + 2] += (255 - 60 * (spark[cx] > 0 ? hot : 0) - d[i + 2]) * z;
      }
      d[i + 3] = s[i + 3];
    }
  }
  return out;
};

/** Averages the picture down so that one cell is about `size` pixels. */
export function shrink(src: Img, size: number): Img {
  const w = Math.max(1, Math.round(src.width / size)),
    h = Math.max(1, Math.round(src.height / size));
  const sum = new Float32Array(w * h * 4),
    n = new Float32Array(w * h);
  const s = src.data;
  for (let y = 0, i = 0; y < src.height; y++) {
    const o = Math.min(h - 1, Math.floor(((y + 0.5) * h) / src.height)) * w;
    for (let x = 0; x < src.width; x++, i += 4) {
      const k = o + Math.min(w - 1, Math.floor(((x + 0.5) * w) / src.width));
      sum[k * 4] += s[i];
      sum[k * 4 + 1] += s[i + 1];
      sum[k * 4 + 2] += s[i + 2];
      sum[k * 4 + 3] += s[i + 3];
      n[k]++;
    }
  }
  const out = createImg(w, h);
  for (let k = 0; k < sum.length; k++) out.data[k] = sum[k] / Math.max(1, n[k >> 2]);
  return out;
}

const COS = Float32Array.from({ length: 1024 }, (_, i) => Math.cos((i / 1024) * Math.PI * 2));
const cos1 = (t: number) => COS[Math.floor((t - Math.floor(t)) * 1024) & 1023];

const PAPER = [250, 243, 230];
/** Cyan, magenta, yellow and black ink: how much light each lets through, and the angle of its screen. */
const INKS = [
  { pass: [0.04, 0.66, 0.9], turn: 15 },
  { pass: [0.92, 0.1, 0.55], turn: 75 },
  { pass: [1, 0.86, 0.1], turn: 0 },
  { pass: [0.13, 0.09, 0.19], turn: 45 },
].map(({ pass, turn }) => ({ pass, c: Math.cos((turn * Math.PI) / 180), s: Math.sin((turn * Math.PI) / 180) }));

/**
 * Four-colour print: cyan, magenta, yellow and black dots on paper, each screen at its
 * own angle, so they form rosettes. Dots grow into each other in the shadows, the inks
 * are slightly out of register and the paper shows its fibres.
 */
export const halftone: EffectFn = (src, p, ctx) => {
  const { width: w, height: h, data: s } = src;
  const out = createImg(w, h);
  const d = out.data;
  const m = motion(ctx.anim);
  const cell = px(p.size, ctx.scale, 3) * m.scale;
  const mix = p.mix / 100;
  const small = shrink(src, Math.max(1, cell * 0.42));
  const kx = small.width / w,
    ky = small.height / h;
  const go = [m.travel(1, 2), m.travel(1, 1)];
  const ring = m.travel(Math.PI * 2, 2);
  const ringK = (Math.PI * 6) / Math.max(w, h);
  const l = look(src);
  // Dark or flat pictures are printed lighter, otherwise the dots drown in ink.
  const lift = 1 + Math.max(0, 0.5 - l.mean) * 1.1;
  const sharp = cell / 5.2;
  const off = 0.09 * cell;
  const slipX = [off, -off * 0.7, 0, 0],
    slipY = [0, off * 0.6, -off, 0];
  const fibre = Math.max(1, 1.5 * ctx.scale);
  const ink = [0, 0, 0, 0];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const gx = (x + 0.5) * kx - 0.5,
        gy = (y + 0.5) * ky - 0.5;
      const r = (tap1(small, gx, gy, 0) / 255) * lift,
        g = (tap1(small, gx, gy, 1) / 255) * lift,
        b = (tap1(small, gx, gy, 2) / 255) * lift;
      const top = Math.min(1, Math.max(r, g, b, 0.02));
      const black = (1 - top) ** 1.35;
      const vivid = 1.35;
      ink[0] = ((top - r) / top) * vivid + (1 - top) * 0.3;
      ink[1] = ((top - g) / top) * vivid + (1 - top) * 0.28;
      ink[2] = ((top - b) / top) * vivid + (1 - top) * 0.2;
      ink[3] = black;
      let swell = 0;
      if (m.amount > 0) {
        const far = Math.hypot(x - w / 2, y - h / 2) * ringK;
        swell = 0.1 * m.amount * (Math.sin(far - ring) - Math.sin(far)) + 0.08 * m.fast(far * 0.5);
      }
      const paper =
        1 -
        0.05 * hash2(5, Math.floor(x / fibre), Math.floor(y / fibre)) -
        0.03 * hash2(6, Math.floor(x / fibre / 5), Math.floor(y / fibre));
      let pr = PAPER[0] * paper,
        pg = PAPER[1] * paper,
        pb = PAPER[2] * paper;
      for (let q = 0; q < 4; q++) {
        const v = ink[q] + (ink[q] > 0.03 ? swell : 0);
        if (v <= 0.02) continue;
        const k = INKS[q];
        const ax = x + slipX[q],
          ay = y + slipY[q];
        const u1 = (ax * k.c + ay * k.s) / cell + go[0],
          v1 = (ay * k.c - ax * k.s) / cell + go[1];
        const spot = 0.5 - 0.25 * (cos1(u1) + cos1(v1));
        let cover = (Math.min(1, v) * 1.06 - spot) * sharp * 2 + 0.5;
        if (cover <= 0) continue;
        if (cover > 1) cover = 1;
        pr *= 1 - cover * (1 - k.pass[0]);
        pg *= 1 - cover * (1 - k.pass[1]);
        pb *= 1 - cover * (1 - k.pass[2]);
      }
      const i = (y * w + x) * 4;
      d[i] = s[i] + (pr - s[i]) * mix;
      d[i + 1] = s[i + 1] + (pg - s[i + 1]) * mix;
      d[i + 2] = s[i + 2] + (pb - s[i + 2]) * mix;
      d[i + 3] = s[i + 3];
    }
  }
  return out;
};
