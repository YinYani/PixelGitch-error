import { hash2 } from '../engine/prng';
import { motion } from './anim';
import { medianCut } from './color';
import { cells, ease, firstFast, look, row, tap } from './kit';
import type { EffectFn } from './types';
import { cloneImg, createImg, lineCoverage, px } from './util';

/**
 * Mosaic whose blocks follow the picture: calm areas melt together into big
 * blocks, outlines and faces keep small ones. Every block is a lit tile with a
 * facet inside, so the mosaic has relief.
 */
export const pixelate: EffectFn = (src, p, ctx) => {
  const m = motion(ctx.anim);
  const rest = p.size * ctx.scale * ctx.g * m.scale;
  const size = rest * (1 + 1.8 * m.pulse() + 0.3 * Math.abs(m.fast()));
  if (size < 1.5) return cloneImg(src);
  const { width: w, height: h } = src;
  const out = createImg(w, h);
  const d = out.data;
  const fine = size / 2;
  const big = fine * 8;
  // Grow around the centre, so the mosaic does not slide away from one corner.
  const ox = m.travel(big, 0.6) + (w / 2) * (1 - size / rest);
  const oy = m.travel(big, 0.4) + (h / 2) * (1 - size / rest);
  const grid = cells(src, fine, ox, oy, 8);

  // Four generations of blocks; each remembers its colour and brightness range.
  interface Level {
    cols: number;
    c: Float32Array;
    lo: Float32Array;
    hi: Float32Array;
  }
  const levels: Level[] = [];
  {
    const n = grid.cols * grid.rows;
    const lo = new Float32Array(n),
      hi = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      const seen = grid.c[k * 4 + 3] >= 0;
      const l = (0.35 * grid.c[k * 4] + 0.45 * grid.c[k * 4 + 1] + 0.2 * grid.c[k * 4 + 2]) / 255;
      lo[k] = seen ? l : 9;
      hi[k] = seen ? l : -9;
    }
    levels.push({ cols: grid.cols, c: grid.c, lo, hi });
  }
  for (let q = 1; q < 4; q++) {
    const a = levels[q - 1];
    const cols = a.cols >> 1,
      rows = grid.rows >> q;
    const b: Level = { cols, c: new Float32Array(cols * rows * 4), lo: new Float32Array(cols * rows), hi: new Float32Array(cols * rows) };
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const k = y * cols + x;
        let n = 0,
          lo = 9,
          hi = -9;
        for (const j of [
          2 * y * a.cols + 2 * x,
          2 * y * a.cols + 2 * x + 1,
          (2 * y + 1) * a.cols + 2 * x,
          (2 * y + 1) * a.cols + 2 * x + 1,
        ]) {
          if (a.c[j * 4 + 3] < 0) continue;
          n++;
          lo = Math.min(lo, a.lo[j]);
          hi = Math.max(hi, a.hi[j]);
          for (let c = 0; c < 4; c++) b.c[k * 4 + c] += a.c[j * 4 + c];
        }
        if (n) for (let c = 0; c < 4; c++) b.c[k * 4 + c] /= n;
        else b.c[k * 4 + 3] = -1;
        b.lo[k] = lo;
        b.hi[k] = hi;
      }
    }
    levels.push(b);
  }
  const contrast = 0.35 + 2.6 * look(src).spread;
  const allow = [0, 0.27 * contrast, 0.17 * contrast, 0.11 * contrast];
  const pick = new Uint8Array(grid.cols * grid.rows);
  for (let y = 0; y < grid.rows; y++) {
    for (let x = 0; x < grid.cols; x++) {
      let q = 3;
      for (; q > 0; q--) {
        const a = levels[q],
          k = (y >> q) * a.cols + (x >> q);
        if (a.hi[k] - a.lo[k] <= allow[q]) break;
      }
      pick[y * grid.cols + x] = q;
    }
  }

  for (let y = 0; y < h; y++) {
    const cy = grid.ys[y];
    const fy = (y + 0.5 - oy) / fine;
    for (let x = 0; x < w; x++) {
      const cx = grid.xs[x];
      const q = pick[cy * grid.cols + cx];
      const a = levels[q];
      const j = ((cy >> q) * a.cols + (cx >> q)) * 4;
      const span = 1 << q;
      const side = fine * span;
      const lx = (x + 0.5 - ox) / fine / span,
        ly = fy / span;
      const u = lx - Math.floor(lx),
        v = ly - Math.floor(ly);
      let r = a.c[j],
        g = a.c[j + 1],
        b = a.c[j + 2];
      if (q > 1 && Math.abs(u - 0.5) < 0.26 && Math.abs(v - 0.5) < 0.26) {
        // Big tiles carry a small inlay that repeats, louder, what is really there.
        const e = levels[q - 1],
          n = ((cy >> (q - 1)) * e.cols + (cx >> (q - 1))) * 4;
        if (e.c[n + 3] >= 0) {
          r += (e.c[n] - r) * 2.2 + 5;
          g += (e.c[n + 1] - g) * 2.2 + 4;
          b += (e.c[n + 2] - b) * 2.2 + 7;
        }
      }
      // Relief needs room: tiny blocks stay flat.
      const nominal = side / ctx.scale;
      const relief = ease((nominal - 2.5) / 7);
      const rim = Math.min(0.5, 0.08 + 0.7 / nominal);
      let light = 0.07 * (0.5 - v);
      const near = Math.min(u, v),
        far = Math.min(1 - u, 1 - v);
      if (near < rim && near < far) light += 0.29 * (1 - near / rim);
      else if (far < rim) light -= 0.31 * (1 - far / rim);
      const k = 1 + light * relief;
      const lift = light * relief * 34;
      const l = 0.3 * r + 0.59 * g + 0.11 * b;
      const i = (y * w + x) * 4;
      d[i] = (l + (r - l) * 1.22) * k + lift;
      d[i + 1] = (l + (g - l) * 1.22) * k + lift;
      d[i + 2] = (l + (b - l) * 1.22) * k + lift;
      d[i + 3] = a.c[j + 3];
    }
  }
  return out;
};

