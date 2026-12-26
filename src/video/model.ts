import type { BlendMode } from './blend';
import { easeAt, type Ease } from './curve';
import { MASK_LIMITS, maskKeys, readMaskKey, type Mask, type MaskKey, type MaskPath } from './mask';
import { DRAWN_LIMITS, DRAWN_START, type Drawn, type DrawnValues } from './drawn';
import { drawnSize } from './drawnDraw';
import { effectKeys, effectLimits, effectNumber, isEffectKey, type EffectKey, type LayerEffect } from './effects';
import type { Gen, GenKind } from './generate/kinds';
import { GEN_DEFAULTS, GEN_LIMITS, type GenValues } from './generate/values';

/**
 * A Video Studio project: plain data only, so that it can be undone, copied and
 * saved. The files themselves live in media.ts. Places on the timeline are whole
 * frames of the composition; places inside a source are seconds.
 */

export type AssetKind = 'video' | 'image' | 'gif' | 'audio';

export interface Asset {
  id: string;
  kind: AssetKind;
  name: string;
  /** 0 for sound. */
  width: number;
  height: number;
  /** Seconds; 0 = no length of its own. */
  duration: number;
  hasSound: boolean;
  bytes: number;
}

/** `adjust` has no picture of its own: its effects change everything below it. */
export type LayerKind = AssetKind | 'solid' | 'comp' | 'text' | 'shape' | 'adjust' | GenKind;

/** Everything about a layer that is a number and may be animated. */
export interface LayerValues extends DrawnValues, GenValues {
  /** Place of the anchor in the composition, px. */
  x: number;
  y: number;
  /** % */
  scaleX: number;
  scaleY: number;
  /** Degrees. */
  rotation: number;
  /** % */
  opacity: number;
  /** The point it turns around, % of its own size. */
  anchorX: number;
  anchorY: number;
  /** % cut off from each side. */
  cropLeft: number;
  cropRight: number;
  cropTop: number;
  cropBottom: number;
  /** % */
  volume: number;
  /** Balance, %: -100 = only the left side, 100 = only the right one. */
  pan: number;
  /** The moment of the source that is shown, seconds. Only its keys count: with them they lead the layer through its source. */
  time: number;
  /** Numbers of its masks. */
  [mask: MaskKey]: number;
}
/** Values that every layer has. */
export type OwnKey = Exclude<keyof LayerValues, MaskKey>;
export type ValueKey = OwnKey | MaskKey | EffectKey;

/** A value at a moment. */
export interface Key {
  id: string;
  /** Whole frames from the beginning of the layer. After a cut it may lie outside of the layer. */
  at: number;
  value: number;
  /** The way to the next key; without it a straight line. */
  ease?: Ease;
  /** A key of the form of a mask: the form itself. */
  shape?: MaskPath;
}
/** Animated values: lists that are never empty and go by time. */
export type LayerKeys = { readonly [K in OwnKey]?: readonly Key[] } & { readonly [other: MaskKey | EffectKey]: readonly Key[] };

export interface Layer extends Drawn {
  id: string;
  kind: LayerKind;
  name: string;
  trackId: string;
  /** First frame on the timeline. */
  start: number;
  /** Frames on the timeline. */
  length: number;
  /** Where the part of the source used by the layer begins, seconds. */
  offset: number;
  /** 1 or nothing = as it is, 2 = twice as fast. */
  speed?: number;
  /** The used part runs from its end to its beginning. */
  reverse?: boolean;
  /** This part of the source is shown again and again, seconds. */
  loop?: { from: number; to: number };
  /** The layer stands still at this moment of its source, seconds. */
  freeze?: number;
  assetId?: string;
  /** The composition shown inside this layer. */
  compId?: string;
  color?: string;
  /** What a fractal, a background or particles are made of. */
  gen?: Gen;
  muted: boolean;
  /** Seconds in which the sound comes up from silence and goes back to it. */
  fadeIn?: number;
  fadeOut?: number;
  /** Layers with the same group are selected and moved together. */
  group?: string;
  /** Values that do not change; `keys` go before them. */
  values: LayerValues;
  keys?: LayerKeys;
  /** From the first to the last; each one joins those before it. */
  masks?: readonly Mask[];
  /** Nothing = normal. */
  blend?: BlendMode;
  /** The first one is applied first. */
  effects?: readonly LayerEffect[];
}

export interface Track {
  id: string;
  kind: 'picture' | 'sound';
  locked: boolean;
  hidden: boolean;
  solo: boolean;
  /** Pictures: the sound of the track is off, or it is the only one heard. Sound tracks have `hidden` and `solo` for it. */
  silent?: boolean;
  soundSolo?: boolean;
  /** Loudness of the whole track, %; nothing = 100. */
  volume?: number;
}

