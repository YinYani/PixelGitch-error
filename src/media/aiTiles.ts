import type { Img } from '../effects/types';

/** The networks always enlarge 4×. */
export const NET_SCALE = 4;
const TILE = 160;
/** Context around a tile, so that the seams cannot be seen. */
const PAD = 12;

interface Tile {
  /** The part this tile is responsible for. */
  x: number;
  y: number;
  w: number;
  h: number;
}

export function tilesFor(width: number, height: number): Tile[] {
  const out: Tile[] = [];
  for (let y = 0; y < height; y += TILE)
    for (let x = 0; x < width; x += TILE) out.push({ x, y, w: Math.min(TILE, width - x), h: Math.min(TILE, height - y) });
  return out;
}

/** RGB planes 0..1 of a tile with its context; edges are repeated so all tiles have one size. */
export function tileInput(img: Img, t: Tile): { data: Float32Array; side: number } {
  const side = TILE + 2 * PAD;
  const n = side * side;
  const data = new Float32Array(n * 3);
  for (let y = 0; y < side; y++) {
    const sy = Math.min(img.height - 1, Math.max(0, t.y + y - PAD));
    for (let x = 0; x < side; x++) {
      const i = (sy * img.width + Math.min(img.width - 1, Math.max(0, t.x + x - PAD))) * 4;
      const o = y * side + x;
      data[o] = img.data[i] / 255;
      data[o + n] = img.data[i + 1] / 255;
      data[o + 2 * n] = img.data[i + 2] / 255;
    }
  }
  return { data, side };
}

/** Writes a 4× tile into a picture enlarged by `scale` (1, 2 or 4), averaging what is not needed. */
export function placeTile(out: Img, net: Float32Array, side: number, t: Tile, scale: 1 | 2 | 4): void {
  const step = NET_SCALE / scale;
  const wide = side * NET_SCALE;
  const n = wide * wide;
  const k = 255 / (step * step);
  for (let y = 0; y < t.h * scale; y++) {
    for (let x = 0; x < t.w * scale; x++) {
      const o = ((t.y * scale + y) * out.width + t.x * scale + x) * 4;
      for (let c = 0; c < 3; c++) {
        let sum = 0;
        for (let v = 0; v < step; v++)
          for (let u = 0; u < step; u++) sum += net[c * n + (PAD * NET_SCALE + y * step + v) * wide + PAD * NET_SCALE + x * step + u];
        out.data[o + c] = sum * k;
      }
    }
  }
}
