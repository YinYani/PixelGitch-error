import { hash2, mulberry32 } from '../engine/prng';
import { motion } from './anim';
import { ease, glow, look, row, screen, smoothNoise } from './kit';
import type { EffectFn } from './types';
import { cloneImg, createImg, px } from './util';

/** Seven views from the red to the blue end of the spectrum: how much of each channel they carry. */
const SPECTRUM = [
  [0.46, 0, 0],
  [0.3, 0.05, 0],
  [0.18, 0.25, 0],
  [0.06, 0.4, 0.06],
  [0, 0.25, 0.18],
  [0, 0.05, 0.3],
  [0, 0, 0.46],
];

/**
 * A lens that has come apart: the channels spread into a rainbow fringe, wider where the
 * picture is bright or has an outline. Torn bands slide sideways, split
 * into strips and drag pieces of the picture along.
 */
export const rgbSplit: EffectFn = (src, p, ctx) => {
  const { width: w, height: h, data: s } = src;
  const out = createImg(w, h);
  const d = out.data;
  const m = motion(ctx.anim);
  const off = p.offset * ctx.scale * ctx.g * m.scale * (1 + 0.8 * m.fast()) + (p.offset > 0 ? 0.015 * w * m.wave() : 0);
  const slide = m.travel(1, 2);
  const shiftOf = new Float32Array(h),
    torn = new Float32Array(h),
    rim = new Float32Array(h);
  const from = new Float32Array(h),
    to = new Float32Array(h).fill(1);
  const rand = mulberry32(ctx.seed ^ 0x51ed);
  const line = Math.max(1, 1.5 * ctx.scale);
  for (let b = 0; b < Math.round(p.bands); b++) {
    let y0 = rand() + slide;
    y0 -= Math.floor(y0);
    const bh = (0.008 + rand() ** 2 * 0.085) * m.scale;
    const push = (rand() - 0.5) * 2 * (p.bandShift / 100) * 0.2 * w * ctx.g * (1 + 0.8 * m.wave(b * 2.4));
    const strips = 2 + Math.floor(rand() * 5);
    // Every third band tears only a part of the row, like a block that slipped out.
    const x0 = b % 3 === 1 ? rand() * 0.6 : 0,
      x1 = b % 3 === 1 ? x0 + 0.2 + rand() * 0.3 : 1;
    const top = Math.floor(y0 * h),
      end = Math.ceil((y0 + bh) * h);
    for (let y = top; y < (slide === 0 ? Math.min(h, end) : end); y++) {
      const k = Math.floor(((y - top) / Math.max(1, end - top)) * strips);
      const q = y % h;
      shiftOf[q] += push * (0.45 + 1.1 * hash2(ctx.seed + 5, b, k)) * (hash2(ctx.seed + 6, b, k) < 0.2 ? -0.6 : 1);
      torn[q] = 1;
      if (y - top < line || end - 1 - y < line) rim[q] = 1;
      from[q] = x0;
      to[q] = x1;
    }
  }
  if (Math.abs(off) < 0.01 && !torn.some((v) => v > 0)) return cloneImg(src);
  const l = look(src);
  const soft = new Float32Array(w),
    edge = new Float32Array(w),
    busy = new Float32Array(w);
  for (let y = 0; y < h; y++) {
    row(l.soft, y, w, h, soft);
    row(l.edge, y, w, h, edge);
    row(l.busy, y, w, h, busy);
    const line0 = y * w;
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const hit = torn[y] > 0 && u >= from[y] && u < to[y];
      const base = x - (hit ? shiftOf[y] : 0);
      const reach = off * (0.35 + 0.9 * soft[x] + 0.75 * busy[x]) * (hit ? 2.1 : 1);
      let r = 0,
        g = 0,
        b = 0;
      for (let q = 0; q < 7; q++) {
        let sx = Math.round(base + ((q - 3) / 3) * reach * 1.25);
        sx = sx < 0 ? 0 : sx >= w ? w - 1 : sx;
        const j = (line0 + sx) * 4,
          k = SPECTRUM[q];
        r += s[j] * k[0];
        g += s[j + 1] * k[1];
        b += s[j + 2] * k[2];
      }
      if (hit) {
        // Torn pieces are overdriven, their borders burn.
        const y1 = 0.3 * r + 0.59 * g + 0.11 * b;
        const heat = rim[y] * (0.25 + 0.75 * edge[x]) * 90;
        r = y1 + (r - y1) * 1.5 + heat;
        g = y1 + (g - y1) * 1.5 + heat * 0.25;
        b = y1 + (b - y1) * 1.5 + heat * 0.9 + 8;
      }
      const i = (line0 + x) * 4;
      let ax = Math.round(base);
      ax = ax < 0 ? 0 : ax >= w ? w - 1 : ax;
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = s[(line0 + ax) * 4 + 3];
    }
  }
  return out;
};

