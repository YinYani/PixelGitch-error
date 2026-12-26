import { decodeJpeg, encodeJpeg, mutateDqtTables, parseJpeg, spliceMcuSegment, splitRestartSegments } from '../engine/jpeg';
import { computeReadabilityMetrics, getCorruptionConfig, precomputeOrigMetrics, thumb64 } from '../engine/jpegMetrics';
import { createRng } from '../engine/glitchRng';
import { hash2 } from '../engine/prng';
import { motion, type Motion } from './anim';
import type { Ctx, EffectFn, Img, Params } from './types';
import { cloneImg, createImg, num } from './util';

/**
 * Robust canonical thumbnail for entropy glitching. Real JPEG entropy data is
 * extremely sensitive to small input differences (one coefficient changes the
 * whole downstream bitstream), so the transformation is derived at a fixed
 * area-averaged, posterised resolution. Preview and full-size exports then
 * share the exact same entropy corruption pattern (resolution independence).
 */
const JPEG_THUMB_SIDE = 192;
const JPEG_POSTERIZE_LEVELS = 6;
/** Damages tried in every part of the picture; the more readable one stays. */
const TRIALS = 2;

/** Small separable box blur to remove sub-pixel sampling noise between resolutions. */
function smoothThumb(img: Img): Img {
  const { width: w, height: h, data: s } = img;
  const tmp = new Float32Array(w * h * 3);
  const out = createImg(w, h);
  const d = out.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 3; c++) {
        const xm = x > 0 ? x - 1 : 0;
        const xp = x < w - 1 ? x + 1 : w - 1;
        tmp[(y * w + x) * 3 + c] = (s[(y * w + xm) * 4 + c] + s[(y * w + x) * 4 + c] * 2 + s[(y * w + xp) * 4 + c]) * 0.25;
      }
    }
  }
  for (let y = 0; y < h; y++) {
    const ym = y > 0 ? y - 1 : 0;
    const yp = y < h - 1 ? y + 1 : h - 1;
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) {
        d[o + c] = (tmp[(ym * w + x) * 3 + c] + tmp[(y * w + x) * 3 + c] * 2 + tmp[(yp * w + x) * 3 + c]) * 0.25;
      }
      d[o + 3] = s[o + 3];
    }
  }
  return out;
}

/** Canonical posterised thumbnail used as the entropy-corruption input. */
function jpegThumbnail(src: Img, side = JPEG_THUMB_SIDE): Img {
  const long = Math.max(src.width, src.height);
  const k = Math.min(1, side / Math.max(1, long));
  const tw = Math.max(1, Math.round(src.width * k));
  const th = Math.max(1, Math.round(src.height * k));
  const averaged = areaResample(src, tw, th);
  const canonical = smoothThumb(averaged);
  const step = 255 / (JPEG_POSTERIZE_LEVELS - 1);
  for (let i = 0; i < canonical.data.length; i += 4) {
    canonical.data[i] = Math.round(canonical.data[i] / step) * step;
    canonical.data[i + 1] = Math.round(canonical.data[i + 1] / step) * step;
    canonical.data[i + 2] = Math.round(canonical.data[i + 2] / step) * step;
  }
  return canonical;
}
/** Box-area resample: separable area averaging (no aliasing, resolution-fair). */
function areaResample(src: Img, dw: number, dh: number): Img {
  const sw = src.width;
  const sh = src.height;
  const s = src.data;
  // Horizontal pass: sw -> dw, keeping source height.
  const tmp = new Float64Array(dw * sh * 4);
  const sx = sw / dw;
  for (let y = 0; y < sh; y++) {
    const row = y * sw;
    for (let x = 0; x < dw; x++) {
      const a = x * sx;
      const b = (x + 1) * sx;
      const x0 = Math.max(0, Math.floor(a));
      const x1 = Math.min(sw, Math.ceil(b));
      let r = 0;
      let g = 0;
      let bl = 0;
      let al = 0;
      let wsum = 0;
      for (let xx = x0; xx < x1; xx++) {
        const wt = Math.min(xx + 1, b) - Math.max(xx, a);
        if (wt <= 0) continue;
        const i = (row + xx) * 4;
        r += s[i] * wt;
        g += s[i + 1] * wt;
        bl += s[i + 2] * wt;
        al += s[i + 3] * wt;
        wsum += wt;
      }
      const o = (y * dw + x) * 4;
      if (wsum > 0) {
        tmp[o] = r / wsum;
        tmp[o + 1] = g / wsum;
        tmp[o + 2] = bl / wsum;
        tmp[o + 3] = al / wsum;
      }
    }
  }
  // Vertical pass: sh -> dh.
  const out = createImg(dw, dh);
  const d = out.data;
  const sy = sh / dh;
  for (let y = 0; y < dh; y++) {
    const a = y * sy;
    const b = (y + 1) * sy;
    const y0 = Math.max(0, Math.floor(a));
    const y1 = Math.min(sh, Math.ceil(b));
    for (let x = 0; x < dw; x++) {
      let r = 0;
      let g = 0;
      let bl = 0;
      let al = 0;
      let wsum = 0;
      for (let yy = y0; yy < y1; yy++) {
        const wt = Math.min(yy + 1, b) - Math.max(yy, a);
        if (wt <= 0) continue;
        const i = (yy * dw + x) * 4;
        r += tmp[i] * wt;
        g += tmp[i + 1] * wt;
        bl += tmp[i + 2] * wt;
        al += tmp[i + 3] * wt;
        wsum += wt;
      }
      const o = (y * dw + x) * 4;
      if (wsum > 0) {
        d[o] = r / wsum;
        d[o + 1] = g / wsum;
        d[o + 2] = bl / wsum;
        d[o + 3] = al / wsum;
      }
    }
  }
  return out;
}