export interface Composition {
  id: string;
  name: string;
  width: number;
  height: number;
  fps: number;
  /** Frames. */
  length: number;
  /** null = transparent. */
  background: string | null;
  /** From top to bottom; the first one lies over the others. */
  tracks: Track[];
  layers: Layer[];
  /** Frames, in their order. */
  markers: number[];
  /** Loudness of the whole composition, %; nothing = 100. */
  volume?: number;
}

export interface Project {
  version: 1;
  assets: Asset[];
  comps: Composition[];
}

export const newId = () => crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

export const LIMITS = {
  side: { min: 16, max: 4096 },
  /** Seconds. */
  duration: { min: 0.1, max: 4 * 3600 },
} as const;

export const FPS_LIST = [10, 12, 15, 23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60];

/** The exact speed: 29.97 is really 30000/1001. */
export const fpsParts = (fps: number): [number, number] => (Number.isInteger(fps) ? [fps, 1] : [Math.round(fps) * 1000, 1001]);
export const exactFps = (fps: number) => fpsParts(fps)[0] / fpsParts(fps)[1];

export const SIZE_PRESETS: [width: number, height: number][] = [
  [1920, 1080],
  [1080, 1920],
  [1080, 1080],
  [2560, 1440],
  [3840, 2160],
];

/** A picture, a colour or a composition added by hand stays this long. */
export const STILL_SECONDS = 5;

export const defaultValues = (x: number, y: number): LayerValues => ({
  x,
  y,
  scaleX: 100,
  scaleY: 100,
  rotation: 0,
  opacity: 100,
  anchorX: 50,
  anchorY: 50,
  cropLeft: 0,
  cropRight: 0,
  cropTop: 0,
  cropBottom: 0,
  volume: 100,
  pan: 0,
  time: 0,
  ...DRAWN_START,
  ...GEN_DEFAULTS,
});

export const VALUE_LIMITS: Record<OwnKey, { min: number; max: number }> = {
  x: { min: -16384, max: 16384 },
  y: { min: -16384, max: 16384 },
  scaleX: { min: -2000, max: 2000 },
  scaleY: { min: -2000, max: 2000 },
  rotation: { min: -3600, max: 3600 },
  opacity: { min: 0, max: 100 },
  anchorX: { min: -100, max: 200 },
  anchorY: { min: -100, max: 200 },
  cropLeft: { min: 0, max: 99 },
  cropRight: { min: 0, max: 99 },
  cropTop: { min: 0, max: 99 },
  cropBottom: { min: 0, max: 99 },
  volume: { min: 0, max: 200 },
  pan: { min: -100, max: 100 },
  time: { min: 0, max: LIMITS.duration.max },
  ...DRAWN_LIMITS,
  ...GEN_LIMITS,
};
export const VALUE_KEYS = Object.keys(VALUE_LIMITS) as OwnKey[];
/** Every value of a layer, those of its masks and effects too. */
export const valueKeys = (l: Pick<Layer, 'masks' | 'effects'>): ValueKey[] => [...VALUE_KEYS, ...maskKeys(l.masks), ...effectKeys(l)];
export const valueLimits = (l: Pick<Layer, 'effects'>, key: ValueKey): { min: number; max: number } => {
  if (isEffectKey(key)) return effectLimits(l, key);
  const mask = readMaskKey(key);
  return mask ? MASK_LIMITS[mask.value] : VALUE_LIMITS[key as OwnKey];
};

export const within = (v: number, { min, max }: { min: number; max: number }) => Math.min(max, Math.max(min, v));

/** The number of the last key at or before `frame`; -1 = all of them are later. */
export function keyBefore(keys: readonly Key[], frame: number): number {
  let [low, high] = [0, keys.length];
  while (low < high) {
    const mid = (low + high) >> 1;
    if (keys[mid].at <= frame) low = mid + 1;
    else high = mid;
  }
  return low - 1;
}


/** The value of a layer `frame` frames after its beginning. The renderer, the sound and the panels all read it here. */
export function valueAt(layer: Pick<Layer, 'values' | 'keys' | 'effects'>, key: ValueKey, frame: number): number {
  const keys = layer.keys?.[key];
  if (!keys?.length) return isEffectKey(key) ? effectNumber(layer, key) : layer.values[key];
  const i = keyBefore(keys, frame);
  if (i < 0) return keys[0].value;
  const [a, b] = [keys[i], keys[i + 1]];
  if (!b) return a.value;
  // A curve may go over its keys, but never over what the value can be.
  return within(a.value + (b.value - a.value) * easeAt(a.ease, (frame - a.at) / (b.at - a.at)), valueLimits(layer, key));
}

