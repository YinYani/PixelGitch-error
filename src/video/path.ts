import type { PathPoint } from './drawn';

/** Curves of lines and paths. Like the points, everything here is counted in a box from -0.5 to 0.5 unless a size is given. */

export type Box = { x: number; y: number; width: number; height: number };
type Curve = [x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number];

/** Every piece between two neighbours; a closed path also has one from the last point to the first. */
const curves = (path: readonly PathPoint[], closed: boolean): Curve[] =>
  path.slice(0, closed && path.length > 1 ? undefined : -1).map((a, i) => {
    const b = path[(i + 1) % path.length];
    return [a.x, a.y, a.x + a.outX, a.y + a.outY, b.x + b.inX, b.y + b.inY, b.x, b.y];
  });

/** A path for a canvas or for SVG, with the middle of its box at `x`, `y`. */
export function pathText(path: readonly PathPoint[], closed: boolean, width: number, height: number, x = 0, y = 0): string {
  if (!path.length) return '';
  const place = (list: number[]) => list.map((n, i) => (i % 2 ? n * height + y : n * width + x)).join(' ');
  const pieces = curves(path, closed).map(([, , ...rest]) => `C${place(rest)}`);
  return `M${place([path[0].x, path[0].y])}${pieces.join('')}${closed ? 'Z' : ''}`;
}

/** The smallest box around the curve itself, not around its handles. */
export function pathBox(path: readonly PathPoint[], closed: boolean): Box {
  const [xs, ys] = [path.map((p) => p.x), path.map((p) => p.y)];
  for (const [x0, y0, x1, y1, x2, y2, x3, y3] of curves(path, closed)) {
    for (let k = 1; k < 24; k++) {
      const s = k / 24;
      const [a, b, c, d] = [(1 - s) ** 3, 3 * (1 - s) ** 2 * s, 3 * (1 - s) * s * s, s ** 3];
      xs.push(a * x0 + b * x1 + c * x2 + d * x3);
      ys.push(a * y0 + b * y1 + c * y2 + d * y3);
    }
  }
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/** Another point in the middle of the way after point `i`, or before it when it is the last one; the form stays. `at` = its number. */
export function addPoint(path: readonly PathPoint[], closed: boolean, i: number): { path: PathPoint[]; at: number } {
  const from = !closed && i === path.length - 1 ? i - 1 : i;
  const to = (from + 1) % path.length;
  const [a, b] = [path[from], path[to]];
  const cut = (p0: number, p1: number, p2: number, p3: number) => {
    const [q0, q1, q2] = [(p0 + p1) / 2, (p1 + p2) / 2, (p2 + p3) / 2];
    const [r0, r1] = [(q0 + q1) / 2, (q1 + q2) / 2];
    return { out: q0 - p0, in: q2 - p3, r0, r1, mid: (r0 + r1) / 2 };
  };
  const x = cut(a.x, a.x + a.outX, b.x + b.inX, b.x);
  const y = cut(a.y, a.y + a.outY, b.y + b.inY, b.y);
  const next = [...path];
  next[from] = { ...a, outX: x.out, outY: y.out };
  next[to] = { ...next[to], inX: x.in, inY: y.in };
  next.splice(from + 1, 0, { x: x.mid, y: y.mid, inX: x.r0 - x.mid, inY: y.r0 - y.mid, outX: x.r1 - x.mid, outY: y.r1 - y.mid });
  return { path: next, at: from + 1 };
}

export const isSmooth = (p: PathPoint) => !!(p.inX || p.inY || p.outX || p.outY);

/** Makes a corner smooth, or a smooth point a corner. */
export function toggleSmooth(path: readonly PathPoint[], closed: boolean, i: number): PathPoint[] {
  const p = path[i];
  const near = (k: number) => (closed ? path[(k + path.length) % path.length] : (path[k] ?? p));
  const [a, b] = [near(i - 1), near(i + 1)];
  let [dx, dy] = isSmooth(p) ? [0, 0] : [(b.x - a.x) / 4, (b.y - a.y) / 4];
  // Between two points in the same place there is no direction.
  if (!isSmooth(p) && !dx && !dy) dx = 0.1;
  return path.map((x, k) => (k === i ? { ...x, inX: -dx, inY: -dy, outX: dx, outY: dy } : x));
}

/** A path drawn in pixels, put into a box of its own. */
export function boxed(points: readonly PathPoint[], closed: boolean): { path: PathPoint[]; box: Box } {
  const found = pathBox(points, closed);
  const [width, height] = [Math.max(1, found.width), Math.max(1, found.height)];
  const [mx, my] = [found.x + found.width / 2, found.y + found.height / 2];
  const path = points.map((p) => ({
    x: (p.x - mx) / width,
    y: (p.y - my) / height,
    inX: p.inX / width,
    inY: p.inY / height,
    outX: p.outX / width,
    outY: p.outY / height,
  }));
  return { path, box: { x: mx - width / 2, y: my - height / 2, width, height } };
}
