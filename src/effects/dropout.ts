import { hash2 } from '../engine/prng';
import { motion, type Motion } from './anim';
import { brightnessAt, cells, clouds, ease, look, row } from './kit';
import type { Ctx, EffectFn, Img, Params } from './types';
import { cloneImg, createImg, num } from './util';

/*─────────────────────────────────────────────────────────────────────────────
  Ways for data to drop out: variations of Bit Corrupt and Pixel Trails.
  The classic look of both lives next to the other effects of its group.
─────────────────────────────────────────────────────────────────────────────*/

/** Settings and the cell grid shared by the bit variations: identical relative cells at any resolution. */
function bitSetup(src: Img, p: Params, ctx: Ctx) {
  const { width: w, height: h } = src;
  const m = motion(ctx.anim);
  const cols = Math.max(1, Math.round(160 / (num(p.cell, 2, 1, 12) * m.scale)));
  const rows = Math.max(1, Math.round((cols * h) / w));
  const seed = ctx.seed | 0;
  /** The seed of one piece: it changes at the piece's own moments while the picture moves. */
  const live = (x: number, y: number, salt: number) =>
    seed + salt + (m.amount > 0 ? m.state(hash2(seed ^ 0x3a1f, x, y + salt), hash2(seed ^ 0x6c2d, x, y + salt)) : 0) * 7919;
  return {
    m,
    cols,
    rows,
    seed,
    live,
    amount: num(p.amount, 40, 0, 100) / 100,
    /** Share of the damage that stays visible. */
    keep: 1 - 0.9 * (num(p.balance, 50, 0, 100) / 100) ** 1.6,
    colOf: Int32Array.from({ length: w }, (_, x) => Math.min(cols - 1, Math.floor(((x + 0.5) / w) * cols))),
    rowOf: Int32Array.from({ length: h }, (_, y) => Math.min(rows - 1, Math.floor(((y + 0.5) / h) * rows))),
  };
}

/** Missing pieces: blocks of three sizes fall out; some leave a dark hole, some are plugged with a wrong piece. */
export const bitHoles: EffectFn = (src, p, ctx) => {
  const { width: w, height: h, data: s } = src;
  const out = cloneImg(src);
  const { m, cols, rows, seed, live, amount, keep, colOf, rowOf } = bitSetup(src, p, ctx);
  if (amount <= 0) return out;
  const d = out.data;
  const map = clouds(seed, 'holes');
  const kind = new Int8Array(cols * rows),
    slip = new Int32Array(cols * rows),
    tone = new Float32Array(cols * rows);
  // Small blocks first, large ones over them.
  [
    [1, 1, 0.5],
    [4, 2, 0.42],
    [10, 4, 0.3],
  ].forEach(([bw, bh, share], level) => {
    for (let by = 0; by * bh < rows; by++) {
      for (let bx = 0; bx * bw < cols; bx++) {
        const q = live(bx, by, 100 + level * 10);
        // Holes gather in groups instead of being spread evenly.
        const crowd = ease(0.45 + map(((bx * bw) / cols) * 3.2 + 2.7, ((by * bh) / rows) * 2.4 + 5.1) * 1.1);
        if (hash2(q, bx, by) >= amount * share * (0.12 + 1.5 * crowd) * (1 + 0.3 * m.fast(by))) continue;
        const k = 1 + Math.floor(hash2(q + 1, bx, by) * 5),
          off = Math.round((hash2(q + 2, bx, by) - 0.5) * 0.5 * w);
        for (let y = by * bh; y < Math.min(rows, (by + 1) * bh); y++) {
          for (let x = bx * bw; x < Math.min(cols, (bx + 1) * bw); x++) {
            kind[y * cols + x] = k;
            slip[y * cols + x] = off;
            tone[y * cols + x] = hash2(q + 3, x, y);
          }
        }
      }
    }
  });
  for (let y = 0; y < h; y++) {
    const o = rowOf[y] * cols;
    for (let x = 0; x < w; x++) {
      const c = o + colOf[x],
        k = kind[c];
      if (k === 0) continue;
      const i = (y * w + x) * 4;
      let r = 9 + 16 * tone[c],
        g = 7 + 8 * tone[c],
        b = 15 + 22 * tone[c];
      if (k === 4) {
        const j = (y * w + ((((x + slip[c]) % w) + w) % w)) * 4;
        r = s[j];
        g = s[j + 1];
        b = s[j + 2];
      } else if (k === 5) {
        r = 255 - s[i];
        g = 255 - s[i + 1];
        b = 255 - s[i + 2];
      }
      const f = k < 4 ? 0.5 + 0.5 * keep : keep;
      d[i] += (r - s[i]) * f;
      d[i + 1] += (g - s[i + 1]) * f;
      d[i + 2] += (b - s[i + 2]) * f;
    }
  }
  return out;
};

