import type { Sampler } from './core';

/**
 * Remembers what a fractal gave at every sample of a band of rows. While only the
 * colours of a film move, the formula need not be computed again: the numbers are
 * the same to the last bit, and so is the picture.
 */

/** Numbers of a sample: tone, line, shade, body. */
const PER = 4;
/** More samples of a restless pixel; see `renderSmooth` with `quick`. */
const MORE = 4;
const BYTES = 8;
/** A band that was not asked for during so many others is not needed any more. */
const STALE = 400;
/** Bands are remembered when they come for the second time; so many names are known. */
const NAMES = 600;

const memory = (navigator as { deviceMemory?: number } | undefined)?.deviceMemory ?? 4;
/** For one worker. */
const MOST_BYTES = (memory >= 8 ? 40 : 12) * 1024 * 1024;

class Field {
  used = 0;
  private filled = false;
  private readonly base: Float64Array;
  /** The place of the further samples of a pixel, −1 = there are none yet. */
  private readonly place: Int32Array;
  private more = new Float64Array(0);
  private count = 0;

  constructor(
    private readonly width: number,
    private readonly y0: number,
    rows: number,
  ) {
    this.base = new Float64Array((width + 2) * (rows + 2) * PER);
    this.place = new Int32Array(width * rows).fill(-1);
  }

  get bytes(): number {
    return this.base.byteLength + this.place.byteLength + this.more.byteLength;
  }

  /** `read` with a memory. The samples have to be asked for in the order of `renderSmooth`: once for a band. */
  reader(read: Sampler, room: () => number): Sampler {
    const { base, place, width, y0 } = this;
    const known = this.filled;
    let n = 0;
    let k = 0;
    let at = 0;
    let have = false;
    this.filled = true;
    return (x, y, out) => {
      if (n < base.length) {
        if (known) for (let i = 0; i < PER; i++) out[i] = base[n + i];
        else {
          read(x, y, out);
          for (let i = 0; i < PER; i++) base[n + i] = out[i];
        }
        n += PER;
        return;
      }
      if (k === 0) {
        const pixel = (Math.floor(y) - y0) * width + Math.floor(x);
        have = place[pixel] >= 0;
        if (have) at = place[pixel] * MORE * PER;
        else {
          at = this.count * MORE * PER;
          if (at + MORE * PER > this.more.length) {
            const length = Math.max(4096, this.more.length * 2);
            if ((length - this.more.length) * BYTES <= room()) {
              const larger = new Float64Array(length);
              larger.set(this.more);
              this.more = larger;
            } else at = -1;
          }
          if (at >= 0) place[pixel] = this.count++;
        }
      }
      if (have) for (let i = 0; i < PER; i++) out[i] = this.more[at + k * PER + i];
      else {
        read(x, y, out);
        if (at >= 0) for (let i = 0; i < PER; i++) this.more[at + k * PER + i] = out[i];
      }
      k = (k + 1) % MORE;
    };
  }
}

const fields = new Map<string, Field>();
const seen = new Set<string>();
let turn = 0;

const taken = () => [...fields.values()].reduce((sum, f) => sum + f.bytes, 0);

/** The memory for a band called `name`; null when it is new or there is no room. */
export function fieldOf(name: string, width: number, y0: number, rows: number): Field | null {
  turn++;
  let field = fields.get(name);
  if (!field) {
    if (!seen.has(name)) {
      seen.add(name);
      if (seen.size > NAMES) seen.delete(seen.values().next().value!);
      return null;
    }
    for (const [key, f] of fields) if (turn - f.used > STALE) fields.delete(key);
    if (taken() + ((width + 2) * (rows + 2) * PER * BYTES + width * rows * 4) > MOST_BYTES) return null;
    field = new Field(width, y0, rows);
    fields.set(name, field);
  }
  field.used = turn;
  return field;
}
export const fieldRoom = () => MOST_BYTES - taken();
