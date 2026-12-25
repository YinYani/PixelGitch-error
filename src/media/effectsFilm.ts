import type { Img } from '../effects/types';
import { frameDelays } from '../gif/encode';
import { fitSpeed, type Layer } from '../gif/layers';
import { Pool } from '../gif/pool';
import { frameAt } from '../gif/source';
import { frameCount, limited, ownTiming, trimRange, type GifWork } from '../store/gif';
import type { SourceImage } from '../store/ui';
import { frameReader, openAnimation, type Film, type Movement } from './animation';
import { flatten } from './convert';

/** What GIF Effects would draw for a picture: the layers and the timeline. */
export interface EffectsPlan extends Movement {
  layers: Layer[];
  seed: number;
  fps: number;
  /** Frames of the whole loop; `frames` of them are left after cutting, from `first` on. */
  count: number;
  first: number;
  /** Rounds after the first one; null = forever. */
  repeats: number | null;
  /** Colour under empty places, or null to keep them. */
  fill: string | null;
}

/** null = no effect is switched on. `movement` is null for a still picture. */
export function effectsPlan(
  { layers, settings, timed }: Pick<GifWork, 'layers' | 'settings' | 'timed'>,
  movement: Movement | null,
): EffectsPlan | null {
  const active = layers.filter((l) => l.enabled && l.opacity > 0);
  if (!active.length) return null;
  // GIF Effects takes over the length of a moving picture when it is opened there; here it may not have been yet.
  const s = movement && !timed ? limited({ ...settings, ...ownTiming({ durationMs: movement.ms, total: movement.frames }) }) : settings;
  const count = frameCount(s);
  const [first, end] = trimRange(s);
  return {
    layers: fitSpeed(active, count),
    seed: s.seed,
    fps: s.fps,
    count,
    first,
    frames: end - first,
    ms: ((end - first) * 1000) / s.fps,
    repeats: !s.loop ? 0 : s.loopCount || null,
    fill: s.matte,
  };
}

/** Gives the picture that lies under the effects at loop time t. */
interface Ground {
  at: (t: number) => Promise<Img>;
  close: () => void;
}

export const stillGround = (img: Img): Ground => ({ at: async () => img, close: () => {} });

/** Every frame is improved only once, however many frames of the result show it. */
export async function movingGround(source: SourceImage, make: (frame: ImageData) => Promise<Img>): Promise<Ground> {
  const from = await openAnimation(source.original, `image/${source.format}`);
  if (!from) throw new Error('animation');
  const begins: number[] = [];
  let ms = 0;
  for (let i = 0; i < from.frames; i++) {
    begins.push(ms);
    ms += await from.read(i);
  }
  const starts = begins.map((v) => v / ms);
  const { width, height } = source;
  const read = frameReader(from, source, { width, height, fill: null, quality: 100, lossless: false, make });
  let last: { index: number; img: Promise<Img> } | null = null;
  return {
    at: (t) => {
      const index = frameAt(starts, t);
      if (last?.index !== index) last = { index, img: read(index).then(({ img }) => img) };
      return last.img;
    },
    close: from.close,
  };
}

/** The effects of `plan` drawn over `ground`, frame by frame. */
export function effectsFilm({ layers, seed, fps, count, first, frames, repeats, fill }: EffectsPlan, ground: Ground, pool: Pool): Film {
  const times = frameDelays(frames, 1000 / fps).map((delay) => delay * 10);
  return {
    frames,
    repeats: repeats ?? Infinity,
    time: (i) => times[i],
    read: async (i) => {
      const t = (first + i) / count;
      const img = await pool.any('frame', { base: await ground.at(t), layers, seed, t });
      return { img: fill ? flatten(img, fill) : img, ms: times[i] };
    },
  };
}
