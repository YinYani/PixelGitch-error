import {
  exactFps,
  findComp,
  holds,
  isLocked,
  isSound,
  newId,
  newTrack,
  sourceSeconds,
  trackOf,
  type Composition,
  type Key,
  type Layer,
  type Project,
  type Track,
} from './model';
import { retimeKeys } from './keys';
import { holdsTime, isEndless, isTimed } from './time';

/** Changes of a composition on the timeline. Every function gives a new composition and leaves the old one as it was. */

export const layerEnd = (l: Layer) => l.start + l.length;
const overlaps = (l: Layer, start: number, length: number) => l.start < start + length && layerEnd(l) > start;
const trackKind = (l: Pick<Layer, 'kind'>): Track['kind'] => (isSound(l) ? 'sound' : 'picture');

export const isFree = (comp: Composition, trackId: string, start: number, length: number, but: ReadonlySet<string> = new Set()) =>
  !comp.layers.some((l) => l.trackId === trackId && !but.has(l.id) && overlaps(l, start, length));

const patchLayers = (comp: Composition, change: (l: Layer) => Layer): Composition => ({ ...comp, layers: comp.layers.map(change) });

/** Tracks that nothing lies on are taken away. */
const tidy = (comp: Composition): Composition => {
  const used = new Set(comp.layers.map((l) => l.trackId));
  return comp.tracks.every((t) => used.has(t.id)) ? comp : { ...comp, tracks: comp.tracks.filter((t) => used.has(t.id)) };
};

/** A new track over `above`; without it on top of its kind. Sound always stays below the pictures. */
function insertTrack(comp: Composition, kind: Track['kind'], above?: string): [Composition, string] {
  const track = newTrack(kind);
  const tracks = [...comp.tracks];
  let at = tracks.findIndex((t) => t.id === above && t.kind === kind);
  if (at < 0) at = kind === 'picture' ? 0 : tracks.length;
  tracks.splice(at, 0, track);
  return [{ ...comp, tracks }, track.id];
}

/** Puts a new layer on the wanted track, or on a new one when the place is taken. */
export function addLayer(comp: Composition, layer: Omit<Layer, 'trackId'>, trackId?: string): Composition {
  const track = comp.tracks.find((t) => t.id === trackId);
  const fits = track && track.kind === trackKind(layer) && !track.locked && isFree(comp, track.id, layer.start, layer.length);
  const [next, id] = fits ? [comp, track.id] : insertTrack(comp, trackKind(layer), trackId);
  return { ...next, layers: [...next.layers, { ...layer, trackId: id }], length: Math.max(next.length, layer.start + layer.length) };
}

/** Where dragged layers want to go. */
export interface Move {
  /** Frames. */
  by: number;
  /** The layer under the pointer and the track it was brought to; null = a new track on the outer edge. */
  lead?: { id: string; trackId: string | null };
}

/**
 * Moves layers in time and the one under the pointer also to another track. Where
 * the place is taken, the layer gets a new track, so nothing is ever covered.
 */
export function moveLayers(comp: Composition, ids: ReadonlySet<string>, { by, lead }: Move): Composition {
  const moved = comp.layers.filter((l) => ids.has(l.id) && !isLocked(comp, l));
  if (!moved.length) return comp;
  const shift = Math.max(by, -Math.min(...moved.map((l) => l.start)));
  let next = patchLayers(comp, (l) => (moved.includes(l) ? { ...l, start: l.start + shift } : l));
  for (const { id } of moved) {
    const l = next.layers.find((x) => x.id === id)!;
    const leads = lead?.id === id;
    const target = leads && lead.trackId ? next.tracks.find((t) => t.id === lead.trackId) : trackOf(next, l);
    const fits = target && target.kind === trackKind(l) && !target.locked ? target : trackOf(next, l)!;
    const wantsNew = leads && lead.trackId === null;
    if (!wantsNew && isFree(next, fits.id, l.start, l.length, new Set([id]))) {
      next = patchLayers(next, (x) => (x.id === id ? { ...x, trackId: fits.id } : x));
      continue;
    }
    const [wider, trackId] = insertTrack(next, trackKind(l), wantsNew ? undefined : fits.id);
    next = patchLayers(wider, (x) => (x.id === id ? { ...x, trackId } : x));
  }
  return tidy(next);
}

/** Seconds of the source that pass in one frame of the composition. */
export const perFrame = (comp: Composition, l: Pick<Layer, 'speed'>) => (l.speed ?? 1) / exactFps(comp.fps);