/**
 * A real picture tube: the beam draws thick lines where the picture is bright and thin
 * ones in the dark, colour comes from red, green and blue phosphor stripes, bright
 * places bloom, colours drift apart towards the corners.
 */
export const scanlines: EffectFn = (src, p, ctx) => {
  const { width: w, height: h, data: s } = src;
  const m = motion(ctx.anim);
  const op = Math.min(1, Math.max(0, (p.opacity / 100) * Math.max(0.25, ctx.g) * (1 + 0.4 * m.fast())));
  if (op <= 0) return cloneImg(src);
  const out = createImg(w, h);
  const d = out.data;
  const force = 1 - (1 - op) ** 2;
  const spacing = px(p.spacing, ctx.scale, 2) * m.scale;
  const oy = m.travel(spacing, 5);
  // A wide dark bar rolls down the tube; it starts just above the frame.
  const bar = m.travel(1.24, 1) - 0.12;
  const l = look(src);
  const halo = glow(src, Math.min(0.6, l.mean + 0.4 * l.spread), 0.02);
  const hr = new Float32Array(w),
    hg = new Float32Array(w),
    hb = new Float32Array(w);
  // Phosphor stripes; the slots of every second line are shifted by half a step.
  const triad = Math.max(3, spacing * 0.85);
  const depth = 0.34 * force;
  const mask = [0, 0.5].map((half) =>
    [0, 1, 2].map((c) =>
      Float32Array.from({ length: w }, (_, x) => 1 + depth * Math.cos(Math.PI * 2 * ((x + 0.5) / triad + half - c / 3))),
    ),
  );
  const beam = new Float32Array(65);
  const drift = 2.6 * ctx.scale * force;
  for (let y = 0; y < h; y++) {
    const pos = (y + oy) / spacing;
    const odd = Math.floor(pos) & 1;
    for (let q = 0; q <= 64; q++) {
      const wide = 0.2 + 0.36 * (q / 64);
      let sum = 0;
      for (let k = 0; k < 4; k++) {
        const f = pos + (k + 0.5) / 4 / spacing;
        const off = (f - Math.floor(f) - 0.5) / wide;
        sum += Math.exp(-off * off * 1.4);
      }
      // Lines take light away, the gain gives the average back.
      beam[q] = 1 + ((sum / 4) * (1.62 - 0.4 * (q / 64)) - 1) * force;
    }
    row(halo.r, y, w, h, hr);
    row(halo.g, y, w, h, hg);
    row(halo.b, y, w, h, hb);
    const v = (y + 0.5) / h - 0.5;
    const roll = m.amount > 0 ? 1 - 0.55 * m.amount * Math.max(0, 1 - Math.abs(y / h - bar) / 0.12) : 1;
    const shiver = 1 + 0.05 * force * (hash2(ctx.seed, 77, Math.floor((y / h) * 260)) - 0.5);
    const [mr, mg, mb] = mask[odd];
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const u = (x + 0.5) / w - 0.5;
      const far = u * u + v * v;
      const slip = Math.round(u * 2 * drift * (0.4 + 2.4 * far));
      const xr = x - slip < 0 ? 0 : x - slip >= w ? w - 1 : x - slip;
      const xb = x + slip < 0 ? 0 : x + slip >= w ? w - 1 : x + slip;
      const r = s[(y * w + xr) * 4],
        g = s[i + 1],
        b = s[(y * w + xb) * 4 + 2];
      const k = roll * shiver * (1 - force * Math.max(0, far - 0.12) * 1.25);
      const q = (0.299 * r + 0.587 * g + 0.114 * b) >> 2;
      const line = beam[q] * k;
      const bloom = 0.85 * force * k;
      d[i] = screen(r * line * mr[x], hr[x] * bloom);
      d[i + 1] = screen(g * line * mg[x], hg[x] * bloom);
      d[i + 2] = screen(b * line * mb[x], hb[x] * bloom);
      d[i + 3] = s[i + 3];
    }
  }
  return out;
};

/**
 * Stable merge sort of run indices [start, end) by key. Uses preallocated
 * buffers so long pixel runs do not allocate a typed view and comparator per run.
 */
