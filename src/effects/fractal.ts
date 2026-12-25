import { createRng } from '../engine/glitchRng';
import { identityPaletteLut } from '../engine/palette';
import { GASKET } from '../fractals/circles';
import { cliffordSpread } from '../fractals/chaos';
import { hash } from '../fractals/core';
import { arrivalTimes } from '../fractals/growth';
import { theta } from '../fractals/series';
import { quaternionSolid, renderSolid } from '../fractals/solids';
import { motion, type Motion } from './anim';
import type { EffectDef, EffectFn, Img, Params } from './types';
import { clamp01, cloneImg, createImg, lum, mirror01, num } from './util';

/**
 * Fractal overlays of the GIF tab. They are not in the editor's registry on
 * purpose: they only make sense in motion. Each one runs the picture itself
 * through the mathematics of a fractal, and every moving quantity is periodic,
 * so the last frame meets the first.
 */

const TAU = Math.PI * 2;

/** Picture plane: the centre is zero, the short side goes from -1 to 1. */
function plane(img: Img) {
  const half = Math.min(img.width, img.height) / 2;
  return { half, cx: img.width / 2, cy: img.height / 2 };
}

/** Bilinear read in pixel coordinates; beyond the border the picture is mirrored. rgba → out[0..3]. */
function read(img: Img, x: number, y: number, out: Float64Array): void {
  const { width: w, height: h, data: s } = img;
  const fx = mirror01(x / w) * w - 0.5,
    fy = mirror01(y / h) * h - 0.5;
  const x0 = fx < 0 ? 0 : fx | 0,
    y0 = fy < 0 ? 0 : fy | 0;
  const x1 = x0 + 1 < w ? x0 + 1 : x0,
    y1 = y0 + 1 < h ? y0 + 1 : y0;
  const tx = fx < 0 ? 0 : fx - x0,
    ty = fy < 0 ? 0 : fy - y0;
  const a = (y0 * w + x0) * 4,
    b = (y0 * w + x1) * 4,
    c = (y1 * w + x0) * 4,
    d = (y1 * w + x1) * 4;
  const wa = (1 - tx) * (1 - ty),
    wb = tx * (1 - ty),
    wc = (1 - tx) * ty,
    wd = tx * ty;
  for (let k = 0; k < 4; k++) out[k] = s[a + k] * wa + s[b + k] * wb + s[c + k] * wc + s[d + k] * wd;
}

/** Runs `pixel` for every pixel; it receives the plane coordinates and fills rgba in `o`. */
function each(src: Img, pixel: (x: number, y: number, o: Float64Array, i: number) => void): Img {
  const out = createImg(src.width, src.height);
  const { half, cx, cy } = plane(src);
  const o = new Float64Array(4);
  for (let y = 0, i = 0; y < src.height; y++) {
    for (let x = 0; x < src.width; x++, i += 4) {
      o[0] = src.data[i];
      o[1] = src.data[i + 1];
      o[2] = src.data[i + 2];
      o[3] = src.data[i + 3];
      pixel((x + 0.5 - cx) / half, (y + 0.5 - cy) / half, o, i);
      out.data[i] = o[0];
      out.data[i + 1] = o[1];
      out.data[i + 2] = o[2];
      out.data[i + 3] = o[3];
    }
  }
  return out;
}

/** Fades from the picture to a colour with its own alpha, without dark fringes. */
function lay(o: Float64Array, r: number, g: number, b: number, a: number, k: number): void {
  const wa = (o[3] / 255) * (1 - k),
    wb = (a / 255) * k;
  const sum = wa + wb;
  if (sum <= 0) {
    o[3] = 0;
    return;
  }
  o[0] = (o[0] * wa + r * wb) / sum;
  o[1] = (o[1] * wa + g * wb) / sum;
  o[2] = (o[2] * wa + b * wb) / sum;
  o[3] = sum * 255;
}

/** Light on top: visible on a transparent background as well. */
function shine(o: Float64Array, r: number, g: number, b: number, k: number): void {
  if (k <= 0) return;
  const a = o[3] / 255;
  const top = Math.max(a, k);
  o[0] = (o[0] * a * (1 - k) + (o[0] * a + (255 - o[0] * a) * 0.35 + r * 0.65) * k) / top;
  o[1] = (o[1] * a * (1 - k) + (o[1] * a + (255 - o[1] * a) * 0.35 + g * 0.65) * k) / top;
  o[2] = (o[2] * a * (1 - k) + (o[2] * a + (255 - o[2] * a) * 0.35 + b * 0.65) * k) / top;
  o[3] = top * 255;
}

const tint = (t: number): [number, number, number] => {
  const lut = identityPaletteLut();
  const i = Math.round(clamp01(t) * 255) * 3;
  return [lut[i], lut[i + 1], lut[i + 2]];
};

const strength = (p: Params, key: string) => num(p[key], 0, 0, 100) / 100;

