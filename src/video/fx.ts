import { create } from 'zustand';
import type { Img } from '../effects/types';
import { Pool } from '../gif/pool';
import type { Chain } from './chain';

/** Effects Engine on the side of the page: gives the work to the workers of the GIF tab and remembers finished pictures. */

let pool: Pool | null = null;

/** Effects that could not be drawn, id → what they said. The panel shows it next to the effect. */
export const useBroken = create<{ broken: Record<string, string> }>(() => ({ broken: {} }));

function report(chain: Chain, broken: readonly [string, string][]): void {
  const now = useBroken.getState().broken;
  const next = { ...now };
  for (const { layer } of chain.steps) delete next[layer.uid];
  for (const [id, reason] of broken) next[id] = reason;
  if (JSON.stringify(now) !== JSON.stringify(next)) useBroken.setState({ broken: next });
}

/** Two sums over all pixels: equal pictures have the same name wherever they come from. */
function nameOf({ width, height, data }: Img): string {
  const words = new Uint32Array(data.buffer, data.byteOffset, data.byteLength >> 2);
  let a = 2166136261;
  let b = 5381;
  for (let i = 0; i < words.length; i++) {
    a = Math.imul(a ^ words[i], 16777619);
    b = (Math.imul(b, 33) + (words[i] ^ (a >>> 15))) | 0;
  }
  return `${width}x${height}:${a >>> 0}:${b >>> 0}`;
}

export class EffectCache {
  private items = new Map<string, { img: Promise<Img>; bytes: number }>();
  private bytes = 0;
  constructor(
    private readonly limit: number,
    /** An effect that cannot be drawn is an error rather than left out. */
    private readonly strict = false,
  ) {}

  /** The picture after all effects. The same work is never done twice while it is remembered. */
  run(chain: Chain): Promise<Img> {
    const key = `${nameOf(chain.base)}|${chain.clip?.id ?? ''}|${JSON.stringify(chain.steps)}`;
    let item = this.items.get(key);
    if (item) {
      this.items.delete(key);
      this.items.set(key, item);
      return item.img;
    }
    pool ??= new Pool();
    const img = pool.any('chain', chain).then(
      ({ img, broken }) => {
        report(chain, broken);
        if (this.strict && broken.length) throw new Error(broken[0][1]);
        return img;
      },
      (err: Error) => {
        report(
          chain,
          chain.steps.map(({ layer }) => [layer.uid, err.message]),
        );
        throw err;
      },
    );
    item = { img, bytes: 0 };
    this.items.set(key, item);
    const own = item;
    img.then(
      ({ data }) => {
        own.bytes = data.length;
        this.bytes += data.length;
        this.trim();
      },
      () => this.items.delete(key),
    );
    return img;
  }

  private trim(): void {
    for (const [key, { bytes }] of this.items) {
      if (this.bytes <= this.limit) return;
      // What is still in work has no size yet.
      if (!bytes) continue;
      this.items.delete(key);
      this.bytes -= bytes;
    }
  }
}