/** Missing lines: the stream breaks off, and the last colour is dragged on until it recovers. */
export const bitLines: EffectFn = (src, p, ctx) => {
  const { width: w, height: h, data: s } = src;
  const out = cloneImg(src);
  const { m, rows, seed, live, amount, keep, rowOf } = bitSetup(src, p, ctx);
  if (amount <= 0) return out;
  const d = out.data;
  const map = clouds(seed, 'lines');
  for (let y = 0; y < h; y++) {
    const cy = rowOf[y];
    const crowd = ease(0.5 + map(1.7, (cy / rows) * 5 + 3.3));
    for (let n = 0; n < 3; n++) {
      const q = live(n, cy, 200);
      if (hash2(q, n, cy) >= amount * (0.25 + 1.25 * crowd) * (1 + 0.3 * m.fast(n))) continue;
      const len = Math.ceil((0.03 + 0.6 * hash2(q + 1, n, cy) ** 2.2) * w);
      const from = Math.floor(hash2(q + 2, n, cy) * (w + len)) - len;
      const kind = hash2(q + 3, n, cy);
      const x0 = Math.max(0, from),
        x1 = Math.min(w, from + len);
      // The colour is read in the middle of the line, so the whole line drags one tone.
      const j = (Math.min(h - 1, Math.floor(((cy + 0.5) / rows) * h)) * w + Math.min(w - 1, x0)) * 4;
      for (let x = x0; x < x1; x++) {
        const i = (y * w + x) * 4;
        const t = (x - from) / len;
        let r = s[j],
          g = s[j + 1],
          b = s[j + 2],
          f = keep;
        if (kind < 0.3) {
          r = 10;
          g = 7;
          b = 18;
          f = 0.5 + 0.5 * keep;
        } else if (kind < 0.55) {
          const a = r;
          r = b;
          b = g;
          g = a;
        } else f *= 1 - 0.7 * t * t;
        d[i] += (r - d[i]) * f;
        d[i + 1] += (g - d[i + 1]) * f;
        d[i + 2] += (b - d[i + 2]) * f;
      }
    }
  }
  return out;
};

/** Missing colour: in ragged patches one or two colour channels are lost. */
export const bitColour: EffectFn = (src, p, ctx) => {
  const { width: w, height: h, data: s } = src;
  const out = cloneImg(src);
  const { m, cols, rows, seed, live, amount, keep, colOf, rowOf } = bitSetup(src, p, ctx);
  if (amount <= 0) return out;
  const d = out.data;
  const lost = new Uint8Array(cols * rows);
  const maps = ['lost-r', 'lost-g', 'lost-b'].map((name) => clouds(seed, name));
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      // Patches are stretched sideways, their edges are torn into cells and runs of cells.
      const run = cx >> 2;
      const torn = (hash2(live(run, cy, 300), run, cy) - 0.5) * 0.9 + (hash2(seed + 305, cx, cy) - 0.5) * 0.3;
      for (let c = 0; c < 3; c++) {
        const v = maps[c]((cx / cols) * 2.2 + 0.25 * m.wave(c * 2), (cy / rows) * 3.4 + 7 + 0.25 * m.fast(c));
        if (v + torn > 1.05 - 1.25 * amount) lost[cy * cols + cx] |= 1 << c;
      }
    }
  }
  for (let y = 0; y < h; y++) {
    const o = rowOf[y] * cols;
    for (let x = 0; x < w; x++) {
      const bits = lost[o + colOf[x]];
      if (bits === 0) continue;
      const i = (y * w + x) * 4;
      // When everything is lost, only the coarse brightness is left.
      const gray = bits === 7 ? Math.round((0.3 * s[i] + 0.59 * s[i + 1] + 0.11 * s[i + 2]) / 85) * 85 : 0;
      for (let c = 0; c < 3; c++) if (bits & (1 << c)) d[i + c] += (gray - s[i + c]) * keep;
    }
  }
  return out;
};

