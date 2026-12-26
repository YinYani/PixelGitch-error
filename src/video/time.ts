import { exactFps, valueAt, type Composition, type Layer } from './model';

/** Which moment of its source a layer shows. Speed, running backwards, repeating, standing still and keys of time all live here. */

/** Which part of a frame is shown: a little after its beginning, so that rounding never gives the one before. */
const INSIDE = 0.22;

/** Layers whose source goes on by itself. */
export const isTimed = (l: Pick<Layer, 'kind'>) => !['image', 'solid', 'text', 'shape', 'adjust'].includes(l.kind);
export const isRemapped = (l: Pick<Layer, 'keys'>) => !!l.keys?.time?.length;
/** Its place in the source does not follow from `offset`. */
export const holdsTime = (l: Pick<Layer, 'freeze' | 'keys'>) => l.freeze !== undefined || isRemapped(l);
/** It may be as long as one likes. */
export const isEndless = (l: Pick<Layer, 'freeze' | 'keys' | 'loop'>) => holdsTime(l) || !!l.loop;
/** It runs like its source, at the same speed and as loud all the time. */
export const isPlain = (l: Layer) =>
  !isEndless(l) && !l.reverse && (l.speed ?? 1) === 1 && !l.keys?.volume && !l.keys?.pan && !l.values.pan && !l.fadeIn && !l.fadeOut;

export interface Moment {
  /** Seconds of the source. */
  time: number;
  /** Seconds of the source for a second of the composition; below 0 it runs backwards. */
  rate: number;
  /** Which round of a repeated part it is. */
  lap: number;
  /** `time` is the end of the shown piece rather than its beginning. */
  back: boolean;
}

/** The moment of the source at frame `at` of a composition with `fps` frames a second. */
export function momentAt(l: Layer, at: number, fps: number): Moment {
  const frame = at - l.start;
  if (l.freeze !== undefined) return { time: l.freeze, rate: 0, lap: 0, back: false };
  if (isRemapped(l)) {
    const time = valueAt(l, 'time', frame);
    const step = 0.25;
    return { time, rate: ((valueAt(l, 'time', frame + step) - time) / step) * fps, lap: 0, back: false };
  }
  const speed = l.speed ?? 1;
  const back = !!l.reverse;
  let time = l.offset + ((back ? l.length - frame : frame) * speed) / fps;
  let lap = 0;
  if (l.loop) {
    const { from, to } = l.loop;
    const rounds = (time - from) / (to - from);
    const round = back ? Math.ceil(rounds - 1e-6) - 1 : Math.floor(rounds + 1e-6);
    time -= round * (to - from);
    lap = back ? -round : round;
  }
  return { time, rate: back ? -speed : speed, lap, back };
}

/** The moment to ask a video for, so that it shows the right frame. */
export const pictureTime = (m: Moment, fps: number) => Math.max(0, m.time + (m.back ? -INSIDE : INSIDE) / fps);

/** The frame of the composition inside a layer; it may lie between two when the speeds differ. `heard` = for the sound, which has no frames. */
export function innerFrame(inner: Composition, m: Moment, heard = false): number {
  const frame = m.time * exactFps(inner.fps) - (m.back && !heard ? 1 : 0) + 1e-6;
  return Math.max(0, Math.min(inner.length - 1e-6, frame));
}

/** Frames until a repeated part begins again; Infinity when it does not. */
export const untilNextLap = (l: Layer, m: Moment, fps: number) =>
  l.loop && !holdsTime(l) && m.rate > 0 ? ((l.loop.to - m.time) / m.rate) * fps : Infinity;

/** What a key of time or a standing layer has to hold to show the same picture as the layer does at `at`. */
export function shownTime(l: Layer, at: number, fps: number, inner?: Composition): number {
  const m = momentAt(l, at, fps);
  if (inner) return Math.max(0, innerFrame(inner, m) - 1e-6) / exactFps(inner.fps);
  return Math.max(0, pictureTime(m, fps) - INSIDE / fps);
}

/** How far before `Moment.time` of a layer that runs backwards its `shownTime` lies. */
export const backStep = (fps: number, inner?: Composition) => (inner ? 1 / exactFps(inner.fps) : (2 * INSIDE) / fps);