/** Moves one end of a layer to `frame`, as far as its source and its neighbours let it. */
export function trimLayer(p: Project, comp: Composition, id: string, edge: 'start' | 'end', frame: number): Composition {
  const layer = comp.layers.find((l) => l.id === id);
  if (!layer || isLocked(comp, layer)) return comp;
  const others = comp.layers.filter((l) => l.trackId === layer.trackId && l.id !== id);
  const end = layerEnd(layer);
  const step = perFrame(comp, layer);
  const endless = isEndless(layer) || !Number.isFinite(sourceSeconds(p, layer));
  // The source is hidden on both sides: before `offset` and after the used part. Backwards they change places.
  const hidden = {
    before: endless ? Infinity : Math.floor(layer.offset / step + 1e-6),
    after: endless ? Infinity : Math.max(0, sourceFrames(p, comp, layer) - layer.length),
  };
  /** `offset` when this many frames are taken from the beginning of the used part. */
  const skip = (frames: number) => {
    if (!isTimed(layer) || holdsTime(layer)) return layer.offset;
    const offset = layer.offset + frames * step;
    return endless ? offset : Math.max(0, offset);
  };
  if (edge === 'start') {
    const before = Math.max(0, ...others.filter((l) => layerEnd(l) <= layer.start).map(layerEnd));
    const first = Math.max(before, layer.start - (layer.reverse ? hidden.after : hidden.before));
    const start = Math.min(end - 1, Math.max(first, frame));
    const by = start - layer.start;
    const next = { ...layer, start, length: end - start, offset: layer.reverse ? layer.offset : skip(by) };
    // The keys keep their places on the timeline.
    const trimmed = retimeKeys(next, (at) => at - by);
    return patchLayers(comp, (l) => (l.id === id ? trimmed : l));
  }
  const after = Math.min(Infinity, ...others.filter((l) => l.start >= end).map((l) => l.start));
  const last = Math.min(after, end + (layer.reverse ? hidden.before : hidden.after));
  const to = Math.max(layer.start + 1, Math.min(last, frame));
  const offset = layer.reverse ? skip(end - to) : layer.offset;
  return patchLayers(comp, (l) => (l.id === id ? { ...l, length: to - l.start, offset } : l));
}

/** The longest a layer can be from its `offset` on. */
export const sourceFrames = (
  p: Project,
  comp: Composition,
  l: Pick<Layer, 'kind' | 'assetId' | 'compId' | 'offset' | 'speed' | 'loop' | 'freeze' | 'keys'>,
) => (isEndless(l) ? Infinity : Math.max(1, Math.floor((sourceSeconds(p, l) - l.offset) / perFrame(comp, l) + 1e-3)));

/** Cuts the layers in two at `frame`; `made` are the right halves. */
export function splitLayers(comp: Composition, ids: ReadonlySet<string>, frame: number): { comp: Composition; made: string[] } {
  const made: string[] = [];
  const groups = new Map<string, string>();
  const layers = comp.layers.flatMap((l) => {
    if (!ids.has(l.id) || isLocked(comp, l) || frame <= l.start || frame >= layerEnd(l)) return [l];
    const left = frame - l.start;
    // The right halves of a group are a group of their own.
    if (l.group && !groups.has(l.group)) groups.set(l.group, newId());
    // The half that is shown first has the beginning of the source; backwards it is the other one.
    const skipped = (frames: number) => (isTimed(l) && !holdsTime(l) ? l.offset + frames * perFrame(comp, l) : l.offset);
    const right: Layer = {
      ...l,
      id: newId(),
      start: frame,
      length: l.length - left,
      offset: l.reverse ? l.offset : skipped(left),
      group: l.group && groups.get(l.group),
      // Each half keeps the fade of its own outer end.
      fadeIn: undefined,
    };
    made.push(right.id);
    return [{ ...l, length: left, offset: l.reverse ? skipped(l.length - left) : l.offset, fadeOut: undefined }, retimeKeys(right, (at) => at - left)];
  });
  return { comp: made.length ? { ...comp, layers } : comp, made };
}

/** Copies right after the originals; where there is no room they get tracks of their own. */
export function duplicateLayers(comp: Composition, ids: ReadonlySet<string>): { comp: Composition; made: string[] } {
  const made: string[] = [];
  const groups = new Map<string, string>();
  const chosen = comp.layers.filter((x) => ids.has(x.id) && !isLocked(comp, x));
  /** A copy begins where its layer ends; a group goes behind itself as a whole. */
  const shift = (l: Layer) => {
    const together = l.group ? chosen.filter((x) => x.group === l.group) : [l];
    return Math.max(...together.map(layerEnd)) - Math.min(...together.map((x) => x.start));
  };
  let next = comp;
  for (const l of chosen) {
    if (l.group && !groups.has(l.group)) groups.set(l.group, newId());
    const copy = { ...l, id: newId(), start: l.start + shift(l), group: l.group && groups.get(l.group) };
    made.push(copy.id);
    next = addLayer(next, copy, l.trackId);
  }
  return { comp: next, made };
}