/** Falling pieces: cells are knocked out of the picture and drop down, leaving dark holes behind. */
export const bitFalling: EffectFn = (src, p, ctx) => {
  const { width: w, height: h, data: s } = src;
  const out = cloneImg(src);
  const { m, cols, rows, seed, amount, keep, colOf, rowOf } = bitSetup(src, p, ctx);
  if (amount <= 0) return out;
  const d = out.data;
  const map = clouds(seed, 'falling');
  const hit = new Uint8Array(cols * rows);
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      const crowd = ease(0.4 + map((cx / cols) * 5 + 0.4, (cy / rows) * 2.2 + 8.3) * 1.2);
      if (hash2(seed + 400, cx, cy) < amount * (0.05 + 1.1 * crowd)) hit[cy * cols + cx] = 1;
    }
  }
  const hole = 0.45 + 0.5 * keep;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!hit[rowOf[y] * cols + colOf[x]]) continue;
      const i = (y * w + x) * 4;
      d[i] += (12 - s[i]) * hole;
      d[i + 1] += (8 - s[i + 1]) * hole;
      d[i + 2] += (20 - s[i + 2]) * hole;
    }
  }
  const left = (cx: number) => Math.ceil((cx / cols) * w - 0.5),
    top = (cy: number) => Math.ceil((cy / rows) * h - 0.5);
  const fall = m.travel(1, 2);
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      if (!hit[cy * cols + cx]) continue;
      // Every piece is caught at its own moment of the fall; it speeds up and fades away.
      let t = hash2(seed + 401, cx, cy) + fall;
      t -= Math.floor(t);
      const drop = Math.round(t * t * (0.15 + 0.45 * hash2(seed + 402, cx, cy)) * h);
      const sway = Math.round(t * m.fast(cx * 1.9 + cy) * 1.5 * (w / cols));
      const solid = Math.min(1, (1 - t) * 3) * (0.4 + 0.6 * keep);
      const x0 = Math.max(0, left(cx)),
        x1 = Math.min(w, left(cx + 1));
      for (let y = Math.max(0, top(cy)); y < Math.min(h, top(cy + 1)); y++) {
        const to = y + drop;
        if (to >= h) break;
        for (let x = x0; x < x1; x++) {
          if (x + sway < 0 || x + sway >= w) continue;
          const i = (to * w + x + sway) * 4,
            j = (y * w + x) * 4;
          for (let c = 0; c < 3; c++) d[i + c] += (s[j + c] * 1.2 + 14 - d[i + c]) * solid;
        }
      }
    }
  }
  return out;
};

/**
 * Bit Corrupt — the picture as damaged memory. Whole pages of it lose or swap bits and
 * turn into woven patterns, wrong cells crowd around busy places and run on in rows.
 * The share of flipped bits grows with the amount (one bit, two bits, half a byte, a
 * whole byte); `balance` pulls unreadable cells back to the original.
 */