/** Julia orbit with the picture itself as the trap: its copies sit at every preimage. */
const orbitBloom: EffectFn = (src, p, ctx) => {
  const mix = strength(p, 'mix');
  if (mix <= 0) return cloneImg(src);
  const m = motion(ctx.anim);
  const rng = createRng(`${ctx.seed}::orbit-bloom`);
  const [c0, c1] = rng.pick([
    [-0.745, 0.113],
    [-0.391, -0.587],
    [0.285, 0.01],
    [-0.8, 0.156],
    [-0.123, 0.745],
    [0.355, 0.355],
  ]);
  const cr = c0 + 0.05 * m.wave() + 0.012 * m.fast(),
    ci = c1 + 0.09 * m.pulse();
  const depth = Math.round(num(p.depth, 9, 2, 16));
  // The more copies are asked for, the more each one lets the next through.
  const cover = Math.min(0.95, 0.85 * Math.sqrt(9 / depth));
  const zoom = (1.75 - num(p.zoom, 30, 0, 100) * 0.0135) / m.scale;
  const { half, cx, cy } = plane(src);
  const wide = cx / half,
    tall = cy / half;
  const size = 0.42;
  const turn = m.travel(TAU, 1);
  const cs = Math.cos(turn) / size,
    sn = Math.sin(turn) / size;
  const q = new Float64Array(4);
  return each(src, (x, y, o) => {
    let zx = x * zoom,
      zy = y * zoom;
    let left = mix;
    for (let n = 1; n <= depth && left > 0.02; n++) {
      const t = zx * zx - zy * zy + cr;
      zy = 2 * zx * zy + ci;
      zx = t;
      if (zx * zx + zy * zy > 30) break;
      const u = zx * cs - zy * sn,
        v = zx * sn + zy * cs;
      const edge = Math.min(wide - Math.abs(u), tall - Math.abs(v));
      if (edge <= 0) continue;
      read(src, cx + u * half, cy + v * half, q);
      // Deeper copies take more of the fractal's own colour.
      const [r, g, b] = tint(0.45 + 0.5 * mirror01(n / 5));
      const k = Math.min(1, edge * 9) * left;
      const c = Math.min(0.6, n * 0.07);
      lay(o, q[0] * (1 - c) + r * c, q[1] * (1 - c) + g * c, q[2] * (1 - c) + b * c, q[3], k);
      left *= 1 - Math.min(1, edge * 9) * (q[3] / 255) * cover;
    }
  });
};

/** Every circle of an Apollonian gasket is a lens with the whole picture inside. */
const gasketLens: EffectFn = (src, p, ctx) => {
  const mix = strength(p, 'mix');
  if (mix <= 0) return cloneImg(src);
  const m = motion(ctx.anim);
  const { base, dual } = GASKET;
  const phase = createRng(`${ctx.seed}::gasket`).range(0, TAU);
  // The Möbius shift goes round the disc, so the circles breathe and trade places.
  const around = phase + m.travel(TAU, 1);
  const shift = 0.32 + 0.12 * m.fast();
  const mx = shift * Math.cos(around),
    my = shift * Math.sin(around);
  const spin = m.travel(TAU, 1);
  const cs = Math.cos(spin),
    sn = Math.sin(spin);
  const glow = strength(p, 'glow');
  const { half, cx, cy } = plane(src);
  const zoom = (1.3 - num(p.zoom, 30, 0, 100) * 0.009) / m.scale;
  const fit = Math.max(cx, cy) / half;
  const q = new Float64Array(4);
  return each(src, (px, py, o) => {
    px *= zoom;
    py *= zoom;
    const br = 1 + mx * px + my * py,
      bi = mx * py - my * px;
    const b2 = br * br + bi * bi + 1e-9;
    let x = ((px + mx) * br + (py + my) * bi) / b2,
      y = ((py + my) * br - (px + mx) * bi) / b2;
    let der = (1 - shift * shift) / b2;
    const r2 = x * x + y * y;
    if (r2 > 1) {
      x /= r2;
      y /= r2;
      der /= r2;
    }
    let depth = 0;
    for (let moved = true; moved && depth < 24;) {
      moved = false;
      for (const c of dual) {
        const dx = x - c.x,
          dy = y - c.y,
          d2 = dx * dx + dy * dy;
        if (d2 < c.r * c.r - 1e-9) {
          const k = (c.r * c.r) / (d2 + 1e-12);
          x = c.x + dx * k;
          y = c.y + dy * k;
          der *= k;
          depth++;
          moved = true;
        }
      }
    }
    let own = base[0],
      edge = 1e9;
    for (const c of base) {
      const d = c === base[0] ? 1 - Math.hypot(x, y) : Math.abs(Math.hypot(x - c.x, y - c.y) - c.r);
      const inside = c !== base[0] && Math.hypot(x - c.x, y - c.y) < c.r;
      if (inside) own = c;
      if (Math.abs(d) < edge) edge = Math.abs(d);
    }
    let u = (x - own.x) / own.r,
      v = (y - own.y) / own.r;
    // A glass ball magnifies the middle.
    const bulge = 0.75 + 0.45 * (u * u + v * v);
    const t = (u * cs - v * sn) * bulge;
    v = (u * sn + v * cs) * bulge;
    u = t;
    read(src, cx + u * half * fit, cy + v * half * fit, q);
    const dim = 1 - Math.min(0.45, depth * 0.05);
    const rim = Math.exp((-edge / der) * 45);
    lay(o, q[0] * dim, q[1] * dim, q[2] * dim, q[3], mix);
    const [r, g, b] = tint(0.62 + 0.38 * mirror01(depth / 6));
    shine(o, r, g, b, rim * glow * mix);
  });
};

