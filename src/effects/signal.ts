import { clampByte, createNoise1D, createNoise2D, createRng } from '../engine/glitchRng';
import { hash2 } from '../engine/prng';
import { motion } from './anim';
import { bitColour, bitFalling, bitHoles, bitLines, bitPages } from './dropout';
import type { EffectFn } from './types';
import { cloneImg, createImg, num, pickVariant } from './util';

/**
 * MCU Glitch — pixel-domain algorithmic glitch synthesizer.
 *
 * The reference algorithm simulates a baseline JPEG scan: 8×16 MCU stripes,
 * deterministic 1D/2D/colour-driven drift fields, horizontal bit-stream shifts,
 * chroma phase inversion and 8×8 coefficient quantisation. Here the exact same
 * event/geometry math is applied to arbitrary RGBA pixels. All coordinates are
 * expressed in a virtual 1000 px long-side space, so preview and export match.
 */
export const mcuGlitch: EffectFn = (src, p, ctx) => {
  const { width: w, height: h, data: s } = src;
  const out = createImg(w, h);
  const d = out.data;

  const amount = num(p.amount, 45, 0, 100);
  const drift = num(p.drift, 50, 0, 100);
  const mode = Math.round(num(p.mode, 0, 0, 3));
  const quality = num(p.quality, 72, 1, 100);
  if (amount <= 0) return cloneImg(src);

  const m = motion(ctx.anim);
  const scale = Math.max(1e-6, ctx.scale * m.scale);
  // Glitch bands scroll down; the noise driving the drift sweeps back and forth.
  const scroll = m.travel(h / scale, 2);
  const sweep = 2.5 * m.wave();
  const Wv = w / scale;
  const Hv = h / scale;

  const mcuW = 8;
  const mcuH = 16;
  const totalMcuRows = Math.max(1, Math.ceil(Hv / mcuH));

  const rng = createRng(`${ctx.seed}::mcuGlitch`);
  const bandRng = rng.fork('bands');
  const intensity = 3 + (amount / 100) * 20;
  // Weak damage is also smaller, not only rarer.
  const force = Math.sqrt(amount / 45);
  const maxDrift = (10 + (drift / 100) * 120) * force;
  const driftScale = maxDrift / 70;

  const isNoise1D = mode === 0;
  const isNoise2D = mode === 1;
  const isColorNoise = mode === 2;
  const isAnyNoise = isNoise1D || isNoise2D || isColorNoise;

  const eventCount = isAnyNoise
    ? Math.max(4, Math.min(totalMcuRows, Math.round(intensity * 1.8)))
    : Math.max(3, Math.min(totalMcuRows, Math.round(intensity * 1.45)));

  const eventRows = [0];
  for (let e = 1; e < eventCount; e++) {
    eventRows.push(bandRng.int(1, Math.max(1, totalMcuRows - 1)));
  }
  eventRows.sort((a, b) => a - b);
  const uniqueRows = [...new Set(eventRows)];

  const noise1D = isAnyNoise ? createNoise1D(`${rng.seed}::driftNoise1D`) : null;
  const noise2D = isNoise2D ? createNoise2D(`${rng.seed}::driftNoise2D`) : null;
  const mult = 1;
  const noiseFreq = 0.045 * mult;
  const coordFreq = 0.015 * mult;

  interface MuEvent {
    mcuRow: number;
    startX: number;
    dY: number;
    dCb: number;
    dCr: number;
    xShift: number;
    invertChroma: boolean;
  }
  const events: MuEvent[] = [];

  let curDy = 0;
  let curDcb = 0;
  let curDcr = 0;
  let curShift = 0;

  if (!isAnyNoise) {
    curDy = bandRng.range(-28, 28) * driftScale;
    curDcb = bandRng.range(-55, 55) * driftScale;
    curDcr = bandRng.range(-55, 55) * driftScale;
    curShift = Math.round(bandRng.int(-4, 4) * force) * mcuW;
  }

  const colsMcu = Math.max(1, Math.floor(Wv / mcuW));

  for (let i = 0; i < uniqueRows.length; i++) {
    const row = uniqueRows[i];
    let invertChroma: boolean;

    if (isAnyNoise && noise1D) {
      const t = row * noiseFreq + sweep;
      const nShift = noise1D(t);
      const nDy = noise1D(t + 43.17);
      const nDcb = noise1D(t + 119.82);
      const nDcr = noise1D(t + 281.41);

      curShift = Math.round((nShift * (maxDrift * 1.6)) / mcuW) * mcuW;
      curDy = Math.max(-85, Math.min(85, nDy * maxDrift * 0.85));
      curDcb = Math.max(-125, Math.min(125, nDcb * maxDrift * 1.35));
      curDcr = Math.max(-125, Math.min(125, nDcr * maxDrift * 1.35));
      invertChroma = noise1D(t + 490.5) > 0.58;
    } else {
      if (i > 0) {
        curDy = Math.max(-75, Math.min(75, curDy + bandRng.range(-38, 38) * driftScale));
        curDcb = Math.max(-115, Math.min(115, curDcb + bandRng.range(-75, 75) * driftScale));
        curDcr = Math.max(-115, Math.min(115, curDcr + bandRng.range(-75, 75) * driftScale));
        if (bandRng.next() < 0.7) {
          curShift = (curShift + Math.round(bandRng.int(-14, 14) * force) * mcuW) % Math.max(mcuW, Wv);
        }
      }
      invertChroma = bandRng.next() < 0.14 * Math.min(1.5, driftScale);
    }

    const jumpShift = isAnyNoise ? 0 : Math.round(5 * m.wave(i * 1.7) + 3 * m.fast(i)) * mcuW;
    const jumpDy = isAnyNoise ? 0 : 40 * m.fast(i * 2.3) * driftScale;

    const startX =
      i === 0
        ? 0
        : isAnyNoise
          ? Math.abs(curShift) % 2 === 0
            ? 0
            : bandRng.int(0, colsMcu - 1) * mcuW
          : bandRng.int(0, colsMcu - 1) * mcuW;

    events.push({
      mcuRow: row,
      startX,
      dY: curDy + jumpDy,
      dCb: curDcb + jumpDy,
      dCr: curDcr - jumpDy,
      xShift: curShift + jumpShift,
      invertChroma,
    });
  }

  const quantStep = Math.max(1, Math.round((100 - quality) * 0.42));
  let evIdx = 0;
  let prevState = events[0];
  let currState = events[0];
  let lastRow = 0;

  for (let y = 0; y < h; y++) {
    const yv = (y + 0.5) / scale;
    let bandY = yv - scroll;
    if (scroll !== 0 && bandY < 0) bandY += h / scale;
    const mcuRow = Math.floor(bandY / mcuH);
    if (mcuRow < lastRow) {
      evIdx = 0;
      prevState = currState = events[0];
    }
    lastRow = mcuRow;
    while (evIdx + 1 < events.length && events[evIdx + 1].mcuRow <= mcuRow) {
      prevState = events[evIdx];
      evIdx++;
      currState = events[evIdx];
    }

    const isTransitionRow = currState.mcuRow === mcuRow && currState.startX > 0;
    const blockY = quantStep > 8 ? Math.floor(yv / 8) * 8 : yv;
    const rowOff = y * w * 4;

    for (let x = 0; x < w; x++) {
      const xv = (x + 0.5) / scale;
      const st = isTransitionRow && xv < currState.startX ? prevState : currState;

      let localShift = 0;
      let localDy = 0;
      let localDcb = 0;
      let localDcr = 0;

      if (isNoise2D && noise2D) {
        const nx = xv * coordFreq + 1.2 * m.wave();
        const ny = yv * coordFreq + 2 * m.pulse();
        const n2d = noise2D(nx, ny);
        localShift = Math.round(n2d * maxDrift * 0.7);
        localDy = noise2D(nx + 33.1, ny + 17.5) * (maxDrift * 0.45);
        localDcb = noise2D(nx + 71.3, ny + 59.8) * (maxDrift * 0.85);
        localDcr = noise2D(nx + 117.9, ny + 91.2) * (maxDrift * 0.85);
      } else if (isColorNoise && noise1D) {
        const i = rowOff + x * 4;
        const ur = s[i];
        const ug = s[i + 1];
        const ub = s[i + 2];
        const lum = (0.299 * ur + 0.587 * ug + 0.114 * ub) / 255;
        const chroma = (ub - ur) / 255;
        const colVal = noise1D((lum * 7.5 + chroma * 4.5) * mult + sweep);
        localShift = Math.round(colVal * maxDrift * (0.25 + 0.75 * lum));
        localDy = (lum - 0.5) * maxDrift * 0.75;
        localDcb = chroma * maxDrift * 1.5;
        localDcr = (ug / 255 - 0.5) * maxDrift * 1.5;
      }

      // Wrap X horizontally in virtual space (MCU bit-stream shift).
      const sway = m.amount > 0 ? Math.round(2 * m.wave(mcuRow * 0.9) + 1.5 * m.fast(mcuRow * 2.1)) * mcuW : 0;
      let sxv = (xv + st.xShift + localShift + sway) % Wv;
      if (sxv < 0) sxv += Wv;

      const qx = quantStep > 4 ? Math.floor(sxv / 4) * 4 : sxv;
      const qy = quantStep > 8 ? blockY : yv;

      const srcX = Math.max(0, Math.min(w - 1, Math.floor(qx * scale)));
      const srcY = Math.max(0, Math.min(h - 1, Math.floor(qy * scale)));
      const srcOff = (srcY * w + srcX) * 4;

      // Inline YCbCr conversion (no per-pixel arrays) keeps the reference formulas exact.
      let Y = 0.299 * s[srcOff] + 0.587 * s[srcOff + 1] + 0.114 * s[srcOff + 2];
      let Cb = 128 - 0.168736 * s[srcOff] - 0.331264 * s[srcOff + 1] + 0.5 * s[srcOff + 2];
      let Cr = 128 + 0.5 * s[srcOff] - 0.418688 * s[srcOff + 1] - 0.081312 * s[srcOff + 2];

      if (st.invertChroma) {
        Cb = 255 - Cb;
        Cr = 255 - Cr;
      }

      Y += st.dY + localDy;
      Cb += st.dCb + localDcb;
      Cr += st.dCr + localDcr;

      if (quantStep > 1) {
        const blockHash = ((Math.floor(xv / 8) * 37 + Math.floor(yv / 8) * 17) & 7) - 3.5;
        Y = Math.round((Y + blockHash * (quantStep * 0.15)) / quantStep) * quantStep;
      }

      const clY = Y < 0 ? 0 : Y > 255 ? 255 : Y;
      const clCb = Cb < 0 ? 0 : Cb > 255 ? 255 : Cb;
      const clCr = Cr < 0 ? 0 : Cr > 255 ? 255 : Cr;
      const cb = clCb - 128;
      const cr = clCr - 128;

      const i = rowOff + x * 4;
      d[i] = clampByte(clY + 1.402 * cr);
      d[i + 1] = clampByte(clY - 0.344136 * cb - 0.714136 * cr);
      d[i + 2] = clampByte(clY + 1.772 * cb);
      d[i + 3] = s[i + 3];
    }
  }
  return out;
};

