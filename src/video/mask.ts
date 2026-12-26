/**
 * Masks of a layer: which part of its picture is seen. Their numbers lie among
 * the values of the layer under names of their own, so keys work for them as for
 * any other value.
 */

export type MaskShape = 'rect' | 'ellipse' | 'path';

/** How a mask joins the ones over it in the list. */
export const MASK_MODES = ['add', 'subtract', 'intersect'] as const;
export type MaskMode = (typeof MASK_MODES)[number];

/** A corner of a path. The box of the mask goes from -0.5 to 0.5; the handles are counted from the point. */
export interface MaskPoint {
  readonly x: number;
  readonly y: number;
  readonly inX: number;
  readonly inY: number;
  readonly outX: number;
  readonly outY: number;
}
export type MaskPath = readonly MaskPoint[];

export interface Mask {
  id: string;
  shape: MaskShape;
  /** Tells masks of one kind apart. */
  number: number;
  mode: MaskMode;
  invert?: boolean;
  /** Only for a path; its keys go before it. */
  path?: MaskPath;
}

/** What may be animated; `path` = the form itself. */
export const MASK_LIMITS = {
  /** The middle, % of the layer. */
  x: { min: -500, max: 600 },
  y: { min: -500, max: 600 },
  /** % of the layer. */
  width: { min: 0, max: 1000 },
  height: { min: 0, max: 1000 },
  rotation: { min: -3600, max: 3600 },
  /** Pixels of the layer. */
  feather: { min: 0, max: 1000 },
  expansion: { min: -2000, max: 2000 },
  /** % */
  opacity: { min: 0, max: 100 },
  /** The number of the form among the keys. */
  path: { min: 0, max: Infinity },
} as const;
export type MaskValue = keyof typeof MASK_LIMITS;
const MASK_VALUES = Object.keys(MASK_LIMITS) as MaskValue[];

export type MaskKey = `mask:${string}:${MaskValue}`;
export const maskKey = <V extends MaskValue>(id: string, value: V): `mask:${string}:${V}` => `mask:${id}:${value}`;

/** The mask and the value a name stands for, or null for a value of the layer itself. */
export function readMaskKey(key: string): { id: string; value: MaskValue } | null {
  const [kind, id, value] = key.split(':');
  return kind === 'mask' ? { id, value: value as MaskValue } : null;
}

export const maskKeys = (masks: readonly Mask[] | undefined): MaskKey[] =>
  (masks ?? []).flatMap((m) => MASK_VALUES.filter((v) => v !== 'path' || m.shape === 'path').map((v) => maskKey(m.id, v)));

const PARTS = ['x', 'y', 'inX', 'inY', 'outX', 'outY'] as const;

const point = (read: (part: (typeof PARTS)[number]) => number) => Object.fromEntries(PARTS.map((k) => [k, read(k)])) as unknown as MaskPoint;

/** The form between two others; both have as many points. */
export const mixPaths = (a: MaskPath, b: MaskPath, share: number): MaskPath =>
  a.map((from, i) => point((k) => from[k] + ((b[i] ?? from)[k] - from[k]) * share));

/** A new point on the way from point `i` to the next one; the form stays as it was. */
export function insertPoint(path: MaskPath, i: number, share: number): MaskPath {
  const [a, b] = [path[i], path[(i + 1) % path.length]];
  const cut = (p0: number, p1: number, p2: number, p3: number) => {
    const mix = (u: number, v: number) => u + (v - u) * share;
    const [q0, q1, q2] = [mix(p0, p1), mix(p1, p2), mix(p2, p3)];
    const [r0, r1] = [mix(q0, q1), mix(q1, q2)];
    return { q0, q2, r0, r1, mid: mix(r0, r1) };
  };
  const x = cut(a.x, a.x + a.outX, b.x + b.inX, b.x);
  const y = cut(a.y, a.y + a.outY, b.y + b.inY, b.y);
  const next = [...path];
  next[i] = { ...a, outX: x.q0 - a.x, outY: y.q0 - a.y };
  next[(i + 1) % path.length] = { ...b, inX: x.q2 - b.x, inY: y.q2 - b.y };
  next.splice(i + 1, 0, { x: x.mid, y: y.mid, inX: x.r0 - x.mid, inY: y.r0 - y.mid, outX: x.r1 - x.mid, outY: y.r1 - y.mid });
  return next;
}