export const newTrack = (kind: Track['kind']): Track => ({ id: newId(), kind, locked: false, hidden: false, solo: false });

export const newComp = (name: string, patch: Partial<Composition> = {}): Composition => ({
  id: newId(),
  name,
  width: 1920,
  height: 1080,
  fps: 30,
  length: 300,
  background: '#000000',
  tracks: [],
  layers: [],
  markers: [],
  ...patch,
});

export const findComp = (p: Project, id: string | undefined) => p.comps.find((c) => c.id === id);
export const findAsset = (p: Project, id: string | undefined) => p.assets.find((a) => a.id === id);

export const trackOf = (comp: Composition, l: Pick<Layer, 'trackId'>) => comp.tracks.find((t) => t.id === l.trackId);
export const isLocked = (comp: Composition, l: Pick<Layer, 'trackId'>) => !!trackOf(comp, l)?.locked;

export const isSound = (l: Pick<Layer, 'kind'>) => l.kind === 'audio';
export const canSound = (p: Project, l: Layer) =>
  l.kind === 'comp' ? compSounds(p, l.compId) : l.kind === 'video' || l.kind === 'audio' ? !!findAsset(p, l.assetId)?.hasSound : false;
const compSounds = (p: Project, id: string | undefined): boolean => !!findComp(p, id)?.layers.some((l) => canSound(p, l));

/** Whether anything is heard from a composition at all. */
export function hasSound(p: Project, comp: Composition, depth = 0): boolean {
  const active = heardTracks(comp);
  return comp.layers.some((l) => {
    if (l.muted || l.freeze !== undefined || !active.has(l.trackId) || !canSound(p, l)) return false;
    const inner = l.kind === 'comp' && depth < 8 ? findComp(p, l.compId) : undefined;
    return !inner || hasSound(p, inner, depth + 1);
  });
}

/** Seconds the source of a layer lasts; Infinity when it has no end of its own. */
export function sourceSeconds(p: Project, l: Pick<Layer, 'kind' | 'assetId' | 'compId'>): number {
  if (l.kind === 'video' || l.kind === 'audio') return findAsset(p, l.assetId)?.duration || Infinity;
  if (l.kind === 'comp') {
    const comp = findComp(p, l.compId);
    return comp ? comp.length / exactFps(comp.fps) : 0;
  }
  return Infinity;
}

/** The size a layer has before it is scaled; that of texts and shapes may change with the frame of the composition. */
export function layerSize(p: Project, comp: Composition, l: Layer, at = l.start): { width: number; height: number } {
  const drawn = drawnSize(l, (key) => valueAt(l, key, at - l.start));
  if (drawn) return drawn;
  return (l.kind === 'solid' || l.kind === 'adjust' || l.gen ? comp : l.kind === 'comp' ? findComp(p, l.compId) : findAsset(p, l.assetId)) ?? { width: 0, height: 0 };
}

/** Tracks that are seen and heard: with solo somewhere, only those. Pictures and sound are judged apart. */
export function activeTracks(comp: Composition): Set<string> {
  const on = (kind: Track['kind']) => {
    const mine = comp.tracks.filter((t) => t.kind === kind && !t.hidden);
    const solo = mine.filter((t) => t.solo);
    return solo.length ? solo : mine;
  };
  return new Set([...on('picture'), ...on('sound')].map((t) => t.id));
}

/** Tracks whose sound is on. With a solo for sound somewhere, on any kind of track, only those. */
export function heardTracks(comp: Composition): Set<string> {
  const shown = activeTracks({ ...comp, tracks: comp.tracks.map((t) => (t.kind === 'sound' ? { ...t, solo: false } : t)) });
  const on = comp.tracks.filter((t) => shown.has(t.id) && !t.silent);
  const solo = on.filter(isSoundSolo);
  return new Set((solo.length ? solo : on).map((t) => t.id));
}
export const isSoundSolo = (t: Track) => !!(t.kind === 'sound' ? t.solo : t.soundSolo);

/** Whether `inner` is `outer` or holds it somewhere inside: such a composition cannot be put into `outer`. */
export function holds(p: Project, inner: string, outer: string): boolean {
  if (inner === outer) return true;
  return !!findComp(p, inner)?.layers.some((l) => l.compId && holds(p, l.compId, outer));
}

export const timecode = (frame: number, fps: number): string => {
  const whole = Math.round(fps);
  const two = (n: number) => String(n).padStart(2, '0');
  const seconds = Math.floor(frame / whole);
  const h = Math.floor(seconds / 3600);
  return `${h ? `${h}:` : ''}${two(Math.floor(seconds / 60) % 60)}:${two(seconds % 60)}:${two(frame % whole)}`;
};
