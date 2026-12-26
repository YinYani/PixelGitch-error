/**
 * How a value goes from one key to the next: a curve from (0, 0) to (1, 1) with
 * two handles, as in CSS. Across is the time, up is the share of the way.
 */
export type Ease = readonly [x1: number, y1: number, x2: number, y2: number];

/** A straight line; keys without a curve of their own use it. */
export const LINEAR: Ease = [1 / 3, 1 / 3, 2 / 3, 2 / 3];
export const EASES = {
  linear: LINEAR,
  in: [0.42, 0, 1, 1],
  out: [0, 0, 0.58, 1],
  inOut: [0.42, 0, 0.58, 1],
} as const satisfies Record<string, Ease>;
/** What the choice of a free curve begins with. */
export const FREE_EASE: Ease = [0.7, 0, 0.3, 1];
/** How far a handle may go up and down, in shares of the way. */
export const EASE_REACH = { min: -3, max: 4 };

export type EaseName = keyof typeof EASES | 'bezier';
export const easeName = (e: Ease = LINEAR): EaseName =>
  (Object.keys(EASES) as (keyof typeof EASES)[]).find((name) => EASES[name].every((v, i) => Math.abs(v - e[i]) < 1e-6)) ?? 'bezier';

const bezier = (a: number, b: number, s: number) => ((1 - 3 * b + 3 * a) * s + (3 * b - 6 * a)) * s * s + 3 * a * s;
const slope = (a: number, b: number, s: number) => 3 * (1 - 3 * b + 3 * a) * s * s + 2 * (3 * b - 6 * a) * s + 3 * a;

/** The place on the curve where the time is `u`. Time only goes forward along it, so halving always finds it. */
function placeAt([x1, , x2]: Ease, u: number): number {
  let [low, high] = [0, 1];
  let s = u;
  for (let i = 0; i < 40; i++) {
    const miss = bezier(x1, x2, s) - u;
    if (Math.abs(miss) < 1e-9) break;
    if (miss > 0) high = s;
    else low = s;
    const k = slope(x1, x2, s);
    const next = s - miss / k;
    s = k > 1e-6 && next > low && next < high ? next : (low + high) / 2;
  }
  return s;
}

/** Share of the way done at the time `u`, 0..1. */
export function easeAt(e: Ease | undefined, u: number): number {
  if (!e || u <= 0 || u >= 1) return Math.min(1, Math.max(0, u));
  return bezier(e[1], e[3], placeAt(e, u));
}

/** Speed at the time `u`; 1 = the speed of a straight line. */
export function easeSpeed(e: Ease | undefined, u: number): number {
  if (!e) return 1;
  // At the very ends a handle may lie on the key itself and give no direction.
  const s = Math.min(1 - 1e-4, Math.max(1e-4, placeAt(e, Math.min(1, Math.max(0, u)))));
  return slope(e[1], e[3], s) / Math.max(1e-6, slope(e[0], e[2], s));
}

/** The same curve cut in two at the time `u`, so that a new key in the middle changes nothing. */
export function splitEase(e: Ease | undefined, u: number): [Ease | undefined, Ease | undefined] {
  if (!e || u <= 0 || u >= 1) return [e, e];
  const s = placeAt(e, u);
  const mix = (a: number, b: number) => a + (b - a) * s;
  const cut = (a: number, b: number) => {
    const [p, q, r] = [mix(0, a), mix(a, b), mix(b, 1)];
    const [pq, qr] = [mix(p, q), mix(q, r)];
    return { p, pq, mid: mix(pq, qr), qr, r };
  };
  const x = cut(e[0], e[2]);
  const y = cut(e[1], e[3]);
  const share = (v: number, from: number, to: number, other: number) => (Math.abs(to - from) < 1e-6 ? other : (v - from) / (to - from));
  const half = (from: 0 | 1): Ease => {
    const [x1, x2] = from ? [share(x.qr, x.mid, 1, 0), share(x.r, x.mid, 1, 1)] : [share(x.p, 0, x.mid, 0), share(x.pq, 0, x.mid, 1)];
    return from ? [x1, share(y.qr, y.mid, 1, x1), x2, share(y.r, y.mid, 1, x2)] : [x1, share(y.p, 0, y.mid, x1), x2, share(y.pq, 0, y.mid, x2)];
  };
  return [half(0), half(1)];
}
