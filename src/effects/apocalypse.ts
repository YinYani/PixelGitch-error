import { hash2 } from '../engine/prng';
import { motion } from './anim';
import { bending, SHADOW } from './gravity';
import { at, blur, clouds, ease, field, look, ramp, rampAt, row, screen, smoothNoise, tap } from './kit';
import type { EffectFn, Img } from './types';
import { createImg, num } from './util';

/*─────────────────────────────────────────────────────────────────────────────
  Apocalyptic Entropy — four ways for a picture to end: burning along a fractal
  crack, dissolving in heat, shattering over lava, falling into a black hole.
  Each one reads the picture first (outlines, light, shapes) and then acts on it.
─────────────────────────────────────────────────────────────────────────────*/

const FIRE = ramp([
  [0, 0, 0],
  [58, 8, 10],
  [168, 30, 12],
  [246, 104, 22],
  [255, 200, 92],
  [255, 250, 226],
]);
const HEAT = ramp([
  [8, 8, 34],
  [46, 18, 98],
  [134, 26, 122],
  [226, 60, 78],
  [255, 148, 44],
  [255, 232, 150],
  [255, 255, 246],
]);

/** The place in the picture where most is going on, blended with a seeded point. */
function focus(src: Img, seed: number): [number, number] {
  const { busy } = look(src);
  let x = 0,
    y = 0,
    sum = 1e-6;
  for (let c = 0; c < busy.d.length; c++) {
    const k = busy.d[c] ** 3;
    x += (c % busy.w) * k;
    y += Math.floor(c / busy.w) * k;
    sum += k;
  }
  return [
    (x / sum / busy.w) * 0.55 + (0.2 + 0.6 * hash2(seed, 9, 10)) * 0.45,
    (y / sum / busy.h) * 0.55 + (0.2 + 0.6 * hash2(seed, 10, 11)) * 0.45,
  ];
}

/** Julia sets made of thin branches rather than of large blots. */
const JULIAS = [
  [0, 1],
  [-0.1011, 0.9563],
  [-0.2282, 1.1151],
  [-0.162, 1.04],
  [-1.2964, 0.4418],
  [0.02, 0.98],
  [-1.31, 0.09],
  [-0.08, 1.02],
];

/**
 * Apocalypse: the picture is burnt to charcoal, and fire breaks through a fractal crack
 * (a Julia set bent by the shapes of the picture). Outlines smoulder, bright places
 * still burn, ash flies up.
 */
