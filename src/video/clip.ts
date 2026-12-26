import type { Img } from '../effects/types';
import type { Chain } from './chain';
import { Composer, layersAt } from './compose';
import { isDrawn } from './drawn';
import type { ParticleLayer } from './generate/kinds';
import { defaultValues, findAsset, findComp, layerSize, newComp, sourceSeconds, type Composition, type Layer, type LayerValues, type OwnKey, type Project } from './model';
import { Sources } from './sources';

/**
 * A whole clip in one small picture. Effects that choose colours or places take them from
 * here instead of from every frame, so the choice stays the same from the first frame to the last.
 */

type Clip = NonNullable<Chain['clip']>;

/** Moments that stand for a clip, as columns and rows. */
const [COLUMNS, ROWS] = [3, 2];
const MOMENTS = COLUMNS * ROWS;
const SIDE = 192;
const MOST = 24;

const PLACE = ['x', 'y', 'anchorX', 'anchorY', 'scaleX', 'scaleY', 'rotation', 'opacity', 'cropLeft', 'cropRight', 'cropTop', 'cropBottom'];

const clips = new Map<string, Promise<Clip | undefined>>();

/** Everything a composition shows, with the ones inside it. */
const contents = (p: Project, comp: Composition | undefined): string =>
  comp ? JSON.stringify(comp) + comp.layers.map((l) => (l.compId ? contents(p, findComp(p, l.compId)) : '')).join() : '';

/** The clip of a layer, or of everything below an adjustment layer. A colour has none: it never changes. */
export function clipOf(p: Project, comp: Composition, l: Layer): Promise<Clip | undefined> {
  if (l.kind === 'solid') return Promise.resolve(undefined);
  let shown: Composition;
  let id: string;
  /** Prepares the composition for one of the moments, 0..1. */
  let moment: (share: number) => [Composition, number];
  if (l.kind === 'adjust') {
    const below = comp.tracks.slice(comp.tracks.findIndex((t) => t.id === l.trackId) + 1);
    const ids = new Set(below.map((t) => t.id));
    shown = { ...comp, name: '', markers: [], tracks: below, layers: comp.layers.filter((x) => ids.has(x.trackId)) };
    id = contents(p, shown);
    moment = (share) => [shown, Math.floor(share * comp.length)];
  } else if (isDrawn(l)) {
    // Its effects work on the whole frame, so the clip is the frame with nothing else in it.
    const track = { id: l.trackId, kind: 'picture' as const, locked: false, hidden: false, solo: false };
    const bare: Layer = { ...l, name: '', effects: undefined, masks: undefined, blend: undefined };
    shown = { ...comp, name: '', markers: [], background: null, tracks: [track], layers: [bare] };
    id = contents(p, shown);
    moment = (share) => [shown, l.start + Math.floor(share * l.length)];
  } else if (l.gen) {
    // What it computes, without its place in the frame.
    const usual = defaultValues(comp.width / 2, comp.height / 2);
    const isPlace = (key: string) => PLACE.includes(key);
    const own = Object.fromEntries(Object.entries(l.values).map(([key, v]) => [key, isPlace(key) ? usual[key as OwnKey] : v])) as unknown as LayerValues;
    const keys = Object.fromEntries(Object.entries(l.keys ?? {}).filter(([key]) => !isPlace(key)));
    const bare: Layer = { ...l, name: '', effects: undefined, masks: undefined, blend: undefined, values: own, keys };
    const mask = l.gen.kind === 'particles' ? comp.layers.find((x) => x.id === (l.gen as ParticleLayer).mask?.layerId) : undefined;
    const track = { id: l.trackId, kind: 'picture' as const, locked: false, hidden: false, solo: false };
    shown = { ...comp, name: '', markers: [], background: null, tracks: [track], layers: [bare, ...(mask ? [mask] : [])] };
    id = contents(p, shown);
    moment = (share) => [shown, l.start + Math.floor(share * l.length)];
  } else {
    const { width, height } = layerSize(p, comp, l);
    const asset = findAsset(p, l.assetId);
    const seconds = l.kind === 'image' ? 0 : l.kind === 'gif' ? (asset?.duration ?? 0) : sourceSeconds(p, l);
    shown = newComp('', { width, height, background: null, tracks: [{ id: l.trackId, kind: 'picture', locked: false, hidden: false, solo: false }] });
    id = l.compId ? contents(p, findComp(p, l.compId)) : `asset:${l.assetId}`;
    // The whole source and not the used part of it, so that a cut changes nothing.
    const plain: Layer = { id: l.id, kind: l.kind, name: '', trackId: l.trackId, assetId: l.assetId, compId: l.compId, start: 0, length: 1, offset: 0, muted: true, values: defaultValues(width / 2, height / 2) };
    moment = (share) => [{ ...shown, layers: [{ ...plain, freeze: Number.isFinite(seconds) ? share * seconds : 0 }] }, 0];
  }
  let clip = clips.get(id);
  if (!clip) {
    clip = drawClip(p, shown, moment).catch(() => {
      clips.delete(id);
      return undefined;
    });
    clips.set(id, clip);
    if (clips.size > MOST) clips.delete(clips.keys().next().value!);
  }
  return clip;
}

async function drawClip(p: Project, { width, height }: Composition, moment: (share: number) => [Composition, number]): Promise<Clip> {
  const scale = Math.min(1, SIDE / Math.max(width, height));
  const [w, h] = [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
  const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const sources = new Sources();
  Object.assign(sources.computed, { scale, strict: true });
  const composer = new Composer(sources);
  const colours: Img = { width: w * COLUMNS, height: h * ROWS, data: new Uint8ClampedArray(w * h * 4 * MOMENTS) };
  const sums = new Float32Array(w * h * 4);
  try {
    for (let i = 0; i < MOMENTS; i++) {
      const [comp, at] = moment((i + 0.5) / MOMENTS);
      await sources.prepare(layersAt(p, comp, at).filter((x) => x.seen));
      await composer.draw(ctx, p, comp, at, scale);
      const { data } = ctx.getImageData(0, 0, w, h);
      const [left, top] = [(i % COLUMNS) * w, Math.floor(i / COLUMNS) * h];
      for (let y = 0; y < h; y++) colours.data.set(data.subarray(y * w * 4, (y + 1) * w * 4), ((top + y) * w * COLUMNS + left) * 4);
      for (let k = 0; k < data.length; k++) sums[k] += data[k] / MOMENTS;
    }
  } finally {
    sources.close();
  }
  return { id: `clip-${++count}`, colours, places: { width: w, height: h, data: new Uint8ClampedArray(sums) } };
}
let count = 0;
