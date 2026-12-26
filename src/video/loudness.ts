import { exactFps, valueAt, type Composition, type Layer } from './model';

/** How loud a layer is at a moment. The preview, the file and the timeline all take it from here. */

/** Left and right, 1 = as it is. */
export type Sides = readonly [left: number, right: number];

/** The part of the fades, 0..1; `frame` is counted from the beginning of the layer and may lie between two. */
export function fadeAt(l: Pick<Layer, 'length' | 'fadeIn' | 'fadeOut'>, frame: number, fps: number): number {
  const share = (frames: number, seconds = 0) => (seconds > 0 ? Math.min(1, Math.max(0, frames / fps / seconds)) : 1);
  return share(frame, l.fadeIn) * share(l.length - frame, l.fadeOut);
}

export const loudnessAt = (l: Layer, frame: number, fps: number) => (valueAt(l, 'volume', frame) / 100) * fadeAt(l, frame, fps);

/** The balance only takes away from one side, so in the middle nothing changes. */
export function sidesAt(l: Pick<Layer, 'values' | 'keys'>, frame: number): Sides {
  const pan = valueAt(l, 'pan', frame) / 100;
  return [Math.min(1, 1 - pan), Math.min(1, 1 + pan)];
}

/** Loudness of the track of a layer together with that of the composition. */
export const aroundOf = (comp: Composition, l: Pick<Layer, 'trackId'>) =>
  (((comp.volume ?? 100) / 100) * (comp.tracks.find((t) => t.id === l.trackId)?.volume ?? 100)) / 100;

/** The longest a fade may be, seconds: both together are not longer than the layer. */
export const longestFade = (comp: Composition, l: Layer, end: 'fadeIn' | 'fadeOut') =>
  Math.max(0, l.length / exactFps(comp.fps) - (l[end === 'fadeIn' ? 'fadeOut' : 'fadeIn'] ?? 0));
