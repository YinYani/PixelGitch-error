/**
 * User-editable Hybrid Distortion curves.
 *
 * Each coefficient of the hybrid influence graph can be modulated as a function
 * of the master `h` (0..1). A curve is a small list of control points evaluated
 * with monotone cubic Hermite interpolation (PCHIP), so user curves stay smooth
 * and never overshoot. Missing curves mean "multiplier = 1" everywhere, which
 * keeps the original closed-form graph unchanged (backward compatible presets).
 */

export const CURVE_KEYS = ['envelope', 'cellScale', 'warpScale', 'geometryFreq', 'sharpness', 'colorCoupling'] as const;

export type CurveKey = (typeof CURVE_KEYS)[number];

export interface CurvePoint {
  x: number;
  y: number;
}

export type HybridCurves = Partial<Record<CurveKey, CurvePoint[]>>;

export const CURVE_MULTIPLIER_MIN = 0.2;
export const CURVE_MULTIPLIER_MAX = 2.2;
export const CURVE_MAX_POINTS = 8;

export function defaultCurve(): CurvePoint[] {
  return [
    { x: 0, y: 1 },
    { x: 1, y: 1 },
  ];
}

export function defaultCurves(): HybridCurves {
  const out: HybridCurves = {};
  for (const key of CURVE_KEYS) out[key] = defaultCurve();
  return out;
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

/** Validates one curve; returns null when it has fewer than two usable points. */
function normalizeCurve(raw: unknown): CurvePoint[] | null {
  if (!Array.isArray(raw)) return null;
  const pts: CurvePoint[] = [];
  for (const p of raw) {
    if (!p || typeof p !== 'object') continue;
    const rec = p as Record<string, unknown>;
    const x = Number(rec.x);
    const y = Number(rec.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    pts.push({ x: clamp(x, 0, 1), y: clamp(y, CURVE_MULTIPLIER_MIN, CURVE_MULTIPLIER_MAX) });
  }
  if (pts.length < 2) return null;
  pts.sort((a, b) => a.x - b.x);
  // Merge points that share the same x (keep the last one).
  const uniq: CurvePoint[] = [];
  for (const p of pts) {
    if (uniq.length > 0 && Math.abs(uniq[uniq.length - 1].x - p.x) < 1e-6) uniq[uniq.length - 1] = p;
    else uniq.push(p);
  }
  if (uniq.length < 2) return null;
  if (uniq.length > CURVE_MAX_POINTS) uniq.length = CURVE_MAX_POINTS;
  // Pin the domain to [0, 1] so the curve is always defined across the slider.
  uniq[0] = { ...uniq[0], x: 0 };
  uniq[uniq.length - 1] = { ...uniq[uniq.length - 1], x: 1 };
  if (uniq.length === 2) return uniq;
  return uniq;
}

/** Normalises untrusted curve maps; absent or broken curves fall back to defaults. */
export function normalizeCurves(raw: unknown): HybridCurves {
  const out = defaultCurves();
  if (!raw || typeof raw !== 'object') return out;
  const obj = raw as Record<string, unknown>;
  for (const key of CURVE_KEYS) {
    if (!(key in obj)) continue;
    const c = normalizeCurve(obj[key]);
    if (c) out[key] = c;
  }
  return out;
}

/** True when no curve deviates from the neutral multiplier 1. */
function isNeutralCurve(points: readonly CurvePoint[] | undefined): boolean {
  if (!points) return true;
  for (const p of points) if (Math.abs(p.y - 1) > 1e-6) return false;
  return true;
}

/**
 * Monotone cubic Hermite (Fritsch–Carlson / PCHIP) evaluation.
 * Outside the control-point domain the nearest point value is returned.
 */
export function evaluateCurve(points: readonly CurvePoint[] | undefined, h: number): number {
  if (!points || points.length === 0) return 1;
  const x = clamp(Number.isFinite(h) ? h : 0, 0, 1);
  const n = points.length;
  if (n === 1) return clamp(points[0].y, CURVE_MULTIPLIER_MIN, CURVE_MULTIPLIER_MAX);
  if (x <= points[0].x) return clamp(points[0].y, CURVE_MULTIPLIER_MIN, CURVE_MULTIPLIER_MAX);
  if (x >= points[n - 1].x) return clamp(points[n - 1].y, CURVE_MULTIPLIER_MIN, CURVE_MULTIPLIER_MAX);

  // Locate segment.
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (points[mid].x <= x) lo = mid;
    else hi = mid;
  }
  const x0 = points[lo].x;
  const x1 = points[hi].x;
  const y0 = points[lo].y;
  const y1 = points[hi].y;
  const dx = x1 - x0;
  if (dx <= 1e-9) return clamp(y1, CURVE_MULTIPLIER_MIN, CURVE_MULTIPLIER_MAX);
  const t = (x - x0) / dx;

  // Secant slopes.
  const slopes = new Array<number>(n - 1);
  for (let i = 0; i < n - 1; i++) {
    const ddx = points[i + 1].x - points[i].x;
    slopes[i] = ddx > 1e-9 ? (points[i + 1].y - points[i].y) / ddx : 0;
  }
  // Tangents (Fritsch–Carlson): one-sided at the ends, harmonic mean inside.
  const tangent = (i: number): number => {
    if (i === 0) return slopes[0];
    if (i === n - 1) return slopes[n - 2];
    const a = slopes[i - 1];
    const b = slopes[i];
    if (a * b <= 0) return 0;
    return (2 * a * b) / (a + b);
  };
  const m0 = tangent(lo);
  const m1 = tangent(hi);
  const t2 = t * t;
  const t3 = t2 * t;
  const h00 = 2 * t3 - 3 * t2 + 1;
  const h10 = t3 - 2 * t2 + t;
  const h01 = -2 * t3 + 3 * t2;
  const h11 = t3 - t2;
  const y = h00 * y0 + h10 * dx * m0 + h01 * y1 + h11 * dx * m1;
  return clamp(y, CURVE_MULTIPLIER_MIN, CURVE_MULTIPLIER_MAX);
}

/** Applies a user curve map to a base influence object (multiplier model). */
export function applyCurves<T extends object>(base: T, h: number, curves?: HybridCurves): T {
  if (!curves) return base;
  const out: Record<string, number> = { ...(base as Record<string, number>) };
  for (const key of CURVE_KEYS) {
    const pts = curves[key];
    if (!pts || isNeutralCurve(pts)) continue;
    if (key in out) out[key] = out[key] * evaluateCurve(pts, h);
  }
  return out as T;
}
