/**
 * Bending of light by a black hole that does not rotate (Schwarzschild metric).
 * Lengths are measured in Schwarzschild radii. A ray that would pass the hole at distance
 * `b` obeys (du/dφ)² = 1/b² − u²(1 − u), u = 1/r, so its full bending angle is
 *   α(b) = 2 ∫₀^{u₀} du / √(1/b² − u²(1 − u)) − π,
 * where u₀ is the closest approach. Below `SHADOW` the ray never returns.
 */

/** Critical distance (3√3/2): the radius of the shadow, larger than the horizon itself. */
export const SHADOW = (3 * Math.sqrt(3)) / 2;

/** The integral above, computed exactly for one ray. */
function bendingAngle(b: number): number {
  if (b <= SHADOW) return Infinity;
  // Closest approach: the root of u²(1 − u) = 1/b² below 2/3, the radius where light can circle.
  let lo = 0,
    hi = 2 / 3;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (mid * mid * (1 - mid) < 1 / (b * b)) lo = mid;
    else hi = mid;
  }
  const u0 = (lo + hi) / 2;
  // u = u₀(1 − t⁶) removes the infinite peak at the closest approach and gathers points near it.
  const N = 160;
  let sum = 0;
  for (let i = 0; i <= N; i++) {
    const t = i / N,
      t3 = t * t * t;
    const u = u0 * (1 - t3 * t3);
    const f = (6 * t * t * Math.sqrt(u0)) / Math.sqrt(Math.max(1e-300, u0 + u - u0 * u0 - u0 * u - u * u));
    sum += f * (i === 0 || i === N ? 1 : i % 2 ? 4 : 2);
  }
  return (2 * sum) / (3 * N) - Math.PI;
}

const FROM = -9,
  TO = 6,
  STEPS = 900;
let table: Float64Array | null = null;

/** Same angle from a table that is evenly spaced in the logarithm of the distance to the shadow. */
export function bending(b: number): number {
  if (!table)
    table = Float64Array.from({ length: STEPS + 1 }, (_, i) => bendingAngle(SHADOW * (1 + Math.exp(FROM + ((TO - FROM) * i) / STEPS))));
  const x = ((Math.log(Math.max(1e-12, b / SHADOW - 1)) - FROM) / (TO - FROM)) * STEPS;
  if (x <= 0) return table[0];
  // Far away the bending is weak: Einstein's 2/b with the next correction.
  if (x >= STEPS) return 2 / b + (15 * Math.PI) / (16 * b * b);
  const i = Math.floor(x);
  return table[i] + (table[i + 1] - table[i]) * (x - i);
}