export const bitPages: EffectFn = (src, p, ctx) => {
  const { width: w, height: h, data: s } = src;
  const amount = num(p.amount, 40, 0, 100);
  if (amount <= 0) return cloneImg(src);
  const out = createImg(w, h);
  const d = out.data;
  const balance = num(p.balance, 50, 0, 100) / 100;
  const m = motion(ctx.anim);
  const cell = num(p.cell, 2, 1, 12) * m.scale;

  // Normalised cell grid: identical relative cells at any resolution.
  const cols = Math.max(1, Math.round(160 / cell));
  const rows = Math.max(1, Math.round((cols * h) / w));
  const active = Math.min(1, 0.05 + (amount / 100) * 0.75);
  const seed = ctx.seed | 0;
  const l = look(src);
  const map = clouds(seed, 'bits');
  const busy = new Float32Array(cols);
  const lineOf = (y: number) => Math.min(rows - 1, Math.floor(((y + 0.5) / h) * rows));
  const colOf = Int32Array.from({ length: w }, (_, x) => Math.min(cols - 1, Math.floor(((x + 0.5) / w) * cols)));

  // Pages: large rectangles where every byte went through the same wrong operation.
  const pages = Array.from({ length: 2 + Math.round(amount / 9) }, (_, k) => {
    const pick = hash2(seed + 70, k, 1),
      when = hash2(seed + 70, k, 2);
    const q = seed + 71 + (m.amount > 0 ? m.state(pick, when) : 0) * 7919;
    const pw = Math.max(2, Math.round((0.06 + 0.34 * hash2(q, k, 3) ** 2) * cols)),
      ph = Math.max(1, Math.round((0.02 + 0.13 * hash2(q, k, 4) ** 1.6) * rows));
    return {
      x0: Math.floor(hash2(q, k, 5) * (cols - pw + 1)),
      y0: Math.floor(hash2(q, k, 6) * (rows - ph + 1)),
      pw,
      ph,
      kind: Math.floor(hash2(q, k, 7) * 4),
      key: 32 + Math.floor(hash2(q, k, 8) * 200),
      slip: Math.round((hash2(q, k, 9) - 0.5) * 0.3 * w),
    };
  });
  const page = new Int8Array(cols);
  const mask = new Int32Array(cols),
    channel = new Uint8Array(cols),
    full = new Int32Array(cols);
  let last = -1;
  // Weave inside the cells: a quarter of a cell, but never below one pixel.
  const thread = Math.max(1, w / cols / 4);
  for (let y = 0; y < h; y++) {
    const cy = lineOf(y);
    if (cy !== last) {
      last = cy;
      row(l.busy, Math.floor(((cy + 0.5) / rows) * h), cols, h, busy);
      page.fill(-1);
      pages.forEach((q, k) => {
        if (cy >= q.y0 && cy < q.y0 + q.ph) page.fill(k, q.x0, q.x0 + q.pw);
      });
      for (let cx = 0; cx < cols; cx++) {
        // Every cell changes its damage at its own moments; damage runs on in rows.
        const run = 1 + Math.floor(hash2(seed + 60, cy, 1) ** 3 * 14);
        const bx = Math.floor(cx / run);
        const k = m.amount > 0 ? m.state(hash2(seed ^ 0x3a1f, bx, cy), hash2(seed ^ 0x6c2d, bx, cy)) : 0;
        const at = seed + k * 7919;
        const crowd = 0.35 + 0.9 * map((cx / cols) * 4 + 1.3, (cy / rows) * 4 + 6.1) + 0.7 * (busy[cx] - 0.35);
        mask[cx] = 0;
        full[cx] = -1;
        if (hash2(at ^ 0x51f3, bx, cy) >= active * Math.max(0.04, crowd) * (1 + 0.5 * m.fast(cy))) continue;
        const h0 = hash2(at ^ 0x2b79, bx, cy);
        channel[cx] = h0 < 0.2 ? 0 : h0 < 0.3 ? 1 : h0 < 0.55 ? 2 : 3;
        const h1 = hash2(at ^ 0x7f4a, bx * 3, cy * 5 + 1),
          h2 = hash2(at ^ 0x1c9d, bx * 3, cy * 5 + 2);
        if (amount <= 25) mask[cx] = 1 << (4 + (Math.floor(h1 * 4) & 3));
        else if (amount <= 55) {
          const bit = 3 + Math.floor(h1 * 5);
          mask[cx] = 1 << bit;
          if (h2 < (amount - 25) / 30) mask[cx] |= 1 << ((bit + 1 + Math.floor(h2 * 7)) & 7);
        } else if (amount <= 80) mask[cx] = 24 + Math.floor(h1 * 0x9f);
        else {
          mask[cx] = 255;
          full[cx] = Math.floor(h1 * 255);
        }
      }
    }
    const ty = Math.floor(y / thread);
    for (let x = 0; x < w; x++) {
      const cx = colOf[x];
      const i = (y * w + x) * 4;
      const or = s[i],
        og = s[i + 1],
        ob = s[i + 2];
      let r = or,
        g = og,
        b = ob;
      const tx = Math.floor(x / thread);
      const pg = page[cx];
      if (pg >= 0) {
        const q = pages[pg];
        const j = (y * w + Math.min(w - 1, Math.max(0, x + q.slip))) * 4;
        r = s[j];
        g = s[j + 1];
        b = s[j + 2];
        const weave = ((tx ^ ty) & 15) << 3;
        if (q.kind === 0) {
          r = (r << 1) & 255;
          g = (g ^ weave) & 255;
          b = (b << 1) & 255;
        } else if (q.kind === 1) {
          const t = r;
          r = b ^ (q.key & 96);
          b = g;
          g = t >> 1;
        } else if (q.kind === 2) {
          r ^= weave;
          g = g & 0xe0;
          b ^= q.key & 0xf0;
        } else {
          const t = (r + g + b) / 3;
          r = (t * 3) & 255;
          g = (t * 2) & 255;
          b = ((t * 4) & 255) | 48;
        }
      }
      const bits = mask[cx];
      if (bits > 0) {
        const c = channel[cx];
        const v = full[cx] >= 0 ? full[cx] ^ ((tx & ty & 7) << 4) : -1;
        const cut = bits ^ (((tx ^ ty) & 3) << 4);
        if (c === 0 || c === 3) r = v >= 0 ? v : r ^ cut;
        if (c === 1) g = v >= 0 ? v : g ^ cut;
        if (c === 2 || c === 3) b = v >= 0 ? v : b ^ cut;
      }
      if (pg < 0 && bits === 0) {
        d[i] = or;
        d[i + 1] = og;
        d[i + 2] = ob;
        d[i + 3] = s[i + 3];
        continue;
      }
      // Readability guard: clipped or strongly shifted cells are pulled toward the original.
      const was = 0.299 * or + 0.587 * og + 0.114 * ob;
      const now = 0.299 * r + 0.587 * g + 0.114 * b;
      const wild = ease((Math.abs(now - was) - 34) / 90);
      const pull = Math.min(1, balance * (0.32 * balance + 0.72 * wild));
      d[i] = r + (or - r) * pull;
      d[i + 1] = g + (og - g) * pull;
      d[i + 2] = b + (ob - b) * pull;
      d[i + 3] = s[i + 3];
    }
  }
  return out;
};

