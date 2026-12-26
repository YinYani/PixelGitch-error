import { clamp01, closeness, logRange, relief, TAU, withCamera, type Build, type Closeness, type Sampler } from './core';

/**
 * Limit set of a two-generator Kleinian group on the Maskit slice (the pictures
 * of "Indra's Pearls"). The generators are z → z + 2 and z → t + 1/z; a point is
 * moved back into the fundamental strip again and again, and the derivative of
 * all the moves tells how far the limit set is.
 */
function kleinianSampler(a: number, b: number, steps: number, scale: number, near: Closeness): Sampler {
  const f = b < 0 ? -1 : 1;
  const k = 7.2 - (1.95 - a) * 15;
  const shear = (f * b) / a;
  return (px, py, out) => {
    const iterations = steps + near.levels * 8;
    let x = px;
    // The strip 0 < y < a holds the whole pattern; beyond it the mirror image goes on.
    let y = py / a;
    y -= 2 * Math.floor(y / 2);
    y = (y > 1 ? 2 - y : y) * a;
    let df = 1;
    let lx = x + 1,
      ly = y + 1,
      llx = x - 1,
      lly = y - 1;
    let trap = 1e9;
    let n = 0;
    let turns = 0;
    for (; n < iterations; n++) {
      x += shear * y;
      x -= 2 * Math.floor((x + 1) / 2);
      x -= shear * y;
      const h = x + b * 0.5;
      const edge = a * 0.5 + ((f * (2 * a - 1.95)) / 4) * (h < 0 ? -1 : 1) * (1 - Math.exp(-k * Math.abs(h)));
      if (y >= edge) {
        x = -b - x;
        y = a - y;
        turns++;
      }
      const r2 = x * x + y * y;
      if (r2 < trap) trap = r2;
      const ir = 1 / (r2 + 1e-30);
      x = -b + x * ir;
      y = a - y * ir;
      df *= ir;
      const ex = x - llx,
        ey = y - lly;
      if (ex * ex + ey * ey < 1e-9 / near.closer) break;
      if (y < 0 || y > a) break;
      llx = lx;
      lly = ly;
      lx = x;
      ly = y;
    }
    const inside = Math.min(Math.max(0, Math.min(y, a - y)), 0.3);
    const de = inside / Math.max(df, 2) / (scale / near.closer);
    out[0] = Math.log(trap + 1e-6) * 0.9 + n * 0.16 + (turns & 1) * 0.5;
    out[1] = Math.exp(-de * 260) * 0.7;
    out[2] = clamp01(0.3 + 0.62 * Math.sqrt(trap));
    out[3] = 1;
  };
}

export const kleinian: Build = (rng) => {
  const a = rng.range(1.86, 1.98);
  const b = rng.range(-0.16, 0.16);
  const scale = logRange(rng, 0.16, 0.95);
  const cam = { cx: rng.range(-1, 1), cy: rng.range(0.25, a - 0.25), scale, angle: rng.range(0, TAU) };
  const { near, focus } = closeness();
  return {
    focus,
    sample: withCamera(cam, kleinianSampler(a, b, 60, scale, near)),
    note: `t = ${a.toFixed(3)} ${b < 0 ? '−' : '+'} ${Math.abs(b).toFixed(3)}i`,
  };
};

/** Mutually tangent circles: three inside the unit circle, and the four circles through their tangency points. */
export const GASKET = (() => {
  const r = 1 / (1 + 2 / Math.sqrt(3));
  const base = [{ x: 0, y: 0, r: 1 }];
  for (let i = 0; i < 3; i++) {
    const angle = Math.PI / 2 + (TAU * i) / 3;
    base.push({ x: (1 - r) * Math.cos(angle), y: (1 - r) * Math.sin(angle), r });
  }
  const touch = (p: (typeof base)[number], q: (typeof base)[number]) => {
    const dx = q.x - p.x,
      dy = q.y - p.y;
    const d = Math.hypot(dx, dy) || 1;
    return [p.x + (dx / d) * p.r, p.y + (dy / d) * p.r];
  };
  const dual = base.map((_, skip) => {
    const [p, q, s] = base.filter((__, i) => i !== skip);
    const [ax, ay] = touch(p, q),
      [bx, by] = touch(p, s),
      [cx, cy] = touch(q, s);
    const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
    const x = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / d;
    const y = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / d;
    return { x, y, r: Math.hypot(ax - x, ay - y) };
  });
  return { base, dual };
})();

/**
 * Apollonian gasket through its reflection group. A point is inverted in the four
 * dual circles until it is outside of all of them; the number of inversions is the
 * generation of the circle it lives in.
 */
export const apollonian: Build = (rng) => {
  const { base, dual } = GASKET;
  // A Möbius map of a gasket is again a gasket, with other curvatures.
  const mr = rng.range(0, 0.72);
  const mt = rng.range(0, TAU);
  const mx = mr * Math.cos(mt),
    my = mr * Math.sin(mt);
  const scale = logRange(rng, 0.12, 0.62);
  const { near, focus } = closeness();
  const sample: Sampler = (px, py, out) => {
    // z → (z + m) / (1 + m̄ z) keeps the unit circle in place.
    const ar = px + mx,
      ai = py + my;
    const br = 1 + mx * px + my * py,
      bi = mx * py - my * px;
    const b2 = br * br + bi * bi + 1e-30;
    let x = (ar * br + ai * bi) / b2;
    let y = (ai * br - ar * bi) / b2;
    let der = (1 - mr * mr) / b2;
    const r2 = x * x + y * y;
    let outer = 0;
    if (r2 > 1) {
      x /= r2;
      y /= r2;
      der /= r2;
      outer = 3;
    }
    let depth = 0;
    let word = 0;
    for (let moved = true; moved && depth < 60;) {
      moved = false;
      for (let i = 0; i < 4; i++) {
        const c = dual[i];
        const dx = x - c.x,
          dy = y - c.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < c.r * c.r - 1e-12) {
          const k = (c.r * c.r) / (d2 + 1e-30);
          x = c.x + dx * k;
          y = c.y + dy * k;
          der *= k;
          depth++;
          word = (word * 0.5 + i) % 4;
          moved = true;
        }
      }
    }
    let edge = 1e9;
    let own = 0;
    for (let i = 0; i < 4; i++) {
      const c = base[i];
      const d = Math.abs(Math.hypot(x - c.x, y - c.y) - c.r);
      if (d < edge) {
        edge = d;
        own = i;
      }
    }
    const c = base[own];
    const q = own === 0 ? 0 : 1 - Math.hypot(x - c.x, y - c.y) / c.r;
    const de = (edge / der / scale) * near.closer;
    out[0] = outer + depth * 0.8 + own * 0.9 + word * 0.3;
    out[1] = Math.exp(-de * 150);
    out[2] = clamp01(relief((x - c.x) * 0.9, (y - c.y) * 0.9) * 0.85 + 0.15 * q);
    out[3] = 1;
  };
  const at = rng.range(0, TAU);
  const far = rng.range(0, Math.max(0, 0.85 - scale * 0.5));
  return {
    focus,
    sample: withCamera({ cx: far * Math.cos(at), cy: far * Math.sin(at), scale, angle: rng.range(0, TAU) }, sample),
    note: `|m| = ${mr.toFixed(2)}`,
  };
};