export const apocalypse: EffectFn = (src, p, ctx) => {
  const { width: w, height: h, data: s } = src;
  const out = createImg(w, h);
  const d = out.data;
  const depth = Math.max(2, Math.round(p.depth));
  const decay = Math.min(1, p.decay / 100);
  const m = motion(ctx.anim);
  const long = Math.max(w, h);
  const l = look(src);
  const zoom = ((0.45 + Math.max(1, p.spread) / 75) / m.scale) * (1 + 0.16 * m.fast());
  const pick = JULIAS[Math.floor(hash2(ctx.seed, 3, 4) * JULIAS.length) % JULIAS.length];
  const cr = pick[0] + 0.02 * m.wave(),
    ci = pick[1] + 0.03 * m.pulse();
  const turn = hash2(ctx.seed, 5, 6) * Math.PI * 2;
  const co = Math.cos(turn) * zoom,
    si = Math.sin(turn) * zoom;
  const cx = (hash2(ctx.seed, 1, 2) - 0.5) * 0.3,
    cy = (hash2(ctx.seed, 2, 3) - 0.5) * 0.3;
  const laps = 64;
  // Where the branches crowd together they cool down, so the fire never becomes a blot.
  const branching = 10 + 2 * depth;
  // Distance to the fractal: its thin branches become the crack.
  const thin = 230 * Math.sqrt(8 / (depth * m.scale));
  const crack = field(src, Math.min(760, long), (u, v) => {
    const x = (u - 0.5) * (w / long) * 2 + cx + 0.09 * at(l.dx, u, v),
      y = (v - 0.5) * (h / long) * 2 + cy + 0.09 * at(l.dy, u, v);
    let zr = x * co - y * si,
      zi = x * si + y * co;
    let vr = 1,
      vi = 0,
      k = 0,
      a = zr * zr,
      b = zi * zi;
    for (; k < laps && a + b < 1e4; k++) {
      const t = 2 * (zr * vr - zi * vi);
      vi = 2 * (zr * vi + zi * vr);
      vr = t;
      zi = 2 * zr * zi + ci;
      zr = a - b + cr;
      a = zr * zr;
      b = zi * zi;
    }
    if (a + b < 1e4) return 0.1;
    const size = Math.sqrt(a + b);
    const far = (size * Math.log(size)) / (Math.sqrt(vr * vr + vi * vi) + 1e-9) / zoom;
    const crowd = Math.min(1, branching / (k + 1));
    return (Math.min(1, 1.3 * Math.exp(-far * thin)) * (0.35 + 0.65 * crowd) + 0.15 * Math.exp(-far * thin * 0.12)) * (0.4 + 0.6 * crowd);
  });
  const halo = blur(crack, 9 * (crack.w / 720) + 1);
  const smoke = clouds(ctx.seed, 'smoke');
  const sx = 0.5 * m.wave(1),
    sy = 0.8 * m.pulse();
  const haze = field(src, 160, (u, v) => smoke(u * 3.1 + sx + 5, v * 3.1 + sy + 2));
  const c0 = new Float32Array(w),
    c1 = new Float32Array(w),
    edge = new Float32Array(w),
    fog = new Float32Array(w),
    soft = new Float32Array(w);
  const flake = Math.max(1, 2.4 * ctx.scale * m.scale);
  const rise = Math.floor(m.travel(Math.ceil(h / flake) + 1, 1));
  const turnover = Math.ceil(h / flake) + 1;
  const burn = 0.42 + 0.5 * decay;
  for (let y = 0; y < h; y++) {
    row(crack, y, w, h, c0);
    row(halo, y, w, h, c1);
    row(l.edge, y, w, h, edge);
    row(haze, y, w, h, fog);
    row(l.soft, y, w, h, soft);
    const fy = (Math.floor(y / flake) + rise) % turnover;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const r = s[i],
        g = s[i + 1],
        b = s[i + 2];
      const own = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      // Charcoal keeps the drawing: contrast goes up, colour burns out.
      const coal = Math.max(0, own - 0.03) ** 1.35 * (0.86 + 0.24 * fog[x]) + (own - soft[x]) * 0.28;
      const ash = Math.max(0, coal) * 200;
      let br = r * 0.75 * (1 - burn) + (ash * 1.02 + 10) * burn;
      let bg = g * 0.62 * (1 - burn) + (ash * 0.86 + 5) * burn;
      let bb = b * 0.62 * (1 - burn) + (ash * 0.84 + 11) * burn;
      const near = Math.min(1, c1[x] * 1.7);
      const rot = 0.55 + 0.45 * ease(0.5 + fog[x]);
      const heat = c0[x] * 1.05 * rot + near * 0.36 + edge[x] * near * 0.6 + ease((own - 0.62) / 0.38) * (0.16 + 0.5 * near);
      // Skin of the coal darkens right beside the crack.
      const char = 1 - 0.45 * near * (1 - c0[x]);
      br *= char;
      bg *= char;
      bb *= char;
      const q = rampAt(heat * 0.86);
      br = screen(br, FIRE[q]);
      bg = screen(bg, FIRE[q + 1]);
      bb = screen(bb, FIRE[q + 2]);
      const fx = Math.floor(x / flake);
      const luck = hash2(ctx.seed + 80, fx, fy);
      const z = 0.0022 + 0.017 * near + 0.004 * decay;
      if (luck < z) {
        const hot = luck < z * 0.6 ? 0.55 + 0.45 * near : 0;
        const e = rampAt(0.62 + 0.3 * hash2(ctx.seed + 81, fx, fy));
        if (hot > 0) {
          br = screen(br, FIRE[e] * hot);
          bg = screen(bg, FIRE[e + 1] * hot);
          bb = screen(bb, FIRE[e + 2] * hot);
        } else {
          br = br * 0.5 + 62;
          bg = bg * 0.5 + 56;
          bb = bb * 0.5 + 58;
        }
      }
      d[i] = br;
      d[i + 1] = bg;
      d[i + 2] = bb;
      d[i + 3] = s[i + 3];
    }
  }
  return out;
};

/**
 * Entropy: heat spreads from the lightest and busiest places. Where it is hot the
 * picture falls apart into particles that are carried upwards; where it has already
 * cooled everything freezes to blue. Lines of equal temperature run between them.
 */