/**
 * Carries the damage found in the small codec picture over to the full-size one, so the
 * picture keeps its detail. As in a real broken file, an error in one block shifts the
 * brightness, the colour and the position of all blocks after it until the
 * decoder recovers. `reach` makes every one of these errors smaller or larger.
 */
function spread(src: Img, clean: Img, bad: Img, force: number, reach: number, ctx: Ctx, m: Motion): Img {
  const { width: w, height: h, data: s } = src;
  const out = createImg(w, h);
  const d = out.data;
  const tw = clean.width,
    th = clean.height;
  const cols = Math.ceil(tw / 8),
    rows = Math.ceil(th / 8);
  // Per block: mean error and how much of the block is broken.
  const mean = new Float32Array(cols * rows * 3),
    hurt = new Float32Array(cols * rows),
    n = new Float32Array(cols * rows);
  for (let y = 0; y < th; y++) {
    for (let x = 0; x < tw; x++) {
      const i = (y * tw + x) * 4,
        k = (y >> 3) * cols + (x >> 3);
      let e = 0;
      for (let c = 0; c < 3; c++) {
        const v = bad.data[i + c] - clean.data[i + c];
        mean[k * 3 + c] += v;
        e += Math.abs(v);
      }
      hurt[k] += e;
      n[k]++;
    }
  }
  const drift = new Float32Array(cols * rows * 3),
    slip = new Float32Array(cols * rows),
    smear = new Int16Array(cols * rows).fill(-1);
  for (let by = 0; by < rows; by++) {
    let r = 0,
      g = 0,
      b = 0,
      shift = 0,
      from = -1,
      left = 0;
    for (let bx = 0; bx < cols; bx++) {
      const k = by * cols + bx;
      hurt[k] = Math.min(1, hurt[k] / Math.max(1, n[k]) / 60);
      for (let c = 0; c < 3; c++) mean[k * 3 + c] /= Math.max(1, n[k]);
      const luck = hash2(ctx.seed + 200, bx, by);
      // Besides the blocks the codec has broken, small slips happen on their own.
      const born = hurt[k] > 0.25 ? 1 : luck < 0.05 * force ? 0.6 : 0;
      if (born > 0) {
        const a = hash2(ctx.seed + 201, bx, by) - 0.5,
          z = hash2(ctx.seed + 202, bx, by) - 0.5;
        const y = (mean[k * 3] + mean[k * 3 + 1] + mean[k * 3 + 2]) / 3;
        r = Math.max(-80, Math.min(80, (mean[k * 3] - y) * 0.7 + 150 * a * force + y * 0.22)) * born;
        g = Math.max(-60, Math.min(60, (mean[k * 3 + 1] - y) * 0.7 - 95 * (a + z) * force + y * 0.22)) * born;
        b = Math.max(-80, Math.min(80, (mean[k * 3 + 2] - y) * 0.7 + 165 * z * force + y * 0.22)) * born;
        shift = Math.round((hash2(ctx.seed + 203, bx, by) - 0.5) * 9 * (0.4 + force)) * born;
        if (hash2(ctx.seed + 204, bx, by) < 0.3 + 0.3 * force) {
          from = bx;
          left = 2 + Math.floor(hash2(ctx.seed + 205, bx, by) * 9 * (0.5 + force));
        }
      } else {
        r *= 0.93;
        g *= 0.93;
        b *= 0.93;
        if (luck > 0.94) {
          r = g = b = shift = 0;
        }
      }
      drift[k * 3] = r;
      drift[k * 3 + 1] = g;
      drift[k * 3 + 2] = b;
      slip[k] = shift;
      smear[k] = left > 0 ? from : -1;
      if (left > 0) left--;
    }
  }
  const kx = tw / w,
    ky = th / h;
  const side = 8 / kx;
  for (let y = 0; y < h; y++) {
    const ty = Math.min(th - 1, (y + 0.5) * ky);
    const by = Math.min(rows - 1, Math.floor(ty / 8));
    const line = Math.floor(ty) * tw;
    for (let x = 0; x < w; x++) {
      const tx = Math.min(tw - 1, (x + 0.5) * kx);
      const bx = Math.min(cols - 1, Math.floor(tx / 8));
      const k = by * cols + bx;
      // Shifted blocks show a neighbour; stuck ones repeat the column where it broke.
      let sx = x + slip[k] * reach * side * 0.5 * m.scale;
      if (smear[k] >= 0) sx = smear[k] * side + (x - bx * side) * 0.12;
      const px = sx < 0 ? 0 : sx > w - 1 ? w - 1 : Math.round(sx);
      const j = (y * w + px) * 4,
        i = (y * w + x) * 4,
        t = (line + Math.floor(tx)) * 4;
      const e = hurt[k];
      for (let c = 0; c < 3; c++) {
        const raw = bad.data[t + c] - clean.data[t + c];
        d[i + c] = s[j + c] + (drift[k * 3 + c] + raw * (0.45 + 0.35 * e)) * reach;
      }
      d[i + 3] = s[i + 3];
    }
  }
  return out;
}