/** Newton's iteration carries the pixels towards the roots; basins break the picture into shards. */
const newtonShatter: EffectFn = (src, p, ctx) => {
  const power = strength(p, 'strength');
  if (power <= 0) return cloneImg(src);
  const m = motion(ctx.anim);
  const n = Math.round(num(p.roots, 5, 3, 8));
  const glow = strength(p, 'glow');
  // Turning the roots by one step gives the same set of roots: a seamless loop.
  const turn = createRng(`${ctx.seed}::newton`).range(0, TAU) + m.travel(TAU / n, 2);
  const kr = Math.cos(turn * n),
    ki = Math.sin(turn * n);
  const relax = 1 + 0.28 * m.fast();
  const { half, cx, cy } = plane(src);
  const zoom = 1.35 / m.scale;
  const q = new Float64Array(4);
  return each(src, (px, py, o) => {
    let x = px * zoom,
      y = py * zoom;
    let sx = x,
      sy = y;
    let steps = 0;
    let gap = 1;
    for (let i = 0; i < 26; i++) {
      // zⁿ = k: z ← z − a·(z − k / zⁿ⁻¹) / n
      let wr = 1,
        wi = 0;
      for (let k = 1; k < n; k++) {
        const t = wr * x - wi * y;
        wi = wr * y + wi * x;
        wr = t;
      }
      const w2 = wr * wr + wi * wi + 1e-5;
      const vr = (kr * wr + ki * wi) / w2,
        vi = (ki * wr - kr * wi) / w2;
      const dx = (relax * (x - vr)) / n,
        dy = (relax * (y - vi)) / n;
      x -= dx;
      y -= dy;
      gap = dx * dx + dy * dy;
      if (i < 2) {
        sx = Math.max(-3, Math.min(3, x));
        sy = Math.max(-3, Math.min(3, y));
      }
      if (gap < 1e-5) break;
      steps++;
    }
    const root = Math.round(((Math.atan2(y, x) - turn) / TAU) * n);
    const which = ((root % n) + n) % n;
    const reach = power * 0.55;
    read(src, cx + (px + (sx / zoom - px) * reach) * half, cy + (py + (sy / zoom - py) * reach) * half, q);
    const s = steps + (gap > 0 ? Math.min(1, Math.log(gap + 1e-12) / -11) : 0);
    const light = 1.12 - Math.min(0.7, s * 0.035) * power;
    const [r, g, b] = tint(0.35 + 0.6 * mirror01((which + 0.5) / n + 0.5));
    const c = 0.22 * power;
    lay(
      o,
      (q[0] * (1 - c) + r * c) * light,
      (q[1] * (1 - c) + g * c) * light,
      (q[2] * (1 - c) + b * c) * light,
      q[3],
      Math.min(1, power * 2.5),
    );
    shine(o, 255, 214, 240, clamp01((s - 6) / 9) * glow);
  });
};

/** The picture contains itself on a logarithmic spiral, and the camera falls in for ever. */
const drosteSpiral: EffectFn = (src, p, ctx) => {
  const mix = strength(p, 'mix');
  if (mix <= 0) return cloneImg(src);
  const m = motion(ctx.anim);
  const arms = Math.round(num(p.arms, 1, 0, 4));
  const period = Math.log(2.2 + num(p.zoom, 40, 0, 100) * 0.05);
  const fall = m.travel(period, 2);
  const sway = 0.12 * m.fast();
  const side = createRng(`${ctx.seed}::droste`).next() < 0.5 ? -1 : 1;
  const { half, cx, cy } = plane(src);
  const outer = Math.log(1.02 * m.scale);
  const a = new Float64Array(4),
    b = new Float64Array(4);
  return each(src, (x, y, o) => {
    const r = Math.log(Math.hypot(x, y) + 1e-6);
    const angle = Math.atan2(y, x);
    const rho = r - fall + (side * arms * period * angle) / TAU + sway * Math.sin(2 * angle);
    let f = (outer - rho) / period;
    f -= Math.floor(f);
    // Two neighbouring turns cross-fade at the seam, so the rings melt together.
    const twist = angle + side * arms * 0.35 * f;
    const c = Math.cos(twist),
      s = Math.sin(twist);
    const r0 = Math.exp(outer - f * period) * half,
      r1 = r0 * Math.exp(period);
    read(src, cx + c * r0, cy + s * r0, a);
    const seam = clamp01((f - 0.72) / 0.28);
    if (seam > 0) {
      read(src, cx + c * r1, cy + s * r1, b);
      const k = seam * seam * (3 - 2 * seam);
      lay(a, b[0], b[1], b[2], b[3], k);
    }
    const shade = 0.8 + 0.2 * Math.min(1, f * 5);
    lay(o, a[0] * shade, a[1] * shade, a[2] * shade, a[3], mix);
  });
};