export const entropy: EffectFn = (src, p, ctx) => {
  const { width: w, height: h, data: s } = src;
  const out = createImg(w, h);
  const d = out.data;
  const heat = Math.min(1, p.heat / 100);
  const cool = Math.min(1, p.decay / 100);
  const m = motion(ctx.anim);
  const l = look(src);
  const map = ctx.steady ? look(ctx.steady.places) : l;
  const long = Math.max(w, h);
  const spots = 3 + Math.round(heat * 6);
  const spot = Array.from({ length: spots }, (_, k) => {
    // Of several random places the busiest and brightest one catches fire.
    let bx = 0.5,
      by = 0.5,
      best = -1;
    for (let q = 0; q < 7; q++) {
      const u = 0.05 + 0.9 * hash2(ctx.seed + 90, k, q * 2),
        v = 0.05 + 0.9 * hash2(ctx.seed + 90, k, q * 2 + 1);
      const score = at(map.busy, u, v) + 0.7 * at(map.soft, u, v) + 0.3 * hash2(ctx.seed + 91, k, q);
      if (score > best) {
        best = score;
        bx = u;
        by = v;
      }
    }
    const a = hash2(ctx.seed, k, 31) * Math.PI * 2;
    return {
      x: (bx + 0.05 * m.wave(a)) * (w / long),
      y: (by + 0.05 * m.wave(a + Math.PI / 2)) * (h / long),
      r: (0.07 + 0.17 * hash2(ctx.seed, k, 32)) * (0.55 + heat) * (1.12 - 0.62 * cool) * m.scale * (1 + 0.35 * m.fast(a)),
    };
  });
  const swirl = clouds(ctx.seed, 'heat');
  const ox = 0.6 * m.wave(),
    oy = 0.9 * m.pulse();
  const temp = field(src, 260, (u, v) => {
    const x = u * (w / long),
      y = v * (h / long);
    const n = swirl(x * 5 + ox + 2, y * 5 + oy + 4);
    let t = 0;
    for (const q of spot) {
      // Heat rises, so every spot has a tail above it.
      const dy = y - q.y,
        dx = x - q.x;
      const e = (dx * dx + dy * dy * (dy < 0 ? 0.42 : 1.5)) / (q.r * q.r);
      t = Math.max(t, Math.exp(-e * 0.9));
    }
    return Math.max(0, t * (0.95 + 0.4 * n) + 0.13 * n + 0.22 * (at(l.soft, u, v) - l.mean) - 0.05);
  });
  // Particles: size grows with the "cells" setting.
  const bit = Math.max(1.5, (1.5 + num(p.spread, 20, 1, 60) * 0.22) * ctx.scale * m.scale);
  const t0 = new Float32Array(w),
    edge = new Float32Array(w);
  const frost = 0.35 + 0.5 * cool;
  const fly = m.amount > 0 ? 1 : 0;
  for (let y = 0; y < h; y++) {
    row(temp, y, w, h, t0);
    row(l.edge, y, w, h, edge);
    const cy = Math.floor(y / bit);
    const vy = ((cy + 0.5) * bit) / h;
    let last = -1,
      jump = 0,
      side = 0,
      gone = false,
      spark = 0;
    for (let x = 0; x < w; x++) {
      const cx = Math.floor(x / bit);
      if (cx !== last) {
        last = cx;
        const t = at(temp, ((cx + 0.5) * bit) / w, vy);
        const loose = ease((t - 0.3) / 0.6);
        const k = fly ? m.state(hash2(ctx.seed + 95, cx, cy), hash2(ctx.seed + 96, cx, cy)) * 577 : 0;
        const z = hash2(ctx.seed + 92 + k, cx, cy),
          z2 = hash2(ctx.seed + 93 + k, cx, cy),
          z3 = hash2(ctx.seed + 94 + k, cx, cy);
        const moved = z < loose * 0.85;
        jump = moved ? loose * loose * z2 * 0.15 * long : 0;
        side = moved ? (z3 - 0.5) * loose * 0.05 * long : 0;
        gone = z > 1 - loose * 0.13;
        spark = !moved && z2 < loose * 0.1 ? 0.5 + 0.5 * z3 : 0;
      }
      const sx = Math.min(w - 1, Math.max(0, Math.round(x + side))),
        sy = Math.min(h - 1, Math.max(0, Math.round(y + jump)));
      const j = (sy * w + sx) * 4,
        i = (y * w + x) * 4;
      const r = s[j],
        g = s[j + 1],
        b = s[j + 2];
      const own = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      const t = t0[x];
      // Cold part: pale blue, contrast kept.
      const cold = (1 - ease(t / 0.34)) * frost;
      const y1 = own * 255;
      let pr = r + (y1 * 0.62 - 2 - r) * cold,
        pg = g + (y1 * 0.82 + 3 - g) * cold,
        pb = b + (y1 * 1.02 + 24 - b) * cold;
      // Hot part: the thermal camera takes over.
      const hot = ease((t - 0.2) / 0.55) * (0.55 + 0.45 * heat);
      const q = rampAt(gone ? 0.02 : 0.1 + own * 0.62 + t * 0.34);
      pr += (HEAT[q] - pr) * hot;
      pg += (HEAT[q + 1] - pg) * hot;
      pb += (HEAT[q + 2] - pb) * hot;
      const f = t * 6.5 - Math.floor(t * 6.5);
      const line = t > 0.1 ? Math.max(0, 1 - Math.abs(f - 0.5) * 16) * 0.5 * (1 - hot * 0.5) : 0;
      const add = line * 130 + spark * 200 + edge[x] * hot * 60;
      d[i] = screen(pr, add);
      d[i + 1] = screen(pg, add * 0.62);
      d[i + 2] = screen(pb, add * 0.5);
      d[i + 3] = s[j + 3];
    }
  }
  return out;
};