/**
 * JPEG Entropy Glitch — real baseline JPEG round-trip with byte-level entropy
 * corruption (datamosh / JPEG corruption), plus optional DQT table melting.
 *
 * The source pixels are encoded to an actual baseline JPEG stream by our pure-TS
 * encoder, entropy bytes are mutated deterministically in vertical bands while
 * preserving 0xFF marker invariants, and the damaged stream is decoded with a
 * tolerant Huffman decoder that resynchronises on invalid codes. A readability
 * search (using 64×64 metrics) tries several deterministic
 * candidates per band and picks the one with the best balance of bold chroma
 * drift, retained detail and limited clipping.
 */
export const jpegCorrupt: EffectFn = (src, p, ctx) => {
  const m = motion(ctx.anim);
  if (m.amount <= 0) return corruptFrame(src, p, ctx, m);
  return corruptStates(src, p, ctx, m);
};

const stateCache = new WeakMap<Img, { key: string; images: (Img | undefined)[] }>();

/**
 * Several real corruptions of the same picture, the damage breathing from state
 * to state. Each MCU of the codec moves through them at its own moments, so the
 * damage keeps changing in place instead of the whole frame being swapped.
 */
function corruptStates(src: Img, p: Params, ctx: Ctx, m: Motion): Img {
  const { width: w, height: h } = src;
  const states = 4 * Math.max(1, Math.round(ctx.anim!.freq));
  const key = `${JSON.stringify(p)}|${ctx.seed}|${m.scale}|${states}`;
  let entry = stateCache.get(src);
  if (!entry || entry.key !== key) {
    entry = { key, images: [] };
    stateCache.set(src, entry);
  }
  const corruption = num(p.corruption, 38, 0, 100);
  const image = (k: number) =>
    (entry.images[k] ??= corruptFrame(
      src,
      { ...p, corruption: Math.min(100, corruption * (1 + 0.4 * Math.sin((2 * Math.PI * k) / states))) },
      { ...ctx, seed: ctx.seed + k * 101 },
      m,
    ));
  const out = cloneImg(image(0));
  // One MCU (8 px of the codec thumbnail) as it appears on the picture.
  const mcu = Math.max(4, Math.round((8 * Math.max(w, h) * m.scale) / JPEG_THUMB_SIDE));
  for (let y0 = 0; y0 < h; y0 += mcu) {
    for (let x0 = 0; x0 < w; x0 += mcu) {
      const col = x0 / mcu;
      const row = y0 / mcu;
      // A few blocks take part at any amount above zero, so 1 is small but visible.
      const pick = Math.max(0, hash2(ctx.seed + 3, col, row) - 0.04) / 0.96;
      const k = m.state(pick, hash2(ctx.seed + 4, col, row));
      if (k === 0) continue;
      const from = image(k).data;
      const end = Math.min(w, x0 + mcu);
      for (let y = y0; y < Math.min(h, y0 + mcu); y++) {
        out.data.set(from.subarray((y * w + x0) * 4, (y * w + end) * 4), (y * w + x0) * 4);
      }
    }
  }
  return out;
}