/** Endless dive into a Sierpinski carpet whose holes are windows with the picture. */
const carpetDive: EffectFn = (src, p, ctx) => {
  const mix = strength(p, 'mix');
  if (mix <= 0) return cloneImg(src);
  const m = motion(ctx.anim);
  const glow = strength(p, 'glow');
  // The point ¼ = 0.0202…₃ belongs to the set, and the set around it repeats after a nine-fold zoom.
  const flip = createRng(`${ctx.seed}::carpet`).next() < 0.5;
  const fx = 0.25,
    fy = flip ? 0.75 : 0.25;
  const dive = m.travel(1, 1);
  const span = ((0.9 - num(p.zoom, 30, 0, 100) * 0.007) * 9 ** -dive) / 27 / m.scale;
  const turn = 0.12 * m.fast();
  const cs = Math.cos(turn),
    sn = Math.sin(turn);
  const { half } = plane(src);
  const { width: w, height: h } = src;
  const q = new Float64Array(4);
  return each(src, (x, y, o) => {
    let u = fx + (x * cs - y * sn) * span,
      v = fy + (x * sn + y * cs) * span;
    u -= Math.floor(u);
    v -= Math.floor(v);
    let cell = half / span;
    for (let level = 0; level < 14; level++) {
      u *= 3;
      v *= 3;
      cell /= 3;
      if (cell < 2.5) break;
      const i = Math.min(2, u | 0),
        j = Math.min(2, v | 0);
      u -= i;
      v -= j;
      if (i !== 1 || j !== 1) continue;
      read(src, u * w, v * h, q);
      const rim = Math.min(u, v, 1 - u, 1 - v) * cell;
      // Holes appear softly while they are still tiny.
      const k = clamp01((cell - 2.5) / 6) * Math.min(1, rim);
      const [r, g, b] = tint(0.5 + 0.45 * Math.cos((TAU * (Math.log(cell) / Math.log(3))) / 2));
      const c = 0.28;
      lay(o, q[0] * (1 - c) + r * c, q[1] * (1 - c) + g * c, q[2] * (1 - c) + b * c, Math.max(q[3], 90), k * mix);
      shine(o, r, g, b, Math.exp(-Math.abs(rim - 1) / Math.max(1, cell * 0.03)) * k * glow * mix);
      break;
    }
  });
};

/** Index of a cell along the Hilbert curve of n × n cells, n a power of two. */
function hilbertIndex(n: number, x: number, y: number): number {
  let d = 0;
  for (let s = n >> 1; s > 0; s >>= 1) {
    const rx = x & s ? 1 : 0,
      ry = y & s ? 1 : 0;
    d += s * s * ((3 * rx) ^ ry);
    if (!ry) {
      if (rx) {
        x = n - 1 - x;
        y = n - 1 - y;
      }
      [x, y] = [y, x];
    }
  }
  return d;
}

/** The inverse: which cell is at place d of the curve. */
function hilbertCell(n: number, d: number): [number, number] {
  let x = 0,
    y = 0;
  for (let s = 1, t = d; s < n; s *= 2, t = Math.floor(t / 4)) {
    const rx = 1 & (t >> 1),
      ry = 1 & (t ^ rx);
    if (!ry) {
      if (rx) {
        x = s - 1 - x;
        y = s - 1 - y;
      }
      [x, y] = [y, x];
    }
    x += s * rx;
    y += s * ry;
  }
  return [x, y];
}

/** The picture flows like a liquid through a pipe that has the shape of the Hilbert curve. */
const hilbertStream: EffectFn = (src, p, ctx) => {
  const power = strength(p, 'strength');
  if (power <= 0) return cloneImg(src);
  const m = motion(ctx.anim);
  const glow = strength(p, 'glow');
  // The maze is at least as big as the picture; between two sizes a part of it stays outside.
  const size = Math.max(1, Math.min(9, num(p.depth, 5, 3, 7) - Math.log2(m.scale)));
  const n = 2 ** Math.ceil(size);
  const { width: w, height: h } = src;
  const cell = Math.max(w, h) / 2 ** size;
  const run = m.travel(TAU, 2);
  const phase = createRng(`${ctx.seed}::hilbert`).range(0, TAU);
  const waves = Math.max(2, n / 6);
  const reach = power * n * 0.42 * (1 + 0.35 * m.fast());
  const cells = new Int32Array(n * n * 2);
  for (let d = 0; d < n * n; d++) {
    const [x, y] = hilbertCell(n, d);
    cells[d * 2] = x;
    cells[d * 2 + 1] = y;
  }
  const a = new Float64Array(4),
    b = new Float64Array(4);
  return each(src, (_x, _y, o, i) => {
    const px = (i >> 2) % w,
      py = Math.floor((i >> 2) / w);
    const u = (px + 0.5) / cell,
      v = (py + 0.5) / cell;
    const ix = Math.min(n - 1, u | 0),
      iy = Math.min(n - 1, v | 0);
    const d = hilbertIndex(n, ix, iy);
    const wave = Math.sin((TAU * waves * d) / (n * n) - run + phase);
    const from = Math.min(n * n - 1.001, Math.max(0, d + reach * wave));
    const k = from | 0,
      f = from - k;
    const lx = u - ix,
      ly = v - iy;
    read(src, (cells[k * 2] + lx) * cell, (cells[k * 2 + 1] + ly) * cell, a);
    read(src, (cells[k * 2 + 2] + lx) * cell, (cells[k * 2 + 3] + ly) * cell, b);
    lay(a, b[0], b[1], b[2], b[3], f);
    lay(o, a[0], a[1], a[2], a[3], Math.min(1, power * 3));
    // The pipe itself: light on the line from the previous cell to the next one.
    let near = 1;
    for (const e of [d - 1, d + 1]) {
      if (e < 0 || e >= n * n) continue;
      const dx = cells[e * 2] - ix,
        dy = cells[e * 2 + 1] - iy;
      const t = clamp01((lx - 0.5) * dx + (ly - 0.5) * dy);
      near = Math.min(near, Math.hypot(lx - 0.5 - dx * t, ly - 0.5 - dy * t));
    }
    const [r, g, bl] = tint(0.72 + 0.25 * wave);
    shine(o, r, g, bl, Math.exp(-near * near * 60) * (0.35 + 0.65 * wave * wave) * glow);
  });
};

