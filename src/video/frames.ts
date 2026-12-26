import { laneCount } from '../gif/pool';
import { Composer } from './compose';
import type { EffectCache } from './fx';
import type { Sources } from './sources';

/** Several frames can be in work at a time while the workers draw their effects; each one has canvases of its own. */

export interface Slot {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  composer: Composer;
}

/** Pixels of all frames in work, at most. */
const MOST_PIXELS = 34e6;
export const slotCount = (width: number, height: number) => Math.max(2, Math.min(laneCount(), Math.floor(MOST_PIXELS / (width * height))));

export class FrameSlots {
  private readonly all: Slot[] = [];
  private readonly free: Slot[] = [];
  private readonly waiting: ((slot: Slot) => void)[] = [];

  constructor(
    private readonly sources: Sources,
    private readonly count: number,
    private readonly options: { reading?: boolean; effects?: EffectCache } = {},
  ) {}

  /** A free place for a frame, or null when all are in work. */
  tryTake(): Slot | null {
    const slot = this.free.pop();
    if (slot || this.all.length >= this.count) return slot ?? null;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: !!this.options.reading });
    if (!ctx) throw new Error('memory');
    const made = { canvas, ctx, composer: new Composer(this.sources, this.options.effects) };
    this.all.push(made);
    return made;
  }

  take(): Promise<Slot> {
    const slot = this.tryTake();
    return slot ? Promise.resolve(slot) : new Promise((resolve) => this.waiting.push(resolve));
  }

  give(slot: Slot): void {
    const next = this.waiting.shift();
    if (next) next(slot);
    else this.free.push(slot);
  }

  close(): void {
    for (const { canvas } of this.all) canvas.width = canvas.height = 0;
  }
}