/** Turns a corner into a smooth point, or back. */
export function toggleSmooth(path: MaskPath, i: number): MaskPath {
  const p = path[i];
  const [before, after] = [path[(i + path.length - 1) % path.length], path[(i + 1) % path.length]];
  const [dx, dy] = p.inX || p.inY || p.outX || p.outY ? [0, 0] : [(after.x - before.x) / 6, (after.y - before.y) / 6];
  return path.map((x, k) => (k === i ? { ...x, inX: -dx, inY: -dy, outX: dx, outY: dy } : x));
}

/** The smallest box around the curve itself, not around its handles. */
export function pathBox(path: MaskPath): { x: number; y: number; width: number; height: number } {
  const xs: number[] = [];
  const ys: number[] = [];
  path.forEach((a, i) => {
    const b = path[(i + 1) % path.length];
    for (let k = 0; k <= 16; k++) {
      const s = k / 16;
      const at = (p0: number, p1: number, p2: number, p3: number) =>
        (1 - s) ** 3 * p0 + 3 * (1 - s) ** 2 * s * p1 + 3 * (1 - s) * s * s * p2 + s ** 3 * p3;
      xs.push(at(a.x, a.x + a.outX, b.x + b.inX, b.x));
      ys.push(at(a.y, a.y + a.outY, b.y + b.inY, b.y));
    }
  });
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/** Curve pieces of a closed path with sides `width` and `height`, for a canvas or for SVG. */
export function pathPieces(path: MaskPath, width: number, height: number): number[][] {
  return path.map((a, i) => {
    const b = path[(i + 1) % path.length];
    return [(a.x + a.outX) * width, (a.y + a.outY) * height, (b.x + b.inX) * width, (b.y + b.inY) * height, b.x * width, b.y * height];
  });
}

/** A line drawn by hand, as few smooth points. `reach` = how far they may go from it. */
export function smoothLine(line: readonly { x: number; y: number }[], reach: number): MaskPath {
  const keep = new Set([0, line.length - 1]);
  const look = (from: number, to: number) => {
    const [a, b] = [line[from], line[to]];
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const long = dx * dx + dy * dy;
    let [far, at] = [reach, -1];
    for (let i = from + 1; i < to; i++) {
      const p = line[i];
      const s = long ? Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / long)) : 0;
      const away = Math.hypot(p.x - a.x - s * dx, p.y - a.y - s * dy);
      if (away > far) [far, at] = [away, i];
    }
    if (at < 0) return;
    keep.add(at);
    look(from, at);
    look(at, to);
  };
  look(0, line.length - 1);
  const points = [...keep].sort((a, b) => a - b).map((i) => line[i]);
  // The end usually comes back close to the beginning.
  const [first, last] = [points[0], points[points.length - 1]];
  if (points.length > 3 && Math.hypot(first.x - last.x, first.y - last.y) < reach * 6) points.pop();
  return points.map((p, i) => {
    const [a, b] = [points[(i + points.length - 1) % points.length], points[(i + 1) % points.length]];
    const [before, after] = [Math.hypot(p.x - a.x, p.y - a.y), Math.hypot(b.x - p.x, b.y - p.y)];
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const long = Math.hypot(dx, dy) || 1;
    // A sharp turn stays a corner.
    const turn = ((p.x - a.x) * (b.x - p.x) + (p.y - a.y) * (b.y - p.y)) / (before * after || 1);
    const k = turn < 0 ? 0 : 1 / 3 / long;
    return { x: p.x, y: p.y, inX: -dx * k * before, inY: -dy * k * before, outX: dx * k * after, outY: dy * k * after };
  });
}