/** Brightness of the picture drives the logistic map; its Lyapunov exponent paints order and chaos. */
const lyapunovTide: EffectFn = (src, p, ctx) => {
  const mix = strength(p, 'mix');
  if (mix <= 0) return cloneImg(src);
  const m = motion(ctx.anim);
  const rng = createRng(`${ctx.seed}::lyapunov`);
  const word = rng.pick([
    [0, 1],
    [0, 0, 1],
    [0, 1, 1],
    [0, 0, 1, 1],
    [0, 1, 0, 0, 1],
  ]);
  const phase = rng.range(0, TAU);
  const run = m.travel(TAU, 1);
  const waves = num(p.folds, 4, 1, 12) / m.scale;
  const tide = 0.14 * m.fast();
  const glow = strength(p, 'glow');
  return each(src, (x, y, o) => {
    const l = lum(o[0], o[1], o[2]) / 255;
    const a = 2.95 + 0.95 * l + 0.1 * Math.sin(y * waves * 0.7 + phase);
    const b = Math.min(4, 3.45 + 0.42 * Math.sin((x * 0.8 + y * 0.6) * waves - run + phase) + tide * l);
    let v = 0.5,
      product = 1,
      sum = 0;
    for (let i = 0, k = 0; i < 72; i++) {
      const r = word[k] ? b : a;
      if (++k === word.length) k = 0;
      if (i >= 24) {
        product *= Math.abs(r * (1 - 2 * v)) + 1e-9;
        if ((i & 7) === 7) {
          sum += Math.log(product);
          product = 1;
        }
      }
      v *= r * (1 - v);
      if (!(v > 0 && v < 1)) v = 0.5;
    }
    const e = sum / 48;
    const order = e < 0 ? 1 - 1 / (1 - e * 1.8) : 0;
    const [r, g, bl] = e < 0 ? tint(0.25 + 0.75 * order) : tint(0.3 - Math.min(0.28, e * 0.6));
    // Order glows, chaos burns the picture dark.
    const k = mix * (e < 0 ? 0.25 + 0.6 * order : Math.min(0.85, 0.3 + e));
    lay(o, r + o[0] * 0.25, g + o[1] * 0.25, bl + o[2] * 0.25, o[3], k);
    if (o[3] > 0) shine(o, 255, 235, 250, clamp01((order - 0.2) * 1.6) * glow * (o[3] / 255));
  });
};

/** Moves every pixel into the fundamental domain of a Kleinian group and shows the picture there. */
const kleinianMirrors: EffectFn = (src, p, ctx) => {
  const mix = strength(p, 'mix');
  if (mix <= 0) return cloneImg(src);
  const m = motion(ctx.anim);
  const rng = createRng(`${ctx.seed}::kleinian`);
  const a = 1.92 + 0.03 * m.wave(1),
    b = rng.range(-0.09, 0.09) + 0.035 * m.fast();
  // z → z + 2 is one of the generators: sliding by two units is a closed loop.
  const slide = m.travel(2, 1);
  const depth = Math.round(num(p.depth, 8, 1, 8));
  const zoom = (0.95 - num(p.zoom, 30, 0, 100) * 0.0075) / m.scale;
  const glow = strength(p, 'glow');
  const { half, cx, cy } = plane(src);
  const shear = Math.abs(b) / a,
    f = b < 0 ? -1 : 1,
    bend = 7.2 - (1.95 - a) * 15;
  const q = new Float64Array(4);
  return each(src, (px, py, o) => {
    let x = px * zoom + slide;
    let y = (py * zoom + a / 2) / a;
    y = mirror01(y) * a;
    let df = 1;
    let trap = 1e9;
    let n = 0;
    for (; n < depth; n++) {
      x += shear * y;
      x -= 2 * Math.floor((x + 1) / 2);
      x -= shear * y;
      const h = x + b * 0.5;
      const edge = a * 0.5 + ((f * (2 * a - 1.95)) / 4) * (h < 0 ? -1 : 1) * (1 - Math.exp(-bend * Math.abs(h)));
      if (y >= edge) {
        x = -b - x;
        y = a - y;
      }
      const r2 = x * x + y * y;
      if (r2 < trap) trap = r2;
      if (r2 > 1.02) break;
      const k = 1 / (r2 + 1e-9);
      x = -b + x * k;
      y = a - y * k;
      df *= k;
      if (y < 0 || y > a) break;
    }
    read(src, cx + x * half * 0.95, cy + (y - a * 0.5) * half * 1.05, q);
    const dim = 1.08 - Math.min(0.5, n * 0.035);
    lay(o, q[0] * dim, q[1] * dim, q[2] * dim, q[3], mix);
    const line = clamp01(Math.log(df + 1) / 9);
    const [r, g, bl] = tint(0.55 + 0.4 * mirror01(n / 6));
    shine(o, r, g, bl, line * line * glow * mix);
  });
};

