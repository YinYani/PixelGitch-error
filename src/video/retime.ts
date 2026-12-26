import { layerEnd, perFrame, sourceFrames, splitLayers } from './edit';
import { stillEffects } from './effects';
import { retimeKeys, withKeys } from './keys';
import { exactFps, findComp, newId, valueAt, VALUE_KEYS, type Composition, type Layer, type LayerValues, type Project } from './model';
import { maskKeys } from './mask';
import { pathAt } from './maskPath';
import { backStep, holdsTime, isRemapped, momentAt, shownTime } from './time';

/** Changes of the time inside a layer: speed, direction, repeating, standing still and keys of time. */

/** Slower and faster than this no browser plays. */
export const SPEED_LIMITS = { min: 0.1, max: 10 };
/** A frame that is made to stand still stays this long. */
const FREEZE_SECONDS = 2;

/** Replaces a layer that became longer; those after it on its track give way. */
function replaceLayer(comp: Composition, next: Layer): Composition {
  const old = comp.layers.find((l) => l.id === next.id)!;
  const after = comp.layers.filter((l) => l.trackId === old.trackId && l.start >= layerEnd(old));
  const push = Math.max(0, layerEnd(next) - Math.min(Infinity, ...after.map((l) => l.start)));
  const layers = comp.layers.map((l) => (l.id === next.id ? next : push && after.includes(l) ? { ...l, start: l.start + push } : l));
  return { ...comp, layers, length: longEnough(comp, layers) };
}

/** A composition grows when its layers do not fit any more. */
const longEnough = (comp: Composition, layers: readonly Layer[]) => {
  const before = Math.max(0, ...comp.layers.map(layerEnd));
  const now = Math.max(0, ...layers.map(layerEnd));
  return now > before ? Math.max(comp.length, now) : comp.length;
};

/** Another speed for the same part of the source: the layer becomes longer or shorter, and its keys go along. */
export function setSpeed(p: Project, comp: Composition, l: Layer, speed: number): Composition {
  const old = l.speed ?? 1;
  if (holdsTime(l) || speed === old) return comp;
  const faster = { ...l, speed };
  const length = Math.max(1, Math.min(sourceFrames(p, comp, faster), Math.round((l.length * old) / speed)));
  return replaceLayer(
    comp,
    retimeKeys({ ...faster, length }, (at) => (at * length) / l.length),
  );
}

/** Repeats the part of the source that is used now; without it one round is left. */
export function setLoop(p: Project, comp: Composition, l: Layer, on: boolean): Composition {
  if (on === !!l.loop) return comp;
  const step = perFrame(comp, l);
  if (on) return replaceLayer(comp, { ...l, loop: { from: l.offset, to: l.offset + l.length * step } });
  const { from, to } = l.loop!;
  const once: Layer = { ...l, loop: undefined, offset: from };
  return replaceLayer(comp, { ...once, length: Math.max(1, Math.min(l.length, Math.round((to - from) / step), sourceFrames(p, comp, once))) });
}

/** Keys of time that change nothing yet: the first and the last frame show what they showed before. */
export function setRemap(p: Project, comp: Composition, l: Layer, on: boolean): Composition {
  if (l.freeze !== undefined || on === isRemapped(l)) return comp;
  const fps = exactFps(comp.fps);
  const inner = findComp(p, l.compId);
  if (on) {
    let last = l.length - 1;
    // Of a repeated part one round is taken.
    const { lap } = momentAt(l, l.start, fps);
    while (last > 0 && momentAt(l, l.start + last, fps).lap !== lap) last--;
    const key = (at: number) => ({ id: newId(), at, value: shownTime(l, l.start + at, fps, inner) });
    return replaceLayer(comp, withKeys(l, 'time', last ? [key(0), key(last)] : [key(0)]));
  }
  // It goes on from the moment its first frame shows.
  const begin = valueAt(l, 'time', 0);
  const step = perFrame(comp, l);
  const free = withKeys(l, 'time', []);
  const offset = Math.max(0, l.reverse ? begin + backStep(fps, inner) - l.length * step : begin);
  const next = { ...free, offset };
  return replaceLayer(comp, { ...next, length: Math.min(l.length, sourceFrames(p, comp, next)) });
}

/** Lets the frame under the playhead stand still for a while; what comes after it on its track gives way. */
export function freezeFrame(p: Project, comp: Composition, l: Layer, frame: number): { comp: Composition; made: string } | null {
  if (l.freeze !== undefined || frame < l.start || frame >= layerEnd(l)) return null;
  const fps = exactFps(comp.fps);
  const local = frame - l.start;
  const values = Object.fromEntries([...VALUE_KEYS, ...maskKeys(l.masks)].map((k) => [k, valueAt(l, k, local)])) as unknown as LayerValues;
  const still: Layer = {
    ...l,
    id: newId(),
    start: frame,
    length: Math.round(FREEZE_SECONDS * fps),
    offset: 0,
    speed: undefined,
    reverse: undefined,
    loop: undefined,
    keys: undefined,
    freeze: shownTime(l, frame, fps, findComp(p, l.compId)),
    values,
    masks: l.masks?.map((m) => (m.path ? { ...m, path: pathAt(l, m, local) } : m)),
    effects: stillEffects(l, local),
  };
  const cut = splitLayers(comp, new Set([l.id]), frame).comp;
  const layers = [...cut.layers.map((x) => (x.trackId === l.trackId && x.start >= frame ? { ...x, start: x.start + still.length } : x)), still];
  return { comp: { ...cut, layers, length: longEnough(comp, layers) }, made: still.id };
}