/** Length of a tail in pixels. */
export const trailLength = (p: Params, ctx: Ctx, m: Motion): number =>
  p.length * ctx.scale * ctx.g * m.scale * Math.max(0, 1 + 0.6 * m.wave() + 0.3 * m.fast());

/** Pixels brighter than this leave tails. It follows the picture, so that dark ones have tails too. */
export const trailThreshold = (src: Img, p: Params, m: Motion): number =>
  brightnessAt(src, 0.25 + 0.75 * (p.threshold / 255) ** 1.5) + 30 * m.fast();

interface Smear {
  /** Tails run down instead of to the right. */
  down?: boolean;
  /** Tail length of a line, in shares of the set length. */
  reach: (line: number, seed: number) => number;
  /** What is left of a piece (0..1), given the strength of the tail there and a random number. */
  left: (power: number, chance: number) => number;
  /** How far pieces are thrown aside, in pieces, given the strength of the tail. */
  throwBy?: (power: number, chance: number) => number;
}

/** Tails of the classic kind, but laid out in square pieces that can be missing or thrown aside. */
const smear =
  (kind: Smear): EffectFn =>
  (src, p, ctx) => {
    const { width: w, height: h, data: s } = src;
    const out = cloneImg(src);
    const m = motion(ctx.anim);
    const size = Math.max(1, 4 * ctx.scale);
    const len = trailLength(p, ctx, m) / size;
    if (len * size <= 0.5) return out;
    const d = out.data;
    const g = cells(src, size);
    const thr = trailThreshold(src, p, m);
    const phase = m.travel(Math.PI * 2, 3);
    const k = (Math.PI * 2) / Math.max(4, len * 0.6);
    const lines = kind.down ? g.cols : g.rows,
      steps = kind.down ? g.rows : g.cols;
    const tail = new Float32Array(g.cols * g.rows * 3);
    for (let line = 0; line < lines; line++) {
      const reach = len * kind.reach(line, ctx.seed);
      if (reach <= 0) continue;
      const decay = Math.exp(-1 / reach);
      let r = 0,
        gr = 0,
        b = 0;
      for (let n = 0; n < steps; n++) {
        const c = kind.down ? n * g.cols + line : line * g.cols + n;
        const sr = g.c[c * 4],
          sg = g.c[c * 4 + 1],
          sb = g.c[c * 4 + 2];
        r *= decay;
        gr *= decay;
        b *= decay;
        if (g.c[c * 4 + 3] >= 0 && 0.299 * sr + 0.587 * sg + 0.114 * sb >= thr) {
          r = Math.max(r, sr);
          gr = Math.max(gr, sg);
          b = Math.max(b, sb);
        }
        // Brightness pulses run along the tail.
        const gain = phase === 0 ? 1 : 1 - 0.25 * m.amount * Math.abs(Math.sin(n * k - phase) - Math.sin(n * k));
        tail[c * 3] = r * gain;
        tail[c * 3 + 1] = gr * gain;
        tail[c * 3 + 2] = b * gain;
      }
    }
    const show = new Float32Array(tail.length);
    for (let cy = 0; cy < g.rows; cy++) {
      for (let cx = 0; cx < g.cols; cx++) {
        const c = cy * g.cols + cx;
        const at = ctx.seed + (m.amount > 0 ? m.state(hash2(ctx.seed + 600, cx, cy), hash2(ctx.seed + 601, cx, cy)) : 0) * 7919;
        let from = c;
        if (kind.throwBy) {
          const here = Math.max(tail[c * 3], tail[c * 3 + 1], tail[c * 3 + 2]) / 255;
          from = Math.min(g.rows - 1, Math.max(0, cy - Math.round(kind.throwBy(here, hash2(at + 602, cx, cy))))) * g.cols + cx;
        }
        const power = Math.max(tail[from * 3], tail[from * 3 + 1], tail[from * 3 + 2]) / 255;
        const q = kind.left(power, hash2(at + 603, cx, cy));
        for (let e = 0; e < 3; e++) show[c * 3 + e] = tail[from * 3 + e] * q;
      }
    }
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4,
          c = (g.ys[y] * g.cols + g.xs[x]) * 3;
        d[i] = Math.max(s[i], show[c]);
        d[i + 1] = Math.max(s[i + 1], show[c + 1]);
        d[i + 2] = Math.max(s[i + 2], show[c + 2]);
        // Animated tails may leave the silhouette of a transparent picture.
        if (ctx.anim) d[i + 3] = Math.max(s[i + 3], show[c], show[c + 1], show[c + 2]);
      }
    }
    return out;
  };

