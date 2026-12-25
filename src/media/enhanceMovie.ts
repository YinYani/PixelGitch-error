import type { Img } from '../effects/types';
import { laneCount, Pool } from '../gif/pool';
import type { SourceImage } from '../store/ui';
import { openAi } from './ai';
import { convertAnimation, readMovement, writeAnimation, type Movement, type MoveOptions } from './animation';
import { under } from './convert';
import { effectsFilm, movingGround, stillGround, type EffectsPlan } from './effectsFilm';
import { MAX_OUTPUT_PIXELS, type EnhanceSettings, type UpscaleFactor } from './enhance';
import { openImage } from './image';
import { deviceGb, runTask } from './queue';
import { countFrames } from './sniff';

export type MovieFormat = 'gif' | 'webp';

/** Limits of a moving result: one frame, and all of them together on a computer with 8 GB. */
const MAX_FRAME_PIXELS = 16_000_000;
const MAX_MOVIE_PIXELS = 800_000_000;
/** Memory for frames in work, and what one pixel of a result takes on the way into the file. */
const WORK_BYTES = 768 * 1024 * 1024;
const PIXEL_BYTES = 30;
/** The same when several effects are laid on it. */
const EFFECT_PIXEL_BYTES = 60;
/** Browsers do not write a wider or higher WebP. */
const MAX_SIDE = 16383;
/** Rough time to pack one pixel into a file. */
const PACK_MS = 0.0004;

const outputPixels = (source: SourceImage, factor: number) => source.width * source.height * factor ** 2;

/** Frames that fit into the memory for work at the same time. */
const framesAtOnce = (source: SourceImage, factor: number, pixelBytes = PIXEL_BYTES) =>
  Math.max(1, Math.min(8, Math.floor(WORK_BYTES / (Math.max(1, outputPixels(source, factor)) * pixelBytes))));

/** Whether a result `factor` times larger would not fit; `movement` is null for a still result. */
export function isTooBig(source: SourceImage, factor: number, movement: Movement | null | undefined, withEffects = false): boolean {
  const pixels = outputPixels(source, factor);
  if (!movement) return pixels > MAX_OUTPUT_PIXELS;
  return (
    pixels > MAX_FRAME_PIXELS ||
    (withEffects && pixels * EFFECT_PIXEL_BYTES > WORK_BYTES) ||
    Math.max(source.width, source.height) * factor > MAX_SIDE ||
    pixels * movement.frames > (MAX_MOVIE_PIXELS * Math.min(8, deviceGb())) / 8
  );
}

/** Seconds for all frames, judged by the time one of them took. */
export function movieSeconds(source: SourceImage, factor: number, movement: Movement, frameMs: number, aiMs: number): number {
  const cores = Math.min(4, framesAtOnce(source, factor), Math.max(1, (navigator.hardwareConcurrency || 2) - 1));
  return (movement.frames * (aiMs + (frameMs + outputPixels(source, factor) * PACK_MS) / cores)) / 1000;
}

/**
 * Seconds for a result with effects. `effectMs` is the time of all the effects on one pixel;
 * a still picture is already improved, a moving one is improved frame by frame on the way.
 */
export function effectsSeconds(
  source: SourceImage,
  factor: number,
  plan: EffectsPlan,
  effectMs: number,
  movement: Movement | null,
  frameMs: number,
  aiMs: number,
): number {
  const cores = Math.min(laneCount(), framesAtOnce(source, factor, EFFECT_PIXEL_BYTES));
  const drawing = (plan.frames * outputPixels(source, factor) * (effectMs + PACK_MS)) / cores / 1000;
  if (!movement) return drawing;
  const improved = { ...movement, frames: Math.min(movement.frames, plan.frames) };
  return drawing + movieSeconds(source, factor, improved, frameMs, aiMs);
}

/** A network enlarges 4 times at most; ordinary enlarging does the rest. */
export const aiScale = (upscale: UpscaleFactor) => (upscale === 8 ? 4 : upscale);
/** What is left to do after the network. */
export const afterAi = (s: EnhanceSettings): EnhanceSettings => ({ ...s, upscale: s.upscale === 8 ? 2 : 1 });

export const enhancedName = (source: SourceImage) => `${source.name.replace(/(-enhanced)?\.[^.]+$/, '') || 'image'}-enhanced`;

interface MovieJob {
  source: SourceImage;
  /** null for a still picture, which can only move with effects. */
  movement: Movement | null;
  settings: EnhanceSettings;
  /** Id of a network, or null. */
  ai: string | null;
  format: MovieFormat;
  /** `still` is the finished picture under the effects when the source does not move. */
  effects: { plan: EffectsPlan; still: Img | null } | null;
}

interface MovieEvents {
  download: (value: number) => void;
  /** Frames that are ready, and the share of the whole work from 0 to 1. */
  progress: (done: number, share: number) => void;
}

/**
 * Improves every frame and puts them together with the times of the original.
 * Effects are drawn last, on the improved and enlarged frames: they stay sharp, are not
 * taken for noise, and a still picture is improved only once.
 */
export async function enhanceMovie(
  { source, movement, settings, ai, format, effects }: MovieJob,
  signal: AbortSignal,
  on: MovieEvents,
): Promise<{ image: SourceImage; after: Movement }> {
  const factor = settings.upscale;
  const wanted = effects?.plan ?? movement!;
  const { frames } = wanted;
  const still = effects?.still ?? null;
  const net = ai && !still ? await openAi(ai, signal, on.download) : null;
  const pool = new Pool();
  const stop = () => pool.close();
  signal.addEventListener('abort', stop);
  try {
    const rest = net ? afterAi(settings) : settings;
    const atOnce = framesAtOnce(source, factor, effects ? EFFECT_PIXEL_BYTES : PIXEL_BYTES);
    let done = 0;
    let most = 0;
    const tell = (part: number) => {
      most = Math.max(most, Math.min(1, (done + part) / frames));
      on.progress(done, most);
    };
    const make = async (frame: ImageData): Promise<Img> => {
      const img = net ? (await net.run(frame, aiScale(factor), tell)).img : frame;
      return under(signal, runTask({ kind: 'enhance', img, settings: rest }));
    };
    const options: MoveOptions = {
      width: source.width * factor,
      height: source.height * factor,
      fill: null,
      quality: 95,
      lossless: false,
      atOnce: net ? Math.min(2, atOnce) : atOnce,
    };
    const pack = async (type: MovieFormat) => {
      done = most = 0;
      tell(0);
      const ready = () => {
        done++;
        tell(0);
      };
      if (!effects) return convertAnimation(source, type, { ...options, make }, signal, ready);
      const ground = still ? stillGround(still) : await movingGround(source, make);
      try {
        return await writeAnimation(effectsFilm(effects.plan, ground, pool), type, options, signal, ready);
      } finally {
        ground.close();
      }
    };
    let type = format;
    let bytes = await pack(type);
    if (!bytes && type === 'webp') {
      // This browser cannot write WebP.
      type = 'gif';
      bytes = await pack(type);
    }
    if (!bytes) throw new Error('animation');
    const blob = new Blob([bytes], { type: `image/${type}` });
    // A browser that cannot take animations apart can still count the frames.
    const after = (await readMovement(blob, blob.type)) ?? { frames: countFrames(bytes), ms: wanted.ms };
    if (after.frames !== frames) throw new Error(`${after.frames} / ${frames} frames`);
    const image = await openImage(blob, `${enhancedName(source)}.${type}`, source);
    return { image: effects ? { ...image, hasGifEffects: true } : image, after };
  } finally {
    signal.removeEventListener('abort', stop);
    pool.close();
    net?.close();
  }
}
