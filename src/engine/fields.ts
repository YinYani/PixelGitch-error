import { createRng } from './glitchRng';

/**
 * Procedural geometry fields from the procedural base renderer.
 * Patterns: 0 gradient, 1 plasma, 2 stripes, 3 waves. Values are in [0, 1]
 * and are evaluated in normalised image coordinates, so they are resolution independent.
 */

export interface FieldParams {
  pattern: number;
  angle: number;
  freq1: number;
  freq2: number;
  phase1: number;
  phase2: number;
  cx: number;
  cy: number;
}

interface FieldGrid {
  cols: number;
  rows: number;
  data: Float32Array;
}

/** Seeded base parameters of the procedural pattern. */
export function seededFieldParams(seed: number | string, pattern = 1): FieldParams {
  const rng = createRng(`${seed}::fieldParams`);
  return {
    pattern: Math.max(0, Math.min(3, Math.round(pattern))),
    angle: rng.range(0, Math.PI * 2),
    freq1: rng.range(1.8, 5.5),
    freq2: rng.range(2.2, 6.5),
    phase1: rng.range(0, Math.PI * 2),
    phase2: rng.range(0, Math.PI * 2),
    cx: rng.range(0.2, 0.8),
    cy: rng.range(0.2, 0.8),
  };
}

/**
 * Evaluates one procedural pattern on a normalised grid.
 * The trigonometric formulas and precomputed row/column tables follow the reference
 * implementation, so a 1000 px render matches the procedural base layout.
 */
export function createFieldGrid(cols: number, rows: number, p: FieldParams): FieldGrid {
  const data = new Float32Array(cols * rows);
  const cosA = Math.cos(p.angle);
  const sinA = Math.sin(p.angle);

  const sinX = new Float32Array(cols);
  const cosX = new Float32Array(cols);
  for (let x = 0; x < cols; x++) {
    const nx = x / cols;
    sinX[x] = Math.sin(nx * Math.PI * 2 * p.freq1 + p.phase1);
    cosX[x] = Math.cos(nx * Math.PI * 2 * p.freq2 + p.phase2);
  }
  const sinY = new Float32Array(rows);
  const cosY = new Float32Array(rows);
  for (let y = 0; y < rows; y++) {
    const ny = y / rows;
    sinY[y] = Math.sin(ny * Math.PI * 2 * p.freq1 + p.phase2);
    cosY[y] = Math.cos(ny * Math.PI * 2 * p.freq2 + p.phase1);
  }

  const pattern = Math.max(0, Math.min(3, Math.round(p.pattern)));
  let ptr = 0;
  for (let y = 0; y < rows; y++) {
    const ny = y / rows;
    const sy = sinY[y];
    const cyv = cosY[y];
    for (let x = 0; x < cols; x++) {
      const nx = x / cols;
      let t: number;
      if (pattern === 0) {
        // gradient
        const dx = nx - p.cx;
        const dy = ny - p.cy;
        const lin = (nx - 0.5) * cosA + (ny - 0.5) * sinA + 0.5;
        const rad = Math.sqrt(dx * dx + dy * dy);
        t = lin * 0.65 + (1 - Math.min(1, rad * 1.15)) * 0.35;
      } else if (pattern === 1) {
        // plasma
        const v = (sinX[x] + sy + cosX[x] * cyv) / 3;
        t = v * 0.5 + 0.5;
      } else if (pattern === 2) {
        // stripes
        const proj = nx * cosA + ny * sinA;
        const wave = Math.sin((proj * p.freq1 * 2.2 + sinX[x] * 0.15) * Math.PI * 2 + p.phase1);
        t = wave * 0.45 + 0.5 + (ny - 0.5) * 0.25;
      } else {
        // waves: layered horizon-like bands
        const ridge =
          Math.sin(nx * Math.PI * 2 * p.freq1 + p.phase1) * 0.08 + Math.cos(nx * Math.PI * 2 * (p.freq2 * 0.6) + p.phase2) * 0.05;
        t = ny + ridge;
      }
      data[ptr++] = t <= 0 ? 0 : t >= 1 ? 1 : t;
    }
  }
  return { cols, rows, data };
}

/**
 * Field-grid precomputation cache.
 *
 * Field evaluation is loop-heavy (thousands of sin/cos calls) and the same
 * seeded field is reused across frames (every slider drag) and across effects
 * (hybrid geometry + band fields, procedural field effect, backgrounds). Keyed
 * by grid dimensions + exact parameter values, with a small LRU and a memory
 * budget. Entries are immutable: callers must never mutate returned data.
 */
const FIELD_CACHE_MAX_ENTRIES = 64;
const FIELD_CACHE_MAX_BYTES = 8 * 1024 * 1024;
const fieldCache = new Map<string, FieldGrid>();
let fieldCacheBytes = 0;

function fieldKey(cols: number, rows: number, p: FieldParams): string {
  // Round to 6 decimals: far below any visually meaningful change, so tiny
  // floating noise still shares grids while real parameter edits miss.
  const r = (v: number) => (Number.isFinite(v) ? Math.round(v * 1e6) / 1e6 : 0);
  return `${cols}x${rows}|${p.pattern}|${r(p.angle)}|${r(p.freq1)}|${r(p.freq2)}|${r(p.phase1)}|${r(p.phase2)}|${r(p.cx)}|${r(p.cy)}`;
}

/** Returns a cached procedural field grid, computing it once per unique key. */
export function createFieldGridCached(cols: number, rows: number, p: FieldParams): FieldGrid {
  const key = fieldKey(cols, rows, p);
  const hit = fieldCache.get(key);
  if (hit) {
    fieldCache.delete(key);
    fieldCache.set(key, hit);
    return hit;
  }
  const grid = createFieldGrid(cols, rows, p);
  const bytes = grid.data.byteLength + 64;
  fieldCache.set(key, grid);
  fieldCacheBytes += bytes;
  while (fieldCache.size > FIELD_CACHE_MAX_ENTRIES || fieldCacheBytes > FIELD_CACHE_MAX_BYTES) {
    const oldest = fieldCache.keys().next().value;
    if (oldest === undefined) break;
    const old = fieldCache.get(oldest)!;
    fieldCache.delete(oldest);
    fieldCacheBytes -= old.data.byteLength + 64;
  }
  return grid;
}

/** Bilinear sample of a normalised grid at (u, v) in [0, 1]. */
export function sampleField(grid: FieldGrid, u: number, v: number): number {
  const { cols, rows, data } = grid;
  const cu = u < 0 ? 0 : u > 1 ? 1 : u;
  const cv = v < 0 ? 0 : v > 1 ? 1 : v;
  const gx = cu * (cols - 1);
  const gy = cv * (rows - 1);
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const x1 = x0 + 1 < cols ? x0 + 1 : cols - 1;
  const y1 = y0 + 1 < rows ? y0 + 1 : rows - 1;
  const fx = gx - x0;
  const fy = gy - y0;
  const a = data[y0 * cols + x0];
  const b = data[y0 * cols + x1];
  const c = data[y1 * cols + x0];
  const d = data[y1 * cols + x1];
  const top = a + (b - a) * fx;
  const bot = c + (d - c) * fx;
  return top + (bot - top) * fy;
}

/** Grid size helpers that keep the field aspect close to the image aspect. */
export function fieldRows(cols: number, width: number, height: number, minRows = 8, maxRows = 256): number {
  const rows = Math.round((cols * height) / Math.max(1, width));
  return Math.max(minRows, Math.min(maxRows, rows));
}