/**
 * Bit Corrupt — channel-level corruption regimes adapted from JPEG
 * mutation modes (1-bit, 1–2-bit, random values).
 * Mutations happen on a normalised cell grid; `balance` pulls clipped cells
 * back toward the original (readability guard from the reference metrics).
 */
const bitClassic: EffectFn = (src, p, ctx) => {
  const { width: w, height: h, data: s } = src;
  const out = createImg(w, h);
  const d = out.data;

  const amount = num(p.amount, 40, 0, 100);
  const balance = num(p.balance, 50, 0, 100) / 100;
  const m = motion(ctx.anim);
  const cell = num(p.cell, 2, 1, 12) * m.scale;

  if (amount <= 0) {
    d.set(s);
    return out;
  }

  // Normalised cell grid: identical relative cells at any resolution.
  const cols = Math.max(1, Math.round(160 / cell));
  const rows = Math.max(1, Math.round((cols * h) / w));

  // Above 55 the damage turns from flipped bits into random values, up to every cell and every bit.
  const heavy = Math.max(0, (amount - 55) / 45);
  const light = (Math.min(55, amount) / 100) * (amount <= 25 ? 0.68 : 1.3);
  const active = light + (1 - light) * heavy;
  const seed = ctx.seed | 0;

  for (let y = 0; y < h; y++) {
    const cy = Math.min(rows - 1, Math.floor(((y + 0.5) / h) * rows));
    for (let x = 0; x < w; x++) {
      const cx = Math.min(cols - 1, Math.floor(((x + 0.5) / w) * cols));
      const i = (y * w + x) * 4;

      // Every cell changes its damage at its own moments.
      const k = m.amount > 0 ? m.state(hash2(seed ^ 0x3a1f, cx, cy), hash2(seed ^ 0x6c2d, cx, cy)) : 0;
      const at = seed + k * 7919;
      const hit = hash2(at ^ 0x51f3, cx, cy);
      if (hit >= active * (1 + 0.5 * m.fast(cy))) {
        d[i] = s[i];
        d[i + 1] = s[i + 1];
        d[i + 2] = s[i + 2];
        d[i + 3] = s[i + 3];
        continue;
      }

      const channel = Math.floor(hash2(at ^ 0x2b79, cx, cy) * 3) % 3;
      const h1 = hash2(at ^ 0x7f4a, cx * 3 + channel, cy * 5 + 1);
      const h2 = hash2(at ^ 0x1c9d, cx * 3 + channel, cy * 5 + 2);
      const oldVal = s[i + channel];
      let nextVal: number;

      if (amount <= 25) {
        const bit = Math.floor(h1 * 8) & 7;
        nextVal = oldVal ^ (1 << bit);
      } else if (amount <= 55) {
        const bit1 = Math.floor(h1 * 8) & 7;
        let mask = 1 << bit1;
        if (h2 < (amount - 25) / 30) {
          const bit2 = (bit1 + 1 + (Math.floor(h1 * 7) % 7)) & 7;
          mask |= 1 << bit2;
        }
        nextVal = oldVal ^ mask;
      } else {
        nextVal = oldVal ^ (1 + Math.floor(h1 * (63 + 191 * heavy)));
      }

      // Readability guard: clipped or strongly shifted luma is pulled toward original.
      const origLum = 0.299 * s[i] + 0.587 * s[i + 1] + 0.114 * s[i + 2];
      const r = channel === 0 ? nextVal : s[i];
      const g = channel === 1 ? nextVal : s[i + 1];
      const b = channel === 2 ? nextVal : s[i + 2];
      const newLum = 0.299 * r + 0.587 * g + 0.114 * b;
      const clipped = newLum < 12 || newLum > 243 || Math.abs(newLum - origLum) > 64;
      const pull = balance * (clipped ? 1 : 0.44 * balance);

      d[i] = s[i] + (r - s[i]) * (1 - pull);
      d[i + 1] = s[i + 1] + (g - s[i + 1]) * (1 - pull);
      d[i + 2] = s[i + 2] + (b - s[i + 2]) * (1 - pull);
      d[i + 3] = s[i + 3];
    }
  }
  return out;
};

/** The order matches the names in the registry; 0 there means "chosen by the seed". */
const BIT_VARIANTS = [bitClassic, bitPages, bitHoles, bitLines, bitColour, bitFalling];

/** Bit Corrupt: the classic flipped bits or one of the ways data can drop out. */
export const bitCorrupt: EffectFn = (src, p, ctx) => BIT_VARIANTS[pickVariant(p.variant, BIT_VARIANTS.length, ctx.seed, 501)](src, p, ctx);
