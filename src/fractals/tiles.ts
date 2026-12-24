import type { Rng } from '../engine/glitchRng';
import { clamp01, logRange, TAU, withCamera, type Build, type Sampler } from './core';

/**
 * Self-similar tilings by digits: at every level a cell is split into n×n parts
 * and some of them are thrown away. `keep[level % keep.length]` lists the parts
 * that stay. The set continues outwards by the same rule, so it has no edge.
 */
function digitSet(n: readonly number[], keep: readonly Uint8Array[], levels: number): Sampler {
  return (x, y, out) => {
    // Start in a large cell, far from its corners.
    let u = x * 0.5 + 0.5;
    let v = y * 0.5 + 0.5;
    let tone = 0;
    u -= Math.floor(u);
    v -= Math.floor(v);
    for (let level = 0; level < levels; level++) {
      const k = level % n.length;
      const m = n[k];
      u *= m;
      v *= m;
      const i = Math.min(m - 1, Math.floor(u));
      const j = Math.min(m - 1, Math.floor(v));
      u -= i;
      v -= j;
      if (!keep[k][j * m + i]) {
        // A hole: its tone is the level, its relief the distance to the rim.
        const rim = Math.min(u, v, 1 - u, 1 - v);
        out[0] = level * 1.25 + rim * 1.5 + tone * 0.15;
        out[1] = Math.exp(-rim * 34) * 0.85;
        out[2] = clamp01(0.34 + rim * 0.75);
        out[3] = clamp01(0.62 + 0.38 * Math.exp(-rim * 9));
        return;
      }
      tone = tone * 0.55 + ((i * 3 + j * 5) % 7) / 7;
    }
    out[0] = levels * 1.25 + tone * 1.1;
    out[1] = 0.12;
    out[2] = 0.72 + 0.2 * (0.5 - v) + 0.1 * (0.5 - u);
    out[3] = 1;
  };
}

/** The self-similar zoom: a view of any size inside [0, 1]² of the pattern. */
const tileCamera = (rng: Rng, min: number, max: number) => ({
  cx: rng.range(-0.6, 0.6),
  cy: rng.range(-0.6, 0.6),
  scale: logRange(rng, min, max),
  angle: rng.range(0, TAU),
});

const mask = (rows: string) => Uint8Array.from(rows.replace(/\s/g, ''), Number);

export const sierpinskiCarpet: Build = (rng) => ({
  sample: withCamera(tileCamera(rng, 0.12, 1.3), digitSet([3], [mask('111 101 111')], 6)),
  note: 'D = log 8 / log 3 = 1.893',
});

export const vicsek: Build = (rng) => {
  const cross = rng.next() < 0.5;
  return {
    sample: withCamera(tileCamera(rng, 0.12, 1.1), digitSet([3], [mask(cross ? '010 111 010' : '101 010 101')], 5)),
    note: 'D = log 5 / log 3 = 1.465',
  };
};

/** Middle-part Cantor set: the level of the gap a number falls into and its place there. */
function cantorGap(v: number, r: number, levels: number): number {
  v -= Math.floor(v);
  for (let level = 0; level < levels; level++) {
    if (v < r) v /= r;
    else if (v > 1 - r) v = (v - 1 + r) / r;
    else {
      const t = (v - r) / (1 - 2 * r);
      return level + 1 - Math.abs(2 * t - 1);
    }
  }
  return levels;
}

export const cantor: Build = (rng) => {
  const r = rng.next() < 0.5 ? 1 / 3 : rng.range(0.27, 0.43);
  const form = rng.int(0, 2);
  const levels = 7;
  const skew = rng.range(0.6, 1.6);
  const sample: Sampler = (x, y, out) => {
    let a: number;
    let b: number;
    if (form === 0) {
      // Cantor dust C × C.
      a = x * 0.5;
      b = y * 0.5;
    } else if (form === 1) {
      // Rings and rays: the set along the radius and around the circle.
      a = Math.log(Math.hypot(x, y) + 1e-9) * 0.55;
      b = (Math.atan2(y, x) / TAU) * 3;
    } else {
      // The classic comb: each stage of the construction is a row.
      const row = y * 2.4 * skew;
      const stage = ((Math.floor(row) % levels) + levels) % levels;
      const f = row - Math.floor(row);
      const g = cantorGap(x * 0.5, r, stage + 1);
      const solid = g >= stage + 1;
      const edge = Math.min(f, 1 - f);
      out[0] = solid ? 1.2 + stage * 0.5 + f * 0.5 : g * 0.35 + f * 0.3;
      out[1] = solid ? Math.exp(-edge * 18) : 0;
      out[2] = solid ? 0.5 + 0.45 * edge * 2 : 0.3 + 0.25 * (g - Math.floor(g));
      out[3] = solid ? 1 : 0.55;
      return;
    }
    const ga = cantorGap(a, r, levels);
    const gb = cantorGap(b, r, levels);
    const la = Math.floor(ga),
      lb = Math.floor(gb);
    const first = Math.min(ga, gb);
    out[0] = Math.min(la, lb) * 1.4 + Math.abs(la - lb) * 0.45 + (first - Math.floor(first)) * 0.8;
    out[1] = clamp01((Math.min(la, lb) - 2) * 0.3);
    out[2] = clamp01(0.3 + 0.6 * (first - Math.floor(first)) + 0.08 * Math.max(la, lb));
    out[3] = 1;
  };
  const scale = form === 1 ? rng.range(0.6, 2) : logRange(rng, 0.25, 1.4);
  return {
    sample: withCamera({ cx: rng.range(-0.4, 0.4), cy: rng.range(-0.4, 0.4), scale, angle: rng.range(0, TAU) }, sample),
    note: `r = ${r.toFixed(3)}, D = ${(Math.log(2) / -Math.log(r)).toFixed(3)}`,
  };
};

/**
 * "Hausdorff fractal": there is no single picture under this name, so this is the
 * object that Hausdorff dimension is computed for. A Moran set is built with a
 * random keep/drop pattern on every level, and by the Moran–Hutchinson formula
 * D = Σ log Nₖ / Σ log nₖ (equal contraction ratios on each level). The pattern is
 * chosen so that D lands on a random target between 1.3 and 1.9.
 */
function moranSet(rng: Rng): { n: number[]; keep: Uint8Array[]; dimension: number } {
  const target = rng.range(1.3, 1.9);
  const stages = rng.int(2, 3);
  const n: number[] = [];
  const keep: Uint8Array[] = [];
  let up = 0;
  let down = 0;
  for (let s = 0; s < stages; s++) {
    const m = rng.pick([2, 3, 3, 4, 5]);
    const cells = m * m;
    down += Math.log(m);
    // The count that brings the running dimension closest to the target.
    const count = Math.max(2, Math.min(cells - 1, Math.round(Math.exp(target * down - up))));
    up += Math.log(count);
    const order = Array.from({ length: cells }, (_, i) => ({ i, key: rng.next() })).sort((a, b) => a.key - b.key);
    const row = new Uint8Array(cells);
    for (let i = 0; i < count; i++) row[order[i].i] = 1;
    n.push(m);
    keep.push(row);
  }
  return { n, keep, dimension: up / down };
}

export const hausdorff: Build = (rng) => {
  const { n, keep, dimension } = moranSet(rng);
  const levels = Math.max(5, Math.round(6.2 / (n.reduce((s, m) => s + Math.log(m), 0) / n.length)));
  return {
    sample: withCamera(tileCamera(rng, 0.2, 1.2), digitSet(n, keep, levels)),
    note: `D = Σ log Nₖ / Σ log nₖ = ${dimension.toFixed(3)}`,
  };
};