/**
 * Cataclysm: shock waves run out from the point of impact, the ground breaks into plates
 * that shift and tilt, and lava shines in the gaps, brighter near the centre.
 */
export const cataclysm: EffectFn = (src, p, ctx) => {
  const { width: w, height: h } = src;
  const out = createImg(w, h);
  const d = out.data;
  const waves = Math.max(1, Math.round(p.waves));
  const energy = Math.min(1, p.energy / 100);
  const chaos = Math.min(1, p.chaos / 100);
  const m = motion(ctx.anim);
  const l = look(src);
  const long = Math.max(w, h);
  const [fu, fv] = focus(ctx.steady?.places ?? src, ctx.seed);
  const cx = fu * (w / long) + 0.02 * m.wave(),
    cy = fv * (h / long) + 0.02 * m.wave(1.6);
  const run = m.travel(Math.PI * 2, 2);
  const rough = clouds(ctx.seed, 'ground');
  const plates = 6.5 / m.scale;
  const tau = Math.PI * 2;
  // Rings of the shock wave, uneven because the ground is uneven.
  const bend = field(src, 200, (u, v) => rough(u * 3 + 1.7, v * 3 + 6.2));
  // Centre and character of every plate. Cracks wander a little while the ground shakes.
  const cols = Math.ceil((plates * w) / long) + 7,
    rows = Math.ceil((plates * h) / long) + 7;
  const sxs = new Float32Array(cols * rows),
    sys = new Float32Array(cols * rows),
    own3 = new Float32Array(cols * rows * 3);
  for (let y = 0, k = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++, k++) {
      for (let q = 0; q < 2; q++) {
        const a = hash2(ctx.seed + 110 + q, x, y);
        (q ? sys : sxs)[k] = 0.5 + (a - 0.5) * (0.75 + 0.25 * chaos) + 0.05 * m.wave(a * tau);
      }
      for (let q = 0; q < 3; q++) own3[k * 3 + q] = hash2(ctx.seed + 120 + q, x, y);
    }
  }
  // Broken rock has a jagged rim.
  const chips = smoothNoise(ctx.seed, 'chips');
  const teeth = field(src, 420, (u, v) => {
    const x = u * (w / long),
      y = v * (h / long);
    return 0.075 * chips(x * 27, y * 27) + 0.05 * chips(x * 61 + 7, y * 61) + 0.12 * chips(x * 6 + 3, y * 6);
  });
  const b0 = new Float32Array(w),
    jag = new Float32Array(w),
    soft = new Float32Array(w);
  const o = new Float32Array(4),
    o2 = new Float32Array(4);
  const pxl = plates / long;
  for (let y = 0; y < h; y++) {
    row(bend, y, w, h, b0);
    row(teeth, y, w, h, jag);
    row(l.soft, y, w, h, soft);
    const ny = (y + 0.5) / long;
    for (let x = 0; x < w; x++) {
      const nx = (x + 0.5) / long;
      const i = (y * w + x) * 4;
      const rx = nx - cx,
        ry = ny - cy;
      const far = Math.sqrt(rx * rx + ry * ry) + 1e-5;
      const power = energy * Math.exp(-far * 1.5);
      // Which plate is this, and how far is the nearest gap?
      const wx = nx * plates + jag[x] + 0.3 * soft[x] + 3,
        wy = ny * plates - jag[x] * 0.8 - 0.3 * soft[x] + 3;
      const gx = Math.floor(wx),
        gy = Math.floor(wy);
      let d1 = 9,
        d2 = 9,
        id = 0,
        ax = 0,
        ay = 0,
        bx = 0,
        by = 0;
      for (let q = -1; q <= 1; q++) {
        for (let k = -1; k <= 1; k++) {
          const c = Math.min(rows - 1, Math.max(0, gy + q)) * cols + Math.min(cols - 1, Math.max(0, gx + k));
          const ux = gx + k + sxs[c] - wx,
            uy = gy + q + sys[c] - wy;
          const e = ux * ux + uy * uy;
          if (e < d1) {
            d2 = d1;
            bx = ax;
            by = ay;
            d1 = e;
            ax = ux;
            ay = uy;
            id = c * 3;
          } else if (e < d2) {
            d2 = e;
            bx = ux;
            by = uy;
          }
        }
      }
      const span = Math.sqrt((bx - ax) ** 2 + (by - ay) ** 2) + 1e-5;
      const gap = (d2 - d1) / (2 * span);
      const h1 = own3[id],
        h2 = own3[id + 1],
        h3 = own3[id + 2];
      const breaks = Math.max(0, power * 1.7 - 0.12);
      // Gaps are uneven: here a hairline, there an open rift.
      const width = Math.min(0.17, breaks * 0.1 * (0.25 + 1.1 * ease(0.5 + b0[x] * 1.2)));
      // The plate moves outwards and tilts.
      const push = breaks * 0.075 * long;
      let mx = -(rx / far) * push * (0.4 + h1) + (h1 - 0.5) * push * 2.2 * chaos;
      let my = -(ry / far) * push * (0.4 + h2) + (h2 - 0.5) * push * 2.2 * chaos;
      const spin = (h3 - 0.5) * 0.5 * breaks;
      mx += ay * (long / plates) * spin;
      my -= ax * (long / plates) * spin;
      // Shock fronts bend the light like hot air.
      const phase = (far * waves * 1.5 * tau) / m.scale + b0[x] * (0.9 + 2.2 * chaos);
      const wave = Math.sin(phase - run) + 0.35 * m.fast(phase);
      const front = ease((wave - 0.55) / 0.45) * energy * (0.35 + 0.65 * Math.exp(-far * 1.3));
      const kick = wave * energy * 0.012 * long * Math.exp(-far * 1.1);
      mx += (rx / far) * kick;
      my += (ry / far) * kick;
      tap(src, x + mx, y + my, o);
      const split = front * 0.007 * long;
      tap(src, x + mx + (rx / far) * split, y + my + (ry / far) * split, o2);
      let r = o2[0],
        g = o[1],
        b = o[2];
      const own = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      // Light on the plates: each leans its own way, the rims are chipped.
      const tilt = 1 + ((h1 - 0.5) * ax + (h2 - 0.5) * ay) * 1.5 * Math.min(1, breaks * 2.2) + (h3 - 0.5) * 0.36 * Math.min(1, breaks * 2);
      const rim = Math.max(0, 1 - Math.max(0, gap - width) / 0.055) * Math.min(1, breaks * 4);
      const lit = (bx - ax) * -0.5 + (by - ay) * -0.7;
      const shade = tilt * (1 + rim * (lit > 0 ? 0.42 : -0.5)) * (0.94 + 0.3 * front);
      r = r * shade * (1 - 0.1 * energy) + front * 62 * (0.35 + own);
      g = g * shade * (1 - 0.24 * energy) + front * 34 * (0.35 + own);
      b = b * shade * (1 - 0.3 * energy) + front * 20 * (0.35 + own);
      // Lava in the gaps, its glow on everything near them.
      const soften = Math.max(pxl * 1.2, 0.012);
      const open = width > 0 ? ease((width - gap) / soften + 0.5) : 0;
      const glowing = Math.exp(-Math.max(0, gap - width) * 15) * Math.min(1, breaks * 1.7);
      if (glowing > 0.004) {
        const flow = 0.62 + 0.22 * Math.sin(b0[x] * 9 + (nx + ny) * 40 + run) + 0.3 * power;
        const q = rampAt(glowing * 0.5);
        r = screen(r, FIRE[q] * 0.9);
        g = screen(g, FIRE[q + 1] * 0.75);
        b = screen(b, FIRE[q + 2] * 0.6);
        if (open > 0) {
          const e = rampAt(flow * (0.45 + 0.55 * ease((width - gap) / Math.max(0.02, width) + 0.25)));
          r += (FIRE[e] - r) * open;
          g += (FIRE[e + 1] - g) * open;
          b += (FIRE[e + 2] - b) * open;
        }
      }
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = o[3];
    }
  }
  return out;
};

