import { buildQuantTable, dct8x8, idct8x8, JPEG_CHROMA_QUANT, JPEG_LUMA_QUANT } from '../engine/dct';
import { clampByte } from '../engine/glitchRng';
import { motion } from './anim';
import { at, ease, look } from './kit';
import type { EffectFn } from './types';
import { createImg, num } from './util';

/**
 * DCT Blocks — the picture woven out of cosine waves, the way JPEG stores it.
 * Each block is reduced to 8×8 YCbCr samples, transformed with the real 8×8 DCT-II and
 * quantised with the JPEG tables scaled by `quality`. The waves that survive are
 * played louder, calm areas use blocks twice as large, and block seams catch light.
 */
export const dctBlocks: EffectFn = (src, p, ctx) => {
  const { width: w, height: h, data: s } = src;
  const out = createImg(w, h);
  const d = out.data;

  const quality = num(p.quality, 20, 1, 100);
  const blockParam = num(p.block, 16, 8, 64);
  const mix = num(p.mix, 100, 0, 100) / 100;

  const m = motion(ctx.anim);
  const block = Math.max(2, blockParam * ctx.scale * m.scale);
  // Blocks come in groups of 2×2; a calm group is drawn as one large block.
  const group = block * 2;
  const ox = m.travel(group, 3),
    oy = m.travel(group, 1.5);
  const l = look(src);
  const calm = 0.2 + 0.22 * Math.min(1, l.spread * 4);

  const tables = new Map<number, [ReturnType<typeof buildQuantTable>, ReturnType<typeof buildQuantTable>]>();
  const tablesFor = (q: number) => {
    let t = tables.get(q);
    if (!t) {
      t = [buildQuantTable(JPEG_LUMA_QUANT, q), buildQuantTable(JPEG_CHROMA_QUANT, q)];
      tables.set(q, t);
    }
    return t;
  };

  // Scratch buffers reused for every block.
  const sy = new Float32Array(64);
  const scb = new Float32Array(64);
  const scr = new Float32Array(64);
  const fy = new Float32Array(64);
  const fcb = new Float32Array(64);
  const fcr = new Float32Array(64);
  const ry = new Float32Array(64);
  const rcb = new Float32Array(64);
  const rcr = new Float32Array(64);
  const outR = new Float32Array(64);
  const outG = new Float32Array(64);
  const outB = new Float32Array(64);

  const draw = (bx: number, by: number, ex: number, ey: number, large: boolean) => {
    if (ex <= bx || ey <= by) return;
    const bw = ex - bx;
    const bh = ey - by;

    // A wave of compression travels diagonally across the blocks.
    const way = ((bx + ex + by + ey) / Math.max(w, h)) * Math.PI * 3;
    const swing = 45 * m.wave(-way) + 20 * m.fast(way);
    const own = m.amount > 0 ? Math.min(100, Math.max(1, Math.round(quality + swing))) : quality;
    // Large blocks are stored more roughly.
    const q = Math.max(1, Math.round(own * (large ? 0.6 : 1)));
    const rough = 1 - own / 100;
    const loud = 1 + 0.95 * rough,
      vivid = 1 + 0.55 * rough;
    const [qY, qC] = tablesFor(q);

    // 1. Downsample the block to 8×8 average samples in YCbCr.
    for (let gy = 0; gy < 8; gy++) {
      const y0 = by + Math.floor((gy * bh) / 8);
      const y1 = Math.max(y0 + 1, by + Math.floor(((gy + 1) * bh) / 8));
      const cy1 = y1 > ey ? ey : y1;
      for (let gx = 0; gx < 8; gx++) {
        const x0 = bx + Math.floor((gx * bw) / 8);
        const x1 = Math.max(x0 + 1, bx + Math.floor(((gx + 1) * bw) / 8));
        const cx1 = x1 > ex ? ex : x1;
        let r = 0,
          g = 0,
          b = 0,
          n = 0;
        for (let y = y0; y < cy1; y++) {
          for (let x = x0; x < cx1; x++) {
            const i = (y * w + x) * 4;
            r += s[i];
            g += s[i + 1];
            b += s[i + 2];
            n++;
          }
        }
        if (n > 0) {
          r /= n;
          g /= n;
          b /= n;
        }
        const idx = gy * 8 + gx;
        sy[idx] = 0.299 * r + 0.587 * g + 0.114 * b;
        scb[idx] = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
        scr[idx] = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
      }
    }

    // 2. Forward DCT, quantise, inverse DCT.
    dct8x8(sy, fy);
    dct8x8(scb, fcb);
    dct8x8(scr, fcr);
    for (let k = 0; k < 64; k++) {
      fy[k] = Math.round(fy[k] / qY[k]) * qY[k];
      // The average colour of a block is stored finely, or grey turns green and pink.
      const c = k === 0 ? Math.max(1, qC[0] * 0.25) : qC[k];
      fcb[k] = Math.round(fcb[k] / c) * c;
      fcr[k] = Math.round(fcr[k] / c) * c;
      if (k > 0) {
        // The slowest waves carry the shapes and stay as they are.
        fy[k] *= k === 1 || k === 8 ? 1 + 0.35 * rough : loud;
      }
    }
    idct8x8(fy, ry);
    idct8x8(fcb, rcb);
    idct8x8(fcr, rcr);

    // 3. Convert reconstructed samples to RGB floats.
    for (let k = 0; k < 64; k++) {
      const yv = ry[k];
      const cb = (rcb[k] - 128) * vivid;
      const cr = (rcr[k] - 128) * vivid;
      outR[k] = yv + 1.402 * cr;
      outG[k] = yv - 0.344136 * cb - 0.714136 * cr;
      outB[k] = yv + 1.772 * cb;
    }

    // 4. Bilinearly upsample the 8×8 reconstruction over the block.
    const edgeLight = 0.14 * rough * ease((Math.min(bw, bh) - 4) / 8);
    for (let y = by; y < ey; y++) {
      const gy = ((y - by + 0.5) / bh) * 8 - 0.5;
      const gy0 = Math.max(0, Math.min(7, Math.floor(gy)));
      const gy1 = Math.min(7, gy0 + 1);
      const fy0 = gy < 0 ? 0 : gy > 7 ? 1 : gy - gy0;
      for (let x = bx; x < ex; x++) {
        const gx = ((x - bx + 0.5) / bw) * 8 - 0.5;
        const gx0 = Math.max(0, Math.min(7, Math.floor(gx)));
        const gx1 = Math.min(7, gx0 + 1);
        const fx = gx < 0 ? 0 : gx > 7 ? 1 : gx - gx0;
        const i00 = gy0 * 8 + gx0;
        const i10 = gy0 * 8 + gx1;
        const i01 = gy1 * 8 + gx0;
        const i11 = gy1 * 8 + gx1;
        const w00 = (1 - fx) * (1 - fy0);
        const w10 = fx * (1 - fy0);
        const w01 = (1 - fx) * fy0;
        const w11 = fx * fy0;
        const r = outR[i00] * w00 + outR[i10] * w10 + outR[i01] * w01 + outR[i11] * w11;
        const g = outG[i00] * w00 + outG[i10] * w10 + outG[i01] * w01 + outG[i11] * w11;
        const b = outB[i00] * w00 + outB[i10] * w10 + outB[i01] * w01 + outB[i11] * w11;
        const i = (y * w + x) * 4;
        const seam = x === bx || y === by ? edgeLight * 0.5 : x === ex - 1 || y === ey - 1 ? -edgeLight * 0.5 : 0;
        const z = 1 + seam;
        d[i] = clampByte(s[i] + (r * z - s[i]) * mix);
        d[i + 1] = clampByte(s[i + 1] + (g * z - s[i + 1]) * mix);
        d[i + 2] = clampByte(s[i + 2] + (b * z - s[i + 2]) * mix);
        d[i + 3] = s[i + 3];
      }
    }
  };

  const cut = (v: number, n: number) => Math.min(n, Math.max(0, Math.round(v)));
  for (let y = oy > 0 ? oy - group : 0; y < h; y += group) {
    const y0 = cut(y, h),
      y1 = cut(y + block, h),
      y2 = cut(y + group, h);
    for (let x = ox > 0 ? ox - group : 0; x < w; x += group) {
      const x0 = cut(x, w),
        x1 = cut(x + block, w),
        x2 = cut(x + group, w);
      if (at(l.busy, (x + block) / w, (y + block) / h) < calm) {
        draw(x0, y0, x2, y2, true);
        continue;
      }
      draw(x0, y0, x1, y1, false);
      draw(x1, y0, x2, y1, false);
      draw(x0, y1, x1, y2, false);
      draw(x1, y1, x2, y2, false);
    }
  }
  return out;
};