/** A colony of ice grows over the picture; dark places freeze first (Eden growth in a medium). */
const edenFrost: EffectFn = (src, p, ctx) => {
  const power = strength(p, 'strength');
  if (power <= 0) return cloneImg(src);
  const m = motion(ctx.anim);
  const glow = strength(p, 'glow');
  const n = Math.max(24, Math.min(200, Math.round(150 / m.scale)));
  const { width: w, height: h, data: s } = src;
  const long = Math.max(w, h);
  const cost = new Float32Array(n * n);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = Math.min(w - 1, Math.floor(((i + 0.5) / n) * long)),
        y = Math.min(h - 1, Math.floor(((j + 0.5) / n) * long));
      const k = (y * w + x) * 4;
      const l = (lum(s[k], s[k + 1], s[k + 2]) / 255) * (s[k + 3] / 255);
      const grain = hash(i, j, ctx.seed);
      cost[j * n + i] = 0.3 + 1.1 * l + 3.2 * grain * grain * grain;
    }
  }
  const rng = createRng(`${ctx.seed}::frost`);
  const count = Math.round(num(p.crystals, 6, 1, 16));
  const rows = Math.max(1, Math.floor((h / long) * n)),
    cols = Math.max(1, Math.floor((w / long) * n));
  const seeds = Array.from({ length: count }, () => {
    // Ice starts at the borders of the picture.
    const along = rng.next();
    const side = rng.int(0, 3);
    const i = side < 2 ? Math.floor(along * cols) : side === 2 ? 0 : cols - 1;
    const j = side < 2 ? (side === 0 ? 0 : rows - 1) : Math.floor(along * rows);
    return Math.min(rows - 1, j) * n + Math.min(cols - 1, i);
  });
  const time = arrivalTimes(cost, n, seeds);
  let top = 1;
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) top = Math.max(top, time[j * n + i]);
  const level = clamp01(0.12 + 0.55 * power + 0.6 * m.pulse()) * (1 + 0.1 * m.fast());
  const at = (x: number, y: number) => {
    const fx = Math.max(0, Math.min(cols - 1.001, (x / long) * n - 0.5)),
      fy = Math.max(0, Math.min(rows - 1.001, (y / long) * n - 0.5));
    const i = fx | 0,
      j = fy | 0,
      tx = fx - i,
      ty = fy - j;
    const i1 = Math.min(cols - 1, i + 1),
      j1 = Math.min(rows - 1, j + 1);
    const a = time[j * n + i] * (1 - tx) + time[j * n + i1] * tx,
      b = time[j1 * n + i] * (1 - tx) + time[j1 * n + i1] * tx;
    return (a * (1 - ty) + b * ty) / top;
  };
  const step = long / n;
  const q = new Float64Array(4);
  return each(src, (_x, _y, o, i) => {
    const px = ((i >> 2) % w) + 0.5,
      py = Math.floor((i >> 2) / w) + 0.5;
    const t = at(px, py);
    const inside = level - t;
    if (inside < -0.05) return;
    const gx = (at(px + step, py) - at(px - step, py)) * n * 0.5,
      gy = (at(px, py + step) - at(px, py - step)) * n * 0.5;
    if (inside > 0) {
      read(src, px + gx * step * 1.6, py + gy * step * 1.6, q);
      const age = clamp01(inside * 3);
      const ring = 0.5 + 0.5 * Math.cos(t * 150);
      const light = clamp01(0.62 - gx * 0.16 - gy * 0.2 + 0.1 * ring);
      const k = (0.3 + 0.45 * age) * Math.min(1, inside * 60);
      const [r, g, b] = tint(0.55 + 0.42 * light);
      lay(o, q[0], q[1], q[2], q[3], Math.min(1, inside * 60));
      lay(o, r, g, b, Math.max(o[3], 150), k);
    }
    shine(o, 255, 240, 255, Math.exp(-Math.abs(inside) * 95) * glow);
  });
};

/** Jacobi's theta function hangs over the picture like a curtain; θ(τ + 2) = θ(τ) closes the loop. */
const thetaVeil: EffectFn = (src, p, ctx) => {
  const mix = strength(p, 'mix');
  if (mix <= 0) return cloneImg(src);
  const m = motion(ctx.anim);
  const start = createRng(`${ctx.seed}::theta`).range(0, 2);
  const slide = start + m.travel(2, 1);
  const folds = num(p.folds, 4, 1, 12);
  const glow = strength(p, 'glow');
  const lift = 0.004 + 0.012 * (1 + 0.5 * m.fast());
  const wide = 0.62 / m.scale;
  const { half, cx, cy } = plane(src);
  const tall = cy / half;
  const f = new Float64Array(4),
    q = new Float64Array(4);
  return each(src, (x, y, o) => {
    // The real axis, where θ is wildest, lies on the lower border.
    const h = (tall - y) / (2 * tall);
    theta(x * wide + slide, lift + h * h * 0.85 * wide, f);
    const size = Math.log(f[0] * f[0] + f[1] * f[1] + 1e-9);
    const arg = Math.atan2(f[1], f[0]);
    // Around its zeros the lines of θ crowd together; there the curtain is thin.
    const thin = clamp01((size + 3.4) / 1.8);
    const wave = (0.5 + 0.5 * Math.cos(size * folds * 1.4 + arg)) * thin;
    const pull = 0.06 * mix;
    read(src, cx + (x + pull * f[1]) * half, cy + (y + pull * (f[0] - 1)) * half, q);
    lay(o, q[0], q[1], q[2], q[3], 1);
    const [r, g, b] = tint(clamp01(0.5 + 0.18 * size + 0.3 * Math.sin(arg)));
    lay(o, r, g, b, Math.max(o[3], 210 * wave), mix * (0.2 + 0.65 * wave));
    shine(o, 255, 226, 246, wave ** 12 * glow);
  });
};