function sortRun(order: Uint32Array, tmp: Uint32Array, keys: Float32Array, start: number, end: number): void {
  const n = end - start;
  for (let k = 0; k < n; k++) order[k] = start + k;
  for (let width = 1; width < n; width *= 2) {
    for (let i = 0; i < n; i += width * 2) {
      const mid = i + width < n ? i + width : n;
      const hi = i + width * 2 < n ? i + width * 2 : n;
      let l = i;
      let r = mid;
      let o = i;
      while (l < mid && r < hi) {
        if (keys[order[l]] <= keys[order[r]]) tmp[o++] = order[l++];
        else tmp[o++] = order[r++];
      }
      while (l < mid) tmp[o++] = order[l++];
      while (r < hi) tmp[o++] = order[r++];
    }
    for (let k = 0; k < n; k++) order[k] = tmp[k];
  }
}

/**
 * Pixel sorting along flowing lines: runs of bright pixels are put in order of
 * brightness on curved paths, so they pour through the picture like silk. Runs stop at
 * different places, gather in groups and gain colour towards their bright end.
 */
export const pixelSort: EffectFn = (src, p, ctx) => {
  const { width: w, height: h, data: s } = src;
  const out = cloneImg(src);
  const d = out.data;
  const chance = Math.min(1, (p.amount / 100) * ctx.g);
  const m = motion(ctx.anim);
  const l = look(src);
  // The threshold is set for an average picture; dark and light ones move it.
  const threshold = Math.min(250, Math.max(0, p.threshold + (l.mean * 255 - 118) * 0.75 + 60 * m.wave() + 30 * m.fast(1.3)));
  const groups = Math.max(1, Math.ceil(300 / m.scale));
  const scroll = Math.floor(m.travel(groups, 2));
  const curve = smoothNoise(ctx.seed, 'sort');
  const bend = Math.min(1, chance * 1.6) * 0.075 * h;
  const path = Int32Array.from({ length: w }, (_, x) =>
    Math.round(bend * (curve((x / w) * 2.3, 4.2) * 1.7 + 0.5 * curve((x / w) * 5.1, 11.8))),
  );
  const reach = path.reduce((a, v) => Math.max(a, Math.abs(v)), 0);
  const keys = new Float32Array(w);
  const order = new Uint32Array(w);
  const tmp = new Uint32Array(w);
  for (let line = -reach; line < h + reach; line++) {
    const group = (((Math.floor(((line / h) * 300) / m.scale) - scroll) % groups) + groups) % groups;
    const crowd = 0.5 + 0.9 * curve(group * m.scale * 0.045, 27.5);
    const pick = hash2(ctx.seed, 7, group);
    if (pick >= chance * (0.35 + 1.3 * Math.max(0, crowd)) && chance < 1) continue;
    const from = threshold + 46 * (hash2(ctx.seed, 8, group) - 0.5);
    const longest = Math.max(2, Math.round(w * (0.08 + 0.55 * hash2(ctx.seed, 9, group) ** 1.5)));
    for (let x = 0; x < w; x++) {
      const y = line + path[x];
      if (y < 0 || y >= h) {
        keys[x] = -1;
        continue;
      }
      const i = (y * w + x) * 4;
      keys[x] = 0.299 * s[i] + 0.587 * s[i + 1] + 0.114 * s[i + 2];
    }
    let x = 0;
    while (x < w) {
      if (keys[x] < from || keys[x] < 0) {
        x++;
        continue;
      }
      let end = x;
      while (end < w && end - x < longest && keys[end] >= from && keys[end] >= 0) end++;
      const n = end - x;
      if (n > 1) {
        sortRun(order, tmp, keys, x, end);
        const strong = ease(n / (0.05 * w)) * 0.9;
        for (let k = 0; k < n; k++) {
          const t = k / n;
          const to = ((line + path[x + k]) * w + x + k) * 4;
          const at = ((line + path[order[k]]) * w + order[k]) * 4;
          const y = keys[order[k]];
          const vivid = 1 + 0.55 * strong;
          const light = 1 + strong * (0.24 * t - 0.1);
          d[to] = (y + (s[at] - y) * vivid) * light + 16 * strong * t;
          d[to + 1] = (y + (s[at + 1] - y) * vivid) * light;
          d[to + 2] = (y + (s[at + 2] - y) * vivid) * light + 20 * strong * (1 - t);
          d[to + 3] = s[at + 3];
        }
      }
      x = end;
    }
  }
  return out;
};