export function removeLayers(comp: Composition, ids: ReadonlySet<string>): Composition {
  const layers = comp.layers.filter((l) => !ids.has(l.id) || isLocked(comp, l));
  return layers.length === comp.layers.length ? comp : tidy({ ...comp, layers });
}

/** Changes the place of a whole track; -1 = one up. */
export function moveTrack(comp: Composition, id: string, step: -1 | 1): Composition {
  const tracks = [...comp.tracks];
  const at = tracks.findIndex((t) => t.id === id);
  const to = at + step;
  if (at < 0 || !tracks[to] || tracks[to].kind !== tracks[at].kind) return comp;
  [tracks[at], tracks[to]] = [tracks[to], tracks[at]];
  return { ...comp, tracks };
}

/** Another speed: everything keeps its place in seconds. */
export function changeFps(comp: Composition, fps: number): Composition {
  const k = exactFps(fps) / exactFps(comp.fps);
  const at = (frame: number) => Math.round(frame * k);
  // Both ends are rounded apart, so neighbours stay neighbours. Layers that would be shorter
  // than a frame keep one, and then the next ones on their track make room.
  const ends = new Map<string, number>();
  const made = new Map<string, Layer>();
  for (const l of [...comp.layers].sort((a, b) => a.start - b.start)) {
    const start = Math.max(at(l.start), ends.get(l.trackId) ?? 0);
    const length = Math.max(1, at(layerEnd(l)) - start);
    ends.set(l.trackId, start + length);
    made.set(l.id, { ...retimeKeys(l, (key) => at(l.start + key) - start), start, length });
  }
  return {
    ...comp,
    fps,
    length: Math.max(1, at(comp.length)),
    markers: [...new Set(comp.markers.map(at))],
    layers: comp.layers.map((l) => made.get(l.id)!),
  };
}

/** Another size: the layers keep their place against the middle. */
export function changeSize(comp: Composition, width: number, height: number): Composition {
  const [dx, dy] = [(width - comp.width) / 2, (height - comp.height) / 2];
  const shift = (keys: readonly Key[] | undefined, by: number) => keys?.map((k) => ({ ...k, value: k.value + by }));
  const layers = comp.layers.map((l) => {
    if (isSound(l)) return l;
    const keys = l.keys && { ...l.keys, ...(l.keys.x && { x: shift(l.keys.x, dx) }), ...(l.keys.y && { y: shift(l.keys.y, dy) }) };
    return { ...l, values: { ...l.values, x: l.values.x + dx, y: l.values.y + dy }, keys };
  });
  return { ...comp, width, height, layers };
}

/** The nearest of the given places within `reach` frames, as the shift that leads to it. */
export function snapShift(edges: readonly number[], places: readonly number[], reach: number): { shift: number; at: number } | null {
  let best: { shift: number; at: number } | null = null;
  for (const edge of edges) {
    for (const at of places) {
      const shift = at - edge;
      if (Math.abs(shift) <= reach && (!best || Math.abs(shift) < Math.abs(best.shift))) best = { shift, at };
    }
  }
  return best;
}

/** Everything a dragged edge may stick to. */
export const snapPlaces = (comp: Composition, playhead: number, but: ReadonlySet<string>): number[] => [
  0,
  comp.length,
  playhead,
  ...comp.markers,
  ...comp.layers.filter((l) => !but.has(l.id)).flatMap((l) => [l.start, layerEnd(l)]),
];

export const replaceComp = (p: Project, comp: Composition): Project => ({ ...p, comps: p.comps.map((c) => (c.id === comp.id ? comp : c)) });

/** Compositions that may be put into `id`: not itself and nothing that already holds it. */
export const nestable = (p: Project, id: string) => p.comps.filter((c) => !holds(p, c.id, id));

/** A nested composition became shorter: layers that show it cannot be longer. */
export function fitNested(p: Project, id: string): Project {
  if (!findComp(p, id)) return p;
  return {
    ...p,
    comps: p.comps.map((comp) =>
      comp.layers.some((l) => l.compId === id)
        ? patchLayers(comp, (l) => (l.compId === id ? { ...l, length: Math.min(l.length, sourceFrames(p, comp, l)) } : l))
        : comp,
    ),
  };
}