/** A solid quaternion Julia set turns inside out; its polished surface reflects the picture. */
const quaternionPearl: EffectFn = (src, p, ctx) => {
  const mix = strength(p, 'mix');
  if (mix <= 0) return cloneImg(src);
  const m = motion(ctx.anim);
  const rng = createRng(`${ctx.seed}::pearl`);
  const base = rng.pick([
    [-0.2, 0.6, 0.2, 0.2],
    [-0.291, -0.399, 0.339, 0.437],
    [-0.45, -0.447, 0.181, 0.306],
    [-0.213, -0.041, -0.563, -0.56],
  ]);
  // Closer to zero the solid is rounder: a pearl, not a sheet.
  const round = 0.84;
  const c = [
    base[0] * round + 0.07 * m.wave(),
    base[1] * round + 0.12 * m.pulse(),
    base[2] * round + 0.07 * m.wave(2),
    base[3] * round + 0.05 * m.fast(),
  ];
  const solid = quaternionSolid(c, 0.08 * m.wave(1), 7);
  const zoom = (0.66 - num(p.zoom, 40, 0, 100) * 0.0035) / m.scale;
  const ray = renderSolid(solid, { distance: 2.5, lens: zoom, bound: 1.5 }, rng, 40);
  const glow = strength(p, 'glow');
  const { width: w, height: h } = src;
  const { half, cx, cy } = plane(src);
  const s = new Float64Array(4),
    v = new Float32Array(w * h * 4);
  for (let y = 0, k = 0; y < h; y++) {
    for (let x = 0; x < w; x++, k += 4) {
      ray((x + 0.5 - cx) / half, (y + 0.5 - cy) / half, s);
      v[k] = s[0];
      v[k + 1] = s[1];
      v[k + 2] = s[2];
      v[k + 3] = s[3] >= 1 ? 1 : 0;
    }
  }
  const q = new Float64Array(4);
  return each(src, (x, y, o, i) => {
    const column = (i >> 2) % w;
    const right = column < w - 1 ? i + 4 : i,
      left = column > 0 ? i - 4 : i;
    const down = i + w * 4 < v.length ? i + w * 4 : i,
      up = i >= w * 4 ? i - w * 4 : i;
    const body = v[i + 3] * 0.5 + (v[left + 3] + v[right + 3] + v[up + 3] + v[down + 3]) * 0.125;
    if (body > 0) {
      // On the rim the values come from the neighbour that has been hit.
      let k = i;
      for (const e of [right, left, down, up]) if (!v[k + 3] && v[e + 3]) k = e;
      const sx = (v[right + 2] - v[left + 2]) * 0.5,
        sy = (v[down + 2] - v[up + 2]) * 0.5;
      read(src, cx + (x * 0.55 + sx + 0.12 * v[k]) * half, cy + (y * 0.55 + sy) * half, q);
      const [r, g, b] = tint(0.35 + 0.6 * mirror01(v[k] * 0.55));
      const l = 0.3 + 1.35 * v[k + 2];
      const e = 0.4;
      lay(o, (q[0] * (1 - e) + r * e) * l, (q[1] * (1 - e) + g * e) * l, (q[2] * (1 - e) + b * e) * l, 255, body * mix);
    }
    shine(o, 255, 220, 242, v[i + 1] * glow * mix);
  });
};

type Clifford = readonly [a: number, b: number, c: number, d: number];

const swarmAt = ([a, b, c, d]: Clifford, m: Motion): Clifford => [
  a + 0.16 * m.wave(),
  b + 0.24 * m.pulse(),
  c + 0.12 * m.wave(1.3),
  d + 0.05 * m.fast(),
];

const SWARM_FLOCKS = 48;
const SWARM_SPREAD = 0.09;

const swarmStarts = new Map<number, Clifford>();

/** A starting shape that stays a cloud on its whole way: some shapes shrink to a few points for a moment. */
function swarmStart(seed: number): Clifford {
  const known = swarmStarts.get(seed);
  if (known) return known;
  const rng = createRng(`${seed}::swarm`);
  const way = [0.3, 0.6, 1].flatMap((amount) => Array.from({ length: 24 }, (_, i) => motion({ turns: i / 24, amount, freq: 2, scale: 1 })));
  let best: Clifford = [1.7, 1.7, 0.6, 1.2];
  let most = -1;
  for (let i = 0; i < 60 && most <= 320; i++) {
    const start: Clifford = [
      rng.range(1.4, 2) * (rng.next() < 0.5 ? -1 : 1),
      rng.range(1.4, 2) * (rng.next() < 0.5 ? -1 : 1),
      rng.range(-1.1, 1.1),
      rng.range(-1.1, 1.1),
    ];
    let least = Infinity;
    for (const m of way) {
      least = Math.min(least, cliffordSpread(...swarmAt(start, m)));
      if (least <= most) break;
    }
    if (least > most) {
      most = least;
      best = start;
    }
  }
  if (swarmStarts.size > 60) swarmStarts.clear();
  swarmStarts.set(seed, best);
  return best;
}

