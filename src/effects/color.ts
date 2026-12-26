import { hash2 } from '../engine/prng';
import { motion } from './anim';
import type { EffectFn, Img } from './types';
import { blur, ease, glow, look, ramp, rampAt, row, screen, window1000, type Plane } from './kit';
import { createImg, mirror01 } from './util';

type RGB = [number, number, number];

/**
 * Median-cut palette. Pixels are sampled on a fixed 160×160 grid in relative coordinates,
 * so the preview and the full-size export pick (almost) the same colours.
 */
export function medianCut(src: Img, count: number): RGB[] {
  const G = 160;
  // A small vivid detail (lips, a flower) deserves a colour of its own, so vivid
  // samples are counted up to eight times.
  const MAX = G * G * 8;
  // Channel planes avoid allocating a [r,g,b] tuple per sample.
  const rs = new Uint8Array(MAX);
  const gs = new Uint8Array(MAX);
  const bs = new Uint8Array(MAX);
  const planes = [rs, gs, bs];
  let ptr = 0;
  // Averaged samples: the preview and the export then agree on the palette.
  const l = look(src);
  for (let gy = 0; gy < G; gy++) {
    const y = Math.min(l.h - 1, Math.floor(((gy + 0.5) / G) * l.h));
    for (let gx = 0; gx < G; gx++) {
      const i = y * l.w + Math.min(l.w - 1, Math.floor(((gx + 0.5) / G) * l.w));
      const r = l.r.d[i],
        g = l.g.d[i],
        b = l.b.d[i];
      const vivid = Math.max(r, g, b) - Math.min(r, g, b);
      for (let n = Math.min(8, 1 + Math.floor(vivid / 24)); n > 0; n--) {
        rs[ptr] = r;
        gs[ptr] = g;
        bs[ptr] = b;
        ptr++;
      }
    }
  }
  const N = ptr;
  const initial = new Uint32Array(N);
  for (let i = 0; i < N; i++) initial[i] = i;
  let boxes: Uint32Array[] = [initial];
  while (boxes.length < count) {
    // split the box with the widest channel range
    let best = -1,
      bestRange = 0,
      bestCh = 0;
    for (let bi = 0; bi < boxes.length; bi++) {
      const box = boxes[bi];
      if (box.length < 2) continue;
      for (let c = 0; c < 3; c++) {
        const plane = planes[c];
        let lo = 255,
          hi = 0;
        for (let k = 0; k < box.length; k++) {
          const v = plane[box[k]];
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
        if (hi - lo > bestRange) {
          bestRange = hi - lo;
          best = bi;
          bestCh = c;
        }
      }
    }
    if (best < 0) break;
    const plane = planes[bestCh];
    const box = boxes[best].slice();
    box.sort((a, b) => plane[a] - plane[b]);
    const mid = box.length >> 1;
    boxes = [...boxes.slice(0, best), box.slice(0, mid), box.slice(mid), ...boxes.slice(best + 1)];
  }
  return boxes.map((box) => {
    let sr = 0,
      sg = 0,
      sb = 0;
    for (let k = 0; k < box.length; k++) {
      const p = box[k];
      sr += rs[p];
      sg += gs[p];
      sb += bs[p];
    }
    const n = box.length || 1;
    return [Math.round(sr / n), Math.round(sg / n), Math.round(sb / n)] as RGB;
  });
}

const medianCache = new WeakMap<Img, Map<number, RGB[]>>();

function cachedMedianCut(src: Img, count: number): RGB[] {
  let byCount = medianCache.get(src);
  if (!byCount) {
    byCount = new Map();
    medianCache.set(src, byCount);
  }
  let palette = byCount.get(count);
  if (!palette) {
    palette = medianCut(src, count);
    byCount.set(count, palette);
  }
  return palette;
}

/** Full-size colour planes, slightly smoothed, for effects that draw flat shapes. */
function smoothPlanes(src: Img, radius: number): [Plane, Plane, Plane] {
  const { width: w, height: h, data: s } = src;
  return [0, 1, 2].map((c) => {
    const d = new Float32Array(w * h);
    for (let k = 0, i = c; k < d.length; k++, i += 4) d[k] = s[i];
    return blur({ w, h, d }, radius);
  }) as [Plane, Plane, Plane];
}

/**
 * Paper cut-out: the picture is laid out of N sheets of coloured paper. Lighter
 * sheets lie higher, so they cast soft shadows on the ones below and catch
 * light on their cut edges.
 */
export const quantize: EffectFn = (src, p, ctx) => {
  const { width: w, height: h, data: s } = src;
  const out = createImg(w, h);
  const d = out.data;
  const lumOf = (c: RGB) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
  const palette = [...cachedMedianCut(ctx.steady?.colours ?? ctx.guide ?? src, Math.max(2, Math.round(p.colors)))].sort((a, b) => lumOf(a) - lumOf(b));
  const low = lumOf(palette[0]),
    range = Math.max(30, lumOf(palette[palette.length - 1]) - low);
  const sheets = palette.map((c) => {
    const y = lumOf(c),
      to = y + (22 + ((y - low) / range) * 218 - y) * 0.55;
    return c.map((v) => Math.min(255, Math.max(0, to + (v - y) * 1.75)));
  });
  const [pr, pg, pb] = smoothPlanes(src, window1000(6.2, ctx.scale));
  const cache = new Int16Array(1 << 15).fill(-1); // keyed by 5 bits per channel
  const m = motion(ctx.anim);
  const k0 = (Math.PI * 4) / (Math.max(w, h) * m.scale);
  const sheet = new Uint8Array(w * h);
  for (let k = 0; k < sheet.length; k++) {
    let cr = pr.d[k],
      cg = pg.d[k],
      cb = pb.d[k];
    if (m.amount > 0) {
      // Matched as if lighter or darker, so the cut edges crawl.
      const at = (k % w) + Math.floor(k / w);
      const off = 24 * m.wave(at * k0) + 10 * m.fast(at * k0 * 2);
      cr = Math.min(255, Math.max(0, cr + off));
      cg = Math.min(255, Math.max(0, cg + off));
      cb = Math.min(255, Math.max(0, cb + off));
    }
    const key = ((cr >> 3) << 10) | ((cg >> 3) << 5) | (cb >> 3);
    let best = cache[key];
    if (best < 0) {
      let bestD = Infinity;
      for (let q = 0; q < palette.length; q++) {
        const c = palette[q];
        const dist = (c[0] - cr) ** 2 * 0.8 + (c[1] - cg) ** 2 * 1.2 + (c[2] - cb) ** 2 * 0.7;
        if (dist < bestD) {
          bestD = dist;
          best = q;
        }
      }
      cache[key] = best;
    }
    sheet[k] = best;
  }
  // The light falls from the upper left; three steps back make the shadow soft.
  const steps = [1.6, 3.6, 6.4].map((v) => Math.max(1, Math.round(v * ctx.scale * m.scale)));
  const rim = Math.max(1, Math.round(1.1 * ctx.scale));
  const grain = Math.max(1, 1.6 * ctx.scale);
  for (let y = 0, k = 0; y < h; y++) {
    const gy = Math.floor(y / grain);
    for (let x = 0; x < w; x++, k++) {
      const own = sheet[k];
      let shade = 0;
      for (let q = 0; q < 3; q++) {
        const up = y - steps[q],
          left = x - Math.round(steps[q] * 0.7);
        if (up < 0 || left < 0) continue;
        const above = sheet[up * w + left] - own;
        if (above > 0) shade += (0.2 - 0.04 * q) * Math.min(1, 0.55 + above * 0.2);
      }
      const cut = y >= rim && x >= rim && sheet[(y - rim) * w + x - rim] < own ? 1 : 0;
      const gx = Math.floor(x / grain);
      const paper = (hash2(11, gx, gy) - 0.5) * 7 + (hash2(12, gx >> 3, gy) - 0.5) * 5;
      const c = sheets[own];
      const light = (1 - shade) * (1 + 0.12 * cut);
      const i = k * 4;
      d[i] = c[0] * light + paper + 24 * cut;
      d[i + 1] = c[1] * light + paper + 22 * cut;
      d[i + 2] = c[2] * light + paper + 20 * cut + 14 * shade;
      d[i + 3] = s[i + 3];
    }
  }
  return out;
};

/**
 * Printed poster: flat inks, hatching where one tone turns into the next, and
 * drawn contour lines of varying thickness. The inks keep the hue of the picture.
 */
export const posterize: EffectFn = (src, p, ctx) => {
  const { width: w, height: h, data: s } = src;
  const out = createImg(w, h);
  const d = out.data;
  const steps = Math.max(1, Math.round(p.levels) - 1);
  const m = motion(ctx.anim);
  const k0 = (Math.PI * 6) / (Math.max(w, h) * m.scale);
  const [pr, pg, pb] = smoothPlanes(src, window1000(4.6, ctx.scale));
  const y0: Plane = { w, h, d: new Float32Array(w * h) };
  for (let k = 0; k < y0.d.length; k++) y0.d[k] = (0.299 * pr.d[k] + 0.587 * pg.d[k] + 0.114 * pb.d[k]) / 255;
  const wide = blur(y0, window1000(10, ctx.scale));
  const l = look(src);
  // Stretch the tones of this picture over all inks.
  const lo = Math.max(0, l.mean - 2.1 * l.spread),
    hi = Math.min(1, l.mean + 2.1 * l.spread);
  const gain = 1 / Math.max(0.18, hi - lo);
  const pitch = Math.max(3, 5.2 * ctx.scale * m.scale);
  const line = Math.max(0.012, l.spread * 0.07);
  for (let k = 0; k < w * h; k++) {
    const x = k % w,
      y = (k / w) | 0,
      i = k * 4;
    const t = y0.d[k];
    let tone = (Math.min(1, Math.max(0, (t - lo) * gain)) * 0.75 + t * 0.25) * steps;
    if (m.amount > 0) tone += 0.3 * m.wave((x + y) * k0) + 0.12 * m.fast((x + y) * k0 * 2);
    tone = tone < 0 ? 0 : tone > steps ? steps : tone;
    const base = Math.floor(tone),
      rest = tone - base;
    // Around the border between two inks the lighter one arrives as stripes that thicken.
    const stripe = Math.abs((((x + y * 0.62) / pitch) % 1) - 0.5) * 2;
    const cover = ease((rest - 0.14) / 0.72);
    const level = Math.min(steps, base + ease((cover - stripe) * pitch * 0.45 + 0.5)) / steps;
    const goal = 20 + 226 * level;
    const vivid = 1.75 * (0.55 + 0.9 * level * (1.15 - level) * 1.6);
    const own = t * 255;
    let r = goal + (pr.d[k] - own) * vivid + 16 * (1 - level) - 4 * level;
    let g = goal + (pg.d[k] - own) * vivid - 9 * (1 - level) - 6 * level;
    let b = goal + (pb.d[k] - own) * vivid + 26 * (1 - level) - 20 * level;
    // Ink line: where the picture is darker than its surroundings.
    const ink = ease((wide.d[k] - t - line * 0.5) / (line * 2.1)) * 0.94;
    r += (16 - r) * ink;
    g += (9 - g) * ink;
    b += (26 - b) * ink;
    d[i] = r;
    d[i + 1] = g;
    d[i + 2] = b;
    d[i + 3] = s[i + 3];
  }
  return out;
};

/** Two readings of the pink–purple–lavender palette: warm for skin and light, cool for sky and shade. */
const WARM = ramp([
  [14, 5, 20],
  [74, 16, 72],
  [170, 34, 112],
  [244, 92, 142],
  [255, 172, 176],
  [255, 240, 232],
]);
const COOL = ramp([
  [8, 6, 26],
  [42, 24, 104],
  [98, 62, 178],
  [158, 128, 232],
  [206, 194, 250],
  [244, 244, 255],
]);

/**
 * Pink, purple and lavender by brightness. Warm places lean to hot pink, cool ones to
 * lavender; shapes shimmer like silk and the lights glow.
 */
export const colorMap: EffectFn = (src, p, ctx) => {
  const { width: w, height: h, data: s } = src;
  const out = createImg(w, h);
  const d = out.data;
  const mix = p.mix / 100;
  // the global slider pushes the gradient position around a little (colour displacement)
  const shift = (p.shift / 100) * Math.min(2, ctx.g);
  const m = motion(ctx.anim);
  const k0 = (Math.PI * 4) / (Math.max(w, h) * m.scale);
  const l = look(src);
  const halo = glow(src, Math.min(0.75, l.mean + l.spread * 0.8), 0.022);
  const soft = new Float32Array(w),
    dx = new Float32Array(w),
    dy = new Float32Array(w),
    edge = new Float32Array(w);
  const hr = new Float32Array(w),
    hg = new Float32Array(w),
    hb = new Float32Array(w);
  let bias = 0;
  for (let c = 0; c < l.r.d.length; c++) bias += l.r.d[c] - l.b.d[c];
  bias /= l.r.d.length;
  const stretch = Math.min(1.7, 0.27 / Math.max(0.08, l.spread));
  for (let y = 0; y < h; y++) {
    row(l.soft, y, w, h, soft);
    row(l.dx, y, w, h, dx);
    row(l.dy, y, w, h, dy);
    row(l.edge, y, w, h, edge);
    row(halo.r, y, w, h, hr);
    row(halo.g, y, w, h, hg);
    row(halo.b, y, w, h, hb);
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const r = s[i],
        g = s[i + 1],
        b = s[i + 2];
      const own = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      const sheen = dx[x] * 0.75 - dy[x] * 0.65;
      let t = 0.5 + (own - 0.5) * (1 + (stretch - 1) * 0.6) + (own - soft[x]) * 0.55 + (0.42 - l.mean) * 0.25 + 0.05 * sheen;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      if (shift) t = mirror01(t + shift * 0.5);
      if (m.amount > 0) t = mirror01(t + 0.18 * m.wave((x + y) * k0) + 0.07 * m.fast((x + y) * k0 * 2));
      const warm = ease(0.5 + (r - b - bias * 0.75) / 130 + 0.55 * sheen);
      const q = rampAt(t);
      const rim = edge[x] * Math.max(0, sheen) * 40;
      const light = 0.0022 * (hr[x] + hg[x] + hb[x]);
      const cr = screen(COOL[q] + (WARM[q] - COOL[q]) * warm, rim + light * 118);
      const cg = screen(COOL[q + 1] + (WARM[q + 1] - COOL[q + 1]) * warm, rim * 0.5 + light * 52);
      const cb = screen(COOL[q + 2] + (WARM[q + 2] - COOL[q + 2]) * warm, rim + light * 104);
      d[i] = r + (cr - r) * mix;
      d[i + 1] = g + (cg - g) * mix;
      d[i + 2] = b + (cb - b) * mix;
      d[i + 3] = s[i + 3];
    }
  }
  return out;
};
