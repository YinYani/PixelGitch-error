import { PIPELINE } from '../effects/registry';
import { distortParams } from '../effects/strength';
import { shrink } from '../effects/texture';
import type { Ctx, Img } from '../effects/types';
import type { Settings } from '../store/settings';
import { normalizeParams } from './params';
import { PREVIEW_MAX_SIDE } from './source';

/** Long side (px) that size parameters are expressed against. */
export const REFERENCE_SIDE = 1000;

function makeCtx(src: Img, settings: Settings) {
  const hybrid = Number.isFinite(settings.hybrid) ? settings.hybrid : 50;
  return {
    scale: Math.max(src.width, src.height) / REFERENCE_SIDE,
    seed: settings.seed,
    g: settings.global / 50,
    h: Math.min(1, Math.max(0, hybrid / 100)),
    curves: settings.curves,
  };
}

/**
 * Runs all enabled effects on `src` in the fixed pipeline order and returns a
 * new image. `src` is never modified, so the same source can be re-rendered on
 * every parameter change. Parameters are normalised before every effect.
 *
 * Stages: Image Input -> (per effect: analysis, pixel mapping, spatial/geometric
 * transformation, colour transformation, noise, composition/blending, post) ->
 * Image Output.
 */
export function renderPipeline(src: Img, settings: Settings): Img {
  const img = runEffects(src, settings);
  return img === src ? { width: src.width, height: src.height, data: new Uint8ClampedArray(src.data) } : img;
}

/** The effect that picks its colours from the whole picture: a tiny difference can turn the choice. */
const PICKS_COLOURS = 'quantize';

/** Runs the effects in order; with `until`, only those before it. */
function runEffects(src: Img, settings: Settings, until?: string): Img {
  const ctx: Ctx = makeCtx(src, settings);
  const size = Math.max(src.width, src.height) / PREVIEW_MAX_SIDE;
  let img: Img = src;
  for (const def of PIPELINE) {
    if (def.id === until) break;
    const st = settings.effects[def.id];
    if (!st?.enabled) continue;
    // A picture larger than the preview takes the colours the preview shows.
    ctx.guide = def.id === PICKS_COLOURS && size > 1 ? runEffects(shrink(src, size), settings, def.id) : undefined;
    const params = normalizeParams(def.params, st.params);
    img = def.fn(img, distortParams(def.id, def.params, params, ctx.g), ctx);
  }
  return img;
}

interface CacheEntry {
  key: string;
  result: Img;
}

/** Small per-source LRU of rendered results (used by the live preview). */
const RENDER_CACHE_LIMIT = 8;
const renderCache = new WeakMap<Img, CacheEntry[]>();

/**
 * Memoised variant of `renderPipeline` for interactive preview. Keyed by the
 * full serialised settings, so mutating or undoing/redoing settings is safe.
 * The returned image is shared and must be treated as read-only.
 */
export function renderPipelineCached(src: Img, settings: Settings): Img {
  const key = JSON.stringify(settings);
  let entries = renderCache.get(src);
  if (!entries) {
    entries = [];
    renderCache.set(src, entries);
  }
  for (let i = 0; i < entries.length; i++) {
    if (entries[i].key === key) {
      const hit = entries[i];
      if (i > 0) {
        entries.splice(i, 1);
        entries.unshift(hit);
      }
      return hit.result;
    }
  }
  const result = renderPipeline(src, settings);
  entries.unshift({ key, result });
  if (entries.length > RENDER_CACHE_LIMIT) entries.length = RENDER_CACHE_LIMIT;
  return result;
}