/** 8×8 thresholds, three drawings: even dots, slanted hatching, round clusters. */
const PATTERNS = (() => {
  const even = new Float32Array(64),
    hatch = new Float32Array(64),
    round = new Float32Array(64);
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      let v = 0;
      for (let b = 0; b < 3; b++) {
        const xb = (x >> b) & 1,
          yb = (y >> b) & 1;
        v += ((xb ^ yb) * 2 + yb) * (1 << (2 * (2 - b)));
      }
      const k = y * 8 + x;
      even[k] = (v + 0.5) / 64;
      hatch[k] = (((x + y) % 4) * 2 + ((x * 3 + y) % 2) + 0.5) / 8;
      round[k] = Math.min(
        0.98,
        Math.max(0.02, 0.5 + 0.25 * (Math.cos(((x + y) * Math.PI) / 2) + Math.cos(((x - y) * Math.PI) / 2)) * 0.97),
      );
    }
  }
  return [hatch, even, round];
})();

/**
 * Old-console picture: a few saturated colours taken from the image itself, mixed
 * by eye out of dots. Shadows are hatched, midtones dotted, lights get round
 * dots, and outlines are redrawn.
 */
export const dither: EffectFn = (src, p, ctx) => {
  const { width: w, height: h, data: s } = src;
  const out = createImg(w, h);
  const d = out.data;
  const m = motion(ctx.anim);
  const cell = px(p.cell, ctx.scale) * m.scale;
  const strength = p.strength / 100;
  const l = look(src);
  const count = Math.max(4, Math.round(p.levels * 2));

  // The palette is stretched to deep shadows and clean lights and made juicier.
  const found = medianCut(ctx.steady?.colours ?? src, count).sort((a, b) => 0.3 * (a[0] - b[0]) + 0.59 * (a[1] - b[1]) + 0.11 * (a[2] - b[2]));
  const lumOf = (c: number[]) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
  const dark = lumOf(found[0]),
    range = Math.max(24, lumOf(found[found.length - 1]) - dark);
  const tint = [6, -4, 12];
  const juicy = (c: number[]) => {
    const y = lumOf(c),
      goal = y + (14 + ((y - dark) / range) * 230 - y) * 0.6;
    return c.map((v, q) => Math.min(255, Math.max(0, goal + (v - y) * 1.6 + (1 - goal / 255) * tint[q])));
  };
  const colours = found.map(juicy);
  // For every colour: which two paints to mix and in what share (found once, then reused).
  const mixA = new Int16Array(1 << 15).fill(-1),
    mixB = new Int16Array(1 << 15),
    share = new Float32Array(1 << 15);
  const plan = (key: number) => {
    const raw = [((key >> 10) << 3) + 4, (((key >> 5) & 31) << 3) + 4, ((key & 31) << 3) + 4];
    const [r, g, b] = juicy(raw);
    let best = Infinity;
    for (let i = 0; i < colours.length; i++) {
      for (let j = i; j < colours.length; j++) {
        const a = colours[i],
          c = colours[j];
        const vr = c[0] - a[0],
          vg = c[1] - a[1],
          vb = c[2] - a[2];
        const len = vr * vr + vg * vg + vb * vb;
        let t = len > 0 ? ((r - a[0]) * vr + (g - a[1]) * vg + (b - a[2]) * vb) / len : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const err = (a[0] + vr * t - r) ** 2 + (a[1] + vg * t - g) ** 2 + (a[2] + vb * t - b) ** 2;
        // Far apart paints look noisy, so close pairs are preferred.
        const cost = err + 0.09 * len * (0.25 + t * (1 - t));
        if (cost < best) {
          best = cost;
          mixA[key] = i;
          mixB[key] = j;
          share[key] = t;
        }
      }
    }
  };
  const grid = cells(src, cell);
  const { cols, rows, c } = grid;
  const paint = new Uint8Array(cols * rows);
  const softRow = new Float32Array(cols),
    edgeRow = new Float32Array(cols);
  const byte = (v: number) => (v < 0 ? 0 : v > 255 ? 31 : v >> 3);
  for (let y = 0; y < rows; y++) {
    row(l.soft, y, cols, rows, softRow);
    row(l.edge, y, cols, rows, edgeRow);
    for (let x = 0; x < cols; x++) {
      const k = y * cols + x,
        j = k * 4;
      const bright = lumOf([c[j], c[j + 1], c[j + 2]]) / 255;
      const sweep = m.amount > 0 ? 30 * m.wave((x / cols + y / rows) * 7) : 0;
      const lift = sweep + (bright - softRow[x]) * 130 - 34 * ease((edgeRow[x] - 0.55) / 0.4) * (1 - bright);
      const key = (byte(c[j] + lift) << 10) | (byte(c[j + 1] + lift) << 5) | byte(c[j + 2] + lift);
      if (mixA[key] < 0) plan(key);
      const jitter = m.amount > 0 ? 0.3 * m.wave(hash2(ctx.seed, x, y) * 6.283) + 0.14 * m.fast(hash2(ctx.seed + 1, x, y) * 6.283) : 0;
      const drawing = PATTERNS[bright < 0.3 ? 0 : bright < 0.68 ? 1 : 2];
      const t = 0.5 + (drawing[(y & 7) * 8 + (x & 7)] - 0.5) * strength + jitter;
      paint[k] = share[key] > t ? mixB[key] : mixA[key];
    }
  }
  for (let y = 0, i = 0; y < h; y++) {
    const o = grid.ys[y] * cols;
    for (let x = 0; x < w; x++, i += 4) {
      const q = colours[paint[o + grid.xs[x]]];
      d[i] = q[0];
      d[i + 1] = q[1];
      d[i + 2] = q[2];
      d[i + 3] = s[i + 3];
    }
  }
  return out;
};