/** Dashes: the weaker the tail, the more of its pieces are missing. */
export const trailsDashes = smear({
  reach: (line, seed) => 0.7 + 1.6 * hash2(seed + 610, line, 1),
  left: (power, chance) => (chance < power * 1.25 - 0.12 ? 1 : 0),
});

/** Missing lines: only some lines leave tails, but long ones. */
export const trailsRows = smear({
  reach: (line, seed) => (hash2(seed + 611, line, 1) < 0.42 ? 0.8 + 4 * hash2(seed + 611, line, 2) ** 2 : 0),
  left: () => 1,
});

/** Crumbs: the tail falls apart, and its pieces scatter up and down. */
export const trailsCrumble = smear({
  reach: (line, seed) => 1.3 + 0.9 * hash2(seed + 612, line, 1),
  left: (power, chance) => (chance < 0.2 + power * 0.75 ? 0.75 + 0.25 * chance : 0),
  throwBy: (power, chance) => (chance - 0.5) * 26 * (1 - power) ** 1.2,
});

/** Falling down: tails drip from bright places and break into drops. */
export const trailsDown = smear({
  down: true,
  reach: (line, seed) => 0.25 + 3 * hash2(seed + 613, line, 1) ** 2.5,
  left: (power, chance) => (chance < power * 1.6 - 0.05 ? 1 : 0),
});