function corruptFrame(src: Img, p: Params, ctx: Ctx, m: Motion): Img {
  const corruption = num(p.corruption, 38, 0, 100);
  const quality = num(p.quality, 78, 1, 100);
  const balance = num(p.balance, 50, 0, 100);
  const dqt = num(p.dqt, 0, 0, 100);
  if (corruption <= 0 && dqt <= 0) return cloneImg(src);

  try {
    const rng = createRng(`${ctx.seed}::jpegCorrupt`);
    const canonical = jpegThumbnail(src, Math.max(16, Math.round(JPEG_THUMB_SIDE / m.scale)));
    // Restart markers every MCU bound entropy corruption to single MCUs, so
    // tiny preview/export thumbnail differences stay local instead of
    // cascading through the whole scan.
    let buf = encodeJpeg(canonical, quality, 1);
    const clean = decodeJpeg(buf, { tolerant: true });
    const structure = parseJpeg(buf);
    if (structure.progressive || !structure.baseline) return cloneImg(src);

    if (dqt > 0) {
      buf = mutateDqtTables(buf, structure.quantTables, rng.fork('dqt'), Math.max(2, Math.round((dqt / 100) * 12) + 1));
    }

    const scan = structure.scans[0];
    const segs0 = splitRestartSegments(buf, scan.start, scan.end);
    const mcuCount = segs0.length;
    if (corruption > 0 && mcuCount > 1) {
      const K = Math.min(4 + Math.round(corruption / 9), mcuCount);
      const cfg = getCorruptionConfig(corruption);
      const origMetrics = precomputeOrigMetrics(thumb64(canonical));
      // Damaged entropy bytes per MCU: grows with corruption, from a small
      // splice that mostly shifts DC/AC magnitudes to full random MCU payloads.
      // Which damage reads better changes with every frame of a video, so there the first one stays.
      const trials = ctx.steady ? 1 : TRIALS;
      const segLen = Math.max(2, Math.min(64, Math.round(2 + (corruption / 100) * 20)));
      let current = buf;

      for (let z = 0; z < K; z++) {
        const zs = Math.floor((z * mcuCount) / K);
        const ze = Math.max(zs + 1, Math.floor(((z + 1) * mcuCount) / K));
        if (ze > mcuCount) break;
        const startRow = Math.floor((z / K) * 64);
        let bestBuf: Uint8Array | null = null;
        let bestCost = Infinity;
        for (let trial = 0; trial < trials; trial++) {
          const trialRng = rng.fork(`z${z}-t${trial}`);
          // Zone band -> deterministic MCU; replacement payload comes purely
          // from the RNG so the damaged MCU decodes identically at any source
          // resolution (clean MCUs keep the near-identical canonical image).
          const target = zs + trialRng.int(0, ze - zs - 1);
          const payload = new Uint8Array(segLen);
          for (let i = 0; i < segLen; i++) payload[i] = trialRng.int(0, 254);
          const cand = spliceMcuSegment(current, target, payload);
          let decoded;
          try {
            decoded = decodeJpeg(cand, { tolerant: true });
          } catch {
            continue;
          }
          const metrics = computeReadabilityMetrics(
            thumb64({ width: decoded.width, height: decoded.height, data: decoded.data }),
            origMetrics,
            cfg,
            startRow,
          );
          if (metrics.cost < bestCost) {
            bestCost = metrics.cost;
            bestBuf = cand;
          }
          if (metrics.cost < cfg.earlyThreshold) break;
        }
        if (bestBuf) current = bestBuf;
      }
      buf = current;
    }

    const decoded = decodeJpeg(buf, { tolerant: true });
    const glitched: Img = { width: decoded.width, height: decoded.height, data: decoded.data };
    const reach = 1.6 - (1.2 * balance) / 100;
    return spread(src, clean, glitched, corruption / 100, reach, ctx, m);
  } catch {
    // Any unsupported/corrupt case falls back to the untouched image.
    return cloneImg(src);
  }
}