/**
 * Wall of glass tiles: each one bends its piece of the picture, has a lit rim
 * and a glint; the seams light up where outlines cross them.
 */
export const pixelGrid: EffectFn = (src, p, ctx) => {
  const { width: w, height: h, data: s } = src;
  const out = createImg(w, h);
  const d = out.data;
  const m = motion(ctx.anim);
  const size = px(p.size, ctx.scale, 2) * m.scale;
  const ox = m.travel(size, 4),
    oy = m.travel(size, 2);
  const force = firstFast((p.opacity / 100) * (1 + 0.6 * m.fast()));
  const l = look(src);
  const grid = cells(src, size, -ox, -oy);
  const edge = new Float32Array(w),
    soft = new Float32Array(w);
  const seam = size * 0.11;
  const colSeam = Float32Array.from({ length: w }, (_, x) => lineCoverage(x + ox + seam / 2, size, seam));
  const relief = ease((size / ctx.scale / m.scale - 3) / 6);
  const o = new Float32Array(4);
  for (let y = 0; y < h; y++) {
    row(l.edge, y, w, h, edge);
    row(l.soft, y, w, h, soft);
    const rowSeam = lineCoverage(y + oy + seam / 2, size, seam);
    const v = (y + 0.5 + oy) / size - Math.floor((y + 0.5 + oy) / size) - 0.5;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const u = (x + 0.5 + ox) / size - Math.floor((x + 0.5 + ox) / size) - 0.5;
      const j = (grid.ys[y] * grid.cols + grid.xs[x]) * 4;
      const tr = grid.c[j],
        tg = grid.c[j + 1],
        tb = grid.c[j + 2];
      const tl = (0.3 * tr + 0.59 * tg + 0.11 * tb) / 255;
      // Thick glass: the middle enlarges, the rim squeezes in what lies around.
      const far = u * u + v * v;
      const bend = (far * 5 - 0.62) * size;
      tap(src, x + u * bend, y + v * bend, o);
      // Tiles brighter than their surroundings stand out, darker ones sink in.
      const raise = Math.max(-1, Math.min(1, (tl - soft[x]) * 5 + 0.35));
      const rim = Math.max(Math.abs(u), Math.abs(v));
      const slope = ease((rim - 0.3) / 0.16) * (Math.abs(u) > Math.abs(v) ? -Math.sign(u) : -Math.sign(v)) * raise;
      const glint = Math.max(0, 1 - ((u + 0.19) ** 2 + (v + 0.2) ** 2) * 42) ** 2 * (0.12 + 0.5 * tl);
      const k = 1 + relief * (0.3 * slope + 0.1 * (0.3 - v));
      const add = relief * (150 * glint + 26 * Math.max(0, slope));
      let r = (o[0] * 0.5 + tr * 0.56) * k + add;
      let g = (o[1] * 0.5 + tg * 0.56) * k + add;
      let b = (o[2] * 0.5 + tb * 0.56) * k + add;
      const line = Math.max(rowSeam, colSeam[x]);
      if (line > 0) {
        const lit = ease((edge[x] - 0.4) / 0.5) * (0.45 + 0.55 * tl);
        const cross = rowSeam * colSeam[x] * lit * 120;
        r += (8 + tr * 0.3 + lit * (tr * 0.7 + 90) + cross - r) * line * 0.92;
        g += (4 + tg * 0.28 + lit * (tg * 0.6 + 20) + cross - g) * line * 0.92;
        b += (16 + tb * 0.34 + lit * (tb * 0.7 + 95) + cross - b) * line * 0.92;
      }
      d[i] = s[i] + (r - s[i]) * force;
      d[i + 1] = s[i + 1] + (g - s[i + 1]) * force;
      d[i + 2] = s[i + 2] + (b - s[i + 2]) * force;
      d[i + 3] = s[i + 3];
    }
  }
  return out;
};