/**
 * Void: a real black hole in front of the picture. Every ray is followed along its path in
 * curved space (see gravity.ts); the picture lies far behind the hole and continues mirrored
 * past its borders. Nothing is drawn on top: the dark shadow, the Einstein ring and the
 * second, flipped picture next to the shadow all come out of the calculation.
 */
export const voidEffect: EffectFn = (src, p, ctx) => {
  const { width: w, height: h, data: s } = src;
  const out = createImg(w, h);
  const d = out.data;
  const m = motion(ctx.anim);
  const long = Math.max(w, h);
  const shadow = (0.028 + 0.00125 * p.horizon) * long * m.scale;
  // One Schwarzschild radius in pixels, and how far behind the hole the picture is.
  const unit = shadow / SHADOW;
  const depth = 3 + 0.2 * Math.max(1, p.mass);
  const [fu, fv] = focus(ctx.steady?.places ?? src, ctx.seed);
  // At rest it hangs next to the subject; in motion it flies across the picture and back.
  const hu = 0.5 + (0.5 - fu) * 0.75,
    hv = 0.46 + (0.5 - fv) * 0.5;
  const side = hu < 0.5 ? 1 : -1,
    lift = hv < 0.5 ? 1 : -1;
  const cx = (hu + side * 0.62 * m.pulse() + 0.05 * m.wave() + 0.012 * m.fast()) * w;
  const cy = (hv + lift * 0.3 * m.pulse() + 0.16 * m.wave() + 0.012 * m.fast(1)) * h;

  // For every distance from the centre: where the ray comes from, and how strongly the picture is squeezed there.
  const far = Math.ceil(Math.hypot(Math.max(cx, w - cx), Math.max(cy, h - cy))) + 2;
  const fine = 4;
  const from = new Float32Array(far * fine + 2);
  for (let i = 0; i < from.length; i++) {
    const b = i / fine / unit;
    from[i] = b > SHADOW ? (b - depth * bending(b)) * unit : 0;
  }
  const l = look(src);
  const kx = l.w / w,
    ky = l.h / h,
    texel = 1 / kx;
  const fold = (v: number, n: number) => {
    const q = v - Math.floor(v / (2 * n)) * 2 * n;
    return q > n ? 2 * n - q : q;
  };
  const o = new Float32Array(4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const dx = x + 0.5 - cx,
        dy = y + 0.5 - cy;
      const r = Math.sqrt(dx * dx + dy * dy);
      const light = Math.min(1, Math.max(0, r - shadow + 0.5));
      if (light <= 0) {
        d[i + 3] = 255;
        continue;
      }
      const f = Math.max(r, shadow + 0.25) * fine,
        c = Math.floor(f);
      const squeeze = Math.abs(from[c + 1] - from[c]) * fine;
      // Close to the shadow one pixel sees a long strip of the picture: average along it.
      const n = Math.min(16, Math.max(1, Math.ceil(squeeze / (squeeze > 4 ? texel : 1.5))));
      let R = 0,
        G = 0,
        B = 0,
        A = 0;
      const ux = dx / r,
        uy = dy / r;
      const mid = from[c] + (from[c + 1] - from[c]) * (f - c);
      for (let k = 0; k < n; k++) {
        const q = mid + ((k + 0.5) / n - 0.5) * squeeze;
        const sx = fold(cx + ux * q, w),
          sy = fold(cy + uy * q, h);
        if (squeeze > 4) {
          const t = Math.min(l.h - 1, Math.floor(sy * ky)) * l.w + Math.min(l.w - 1, Math.floor(sx * kx));
          R += l.r.d[t];
          G += l.g.d[t];
          B += l.b.d[t];
          A += s[(Math.min(h - 1, Math.floor(sy)) * w + Math.min(w - 1, Math.floor(sx))) * 4 + 3];
        } else {
          tap(src, sx - 0.5, sy - 0.5, o);
          R += o[0];
          G += o[1];
          B += o[2];
          A += o[3];
        }
      }
      const g = light / n;
      d[i] = R * g;
      d[i + 1] = G * g;
      d[i + 2] = B * g;
      d[i + 3] = A * g + 255 * (1 - light);
    }
  }
  return out;
};