/** The picture dissolves into a swarm of points that lives on a Clifford attractor. */
const attractorSwarm: EffectFn = (src, p, ctx) => {
  const mix = strength(p, 'mix');
  if (mix <= 0) return cloneImg(src);
  const m = motion(ctx.anim);
  const shape = swarmAt(swarmStart(ctx.seed), m);
  let [a, b, c, d] = shape;
  const { width: w, height: h, data: s } = src;
  const { cx, cy } = plane(src);
  const count = Math.round(w * h * (0.4 + num(p.particles, 45, 0, 100) * 0.03));
  const rgb = new Float32Array(w * h * 3);
  const kx = (cx / 2.05) * m.scale,
    ky = (cy / 2.05) * m.scale;
  // Each point brings the colour of the place it jumped from.
  let x = 0.1,
    y = 0.1;
  const flock = Math.ceil((count + 40) / SWARM_FLOCKS);
  for (let i = 0; i < count + 40; i++) {
    if (i % flock === 0) {
      // Every flock follows a slightly different formula: where one of them freezes, the others go on.
      const off = (i / flock / (SWARM_FLOCKS - 1) - 0.5) * SWARM_SPREAD;
      [a, b, c, d] = [shape[0] + off, shape[1] - off, shape[2] + off * 0.6, shape[3] - off * 0.6];
    }
    const nx = Math.sin(a * y) + c * Math.cos(a * x),
      ny = Math.sin(b * x) + d * Math.cos(b * y);
    const fx = cx + nx * kx,
      fy = cy + ny * ky;
    if (i > 40 && fx >= 0 && fy >= 0 && fx < w - 1 && fy < h - 1) {
      const from = (Math.floor(mirror01((cy + y * ky) / h) * (h - 1)) * w + Math.floor(mirror01((cx + x * kx) / w) * (w - 1))) * 4;
      const ix = fx | 0,
        iy = fy | 0,
        tx = fx - ix,
        ty = fy - iy;
      const k = s[from + 3] / 255;
      const cr = s[from] * k + 30,
        cg = s[from + 1] * k + 16,
        cb = s[from + 2] * k + 40;
      for (let e = 0; e < 4; e++) {
        const o = ((iy + (e >> 1)) * w + ix + (e & 1)) * 3;
        const weight = (e & 1 ? tx : 1 - tx) * (e >> 1 ? ty : 1 - ty);
        rgb[o] += cr * weight;
        rgb[o + 1] += cg * weight;
        rgb[o + 2] += cb * weight;
      }
    }
    x = nx;
    y = ny;
  }
  const gain = ((1.4 + 3 * strength(p, 'glow')) * w * h) / count / 255;
  return each(src, (_x, _y, o, i) => {
    const k = (i >> 2) * 3;
    const top = Math.max(rgb[k], rgb[k + 1], rgb[k + 2]);
    const light = 1 - Math.exp(-top * gain);
    const keep = 1 - 0.72 * mix;
    o[0] *= keep;
    o[1] *= keep;
    o[2] *= keep;
    if (top <= 0) return;
    const f = (light * 255) / top;
    const alpha = Math.max(o[3], light * 255 * mix);
    for (let e = 0; e < 3; e++)
      o[e] =
        o[e] * (o[3] / Math.max(1, alpha)) * (1 - light * mix) +
        Math.min(255, rgb[k + e] * f * (0.85 + 0.25 * light)) * (o[3] > 0 ? mix : 1);
    o[3] = alpha;
  });
};

const GLOW = { key: 'glow', label: 'Glow', min: 0, max: 100, value: 45 } as const;
const MIX = { key: 'mix', label: 'Mix', min: 0, max: 100, value: 85 } as const;
const ZOOM = { key: 'zoom', label: 'Zoom', min: 0, max: 100, value: 30 } as const;
const POWER = { key: 'strength', label: 'Strength', min: 0, max: 100, value: 50 } as const;
const FOLDS = { key: 'folds', label: 'Folds', min: 1, max: 12, value: 4 } as const;

const define = (id: string, label: EffectDef['label'], fn: EffectFn, params: EffectDef['params']): EffectDef => ({
  id,
  label,
  category: 'fractal',
  fn,
  params,
  offAt: params[0].key,
});

export const FRACTAL_EFFECTS: EffectDef[] = [
  define('orbitBloom', 'Blooming Patterns', orbitBloom, [MIX, { key: 'depth', label: 'Depth', min: 2, max: 16, value: 9 }, ZOOM]),
  define('gasketLens', 'Glass Bubbles', gasketLens, [MIX, ZOOM, GLOW]),
  define('newtonShatter', 'Broken Glass', newtonShatter, [POWER, { key: 'roots', label: 'Pieces', min: 3, max: 8, value: 5 }, GLOW]),
  define('drosteSpiral', 'Endless Spiral', drosteSpiral, [
    { ...MIX, value: 100 },
    { key: 'arms', label: 'Turns', min: 0, max: 4, value: 1 },
    ZOOM,
  ]),
  define('carpetDive', 'Flight Through Squares', carpetDive, [{ ...MIX, value: 100 }, ZOOM, GLOW]),
  define('hilbertStream', 'Running Maze', hilbertStream, [POWER, { key: 'depth', label: 'Depth', min: 3, max: 7, value: 5 }, GLOW]),
  define('lyapunovTide', 'Tide', lyapunovTide, [MIX, FOLDS, GLOW]),
  define('kleinianMirrors', 'Mirror Room', kleinianMirrors, [MIX, { key: 'depth', label: 'Depth', min: 1, max: 8, value: 8 }, ZOOM, GLOW]),
  define('edenFrost', 'Frost', edenFrost, [POWER, { key: 'crystals', label: 'Crystals', min: 1, max: 16, value: 6 }, GLOW]),
  define('thetaVeil', 'Veil of Light', thetaVeil, [{ ...MIX, value: 65 }, FOLDS, GLOW]),
  define('quaternionPearl', 'Pearl', quaternionPearl, [{ ...MIX, value: 100 }, { ...ZOOM, value: 40 }, GLOW]),
  define('attractorSwarm', 'Firefly Swarm', attractorSwarm, [
    MIX,
    { key: 'particles', label: 'Particles', min: 0, max: 100, value: 45 },
    GLOW,
  ]),
];
