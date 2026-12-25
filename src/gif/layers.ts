import type { Anim } from '../effects/anim';
import { FRACTAL_EFFECTS } from '../effects/fractal';
import { EFFECTS } from '../effects/registry';
import { driverOf, isStrongest, strengthenParams } from '../effects/strength';
import type { EffectDef, ParamDef, Params } from '../effects/types';
import { BACKGROUND_DEFAULTS, BACKGROUND_STYLES, type BackgroundStyle } from '../engine/background';
import { normalizeParams } from '../engine/params';

/** 'normal' shows a layer together with the others; only 'replace' hides what is below it. */
export const BLEND_MODES = ['normal', 'replace', 'screen', 'multiply', 'overlay', 'add', 'difference'] as const;
export type BlendMode = (typeof BLEND_MODES)[number];

export const TIME_CURVES = ['linear', 'easeInOut', 'easeIn', 'easeOut'] as const;
export type TimeCurve = (typeof TIME_CURVES)[number];

/** Numeric layer controls with their ranges; the panel builds its sliders from this table. */
export const LAYER_CONTROLS = {
  speed: { min: 1, max: 4, value: 1 },
  intensity: { min: 0, max: 200, value: 100 },
  opacity: { min: 0, max: 100, value: 100 },
  scale: { min: 25, max: 300, value: 100 },
  motion: { min: 0, max: 100, value: 60 },
  smoothness: { min: 0, max: 100, value: 100 },
  frequency: { min: 1, max: 4, value: 2 },
  brightness: { min: -100, max: 100, value: 0 },
  contrast: { min: -100, max: 100, value: 0 },
  saturation: { min: -100, max: 100, value: 0 },
  start: { min: 0, max: 90, value: 0 },
  duration: { min: 10, max: 100, value: 100 },
} as const;
export type ControlKey = keyof typeof LAYER_CONTROLS;

/** These move so gently that they start with the full motion. */
const GENTLE = ['melt', 'trails'];
export const controlDefault = (ref: string, key: ControlKey): number =>
  key === 'motion' && GENTLE.includes(ref) ? LAYER_CONTROLS.motion.max : LAYER_CONTROLS[key].value;

export type Layer = Record<ControlKey, number> & {
  uid: string;
  kind: 'effect' | 'background';
  /** Effect id from the registry or from the fractal overlays, or a background style. */
  ref: string;
  enabled: boolean;
  params: Params;
  curve: TimeCurve;
  blend: BlendMode;
  /** Keep the layer inside the silhouette of the PNG. */
  clip: boolean;
  /** Background layers only: draw behind the PNG. */
  under: boolean;
};

const BACKGROUND_PARAM_DEFS: ParamDef[] = [
  { key: 'density', label: 'Density', min: 0, max: 100, value: BACKGROUND_DEFAULTS.density },
  { key: 'hue', label: 'Color shift', min: 0, max: 100, value: BACKGROUND_DEFAULTS.hue },
  { key: 'grain', label: 'Grain', min: 0, max: 100, value: BACKGROUND_DEFAULTS.grain },
];

export const effectDef = (id: string): EffectDef | undefined =>
  EFFECTS.find((e) => e.id === id) ?? FRACTAL_EFFECTS.find((e) => e.id === id);

export function paramDefs(layer: Pick<Layer, 'kind' | 'ref'>) {
  return layer.kind === 'effect' ? (effectDef(layer.ref)?.params ?? []) : BACKGROUND_PARAM_DEFS;
}

/** These only recolour pixels where they are, so they never leave the outline of a picture. */
const KEEPS_OUTLINE = [
  'dither',
  'pixelGrid',
  'scanlines',
  'mcuGlitch',
  'jpegCorrupt',
  'bitCorrupt',
  'noise',
  'halftone',
  'dctBlocks',
  'quantize',
  'posterize',
  'colorMap',
  'paletteLock',
  'proceduralField',
  'lyapunovTide',
  'apocalypse',
];

export const behindPicture = (l: Layer) => l.kind === 'background' && l.under;

/** Whether "Only on the picture itself" can change anything on a picture with empty places. */
export const canClip = (l: Layer) => (l.kind === 'background' ? !l.under : !KEEPS_OUTLINE.includes(l.ref));

/** Whether there is anything below the layer to mix with: the lowest background has nothing behind it. */
export const canBlend = (l: Layer, layers: readonly Layer[]) =>
  !behindPicture(l) || layers.find((other) => other.enabled && behindPicture(other))?.uid !== l.uid;

/** A solid background behind the picture leaves no empty places to fill. */
export const fillsEmptyPlaces = (layers: readonly Layer[]) =>
  layers.some((l) => l.enabled && behindPicture(l) && l.opacity === 100 && l.duration === 100);

/** What needs movement to be seen at all. */
export const NEEDS_MOTION: ControlKey[] = ['speed', 'smoothness', 'frequency'];

/** A background on top lets the picture through; an opaque one would hide it completely. */
export const ON_TOP = { under: false, opacity: 60, blend: 'screen' } as const;

let nextUid = 1;

export function createLayer(kind: Layer['kind'], ref: string, patch: Partial<Layer> = {}): Layer {
  const known = kind === 'effect' ? !!effectDef(ref) : BACKGROUND_STYLES.includes(ref as BackgroundStyle);
  if (!known) throw new Error(`Unknown ${kind} layer: ${ref}`);
  const controls = Object.fromEntries(
    (Object.keys(LAYER_CONTROLS) as ControlKey[]).map((key) => [key, controlDefault(ref, key)]),
  ) as Record<ControlKey, number>;
  // A background would hide the picture, so it starts behind it.
  return {
    ...controls,
    uid: `layer-${nextUid++}`,
    kind,
    ref,
    enabled: true,
    params: normalizeParams(paramDefs({ kind, ref }), undefined),
    curve: 'linear',
    blend: 'normal',
    clip: false,
    under: kind === 'background',
    ...patch,
  };
}

/** A saved layer with every value brought back into its range; null = this version has no such effect. */
export function restoreLayer({ uid: _, ...saved }: Layer): Layer | null {
  try {
    const fresh = createLayer(saved.kind, saved.ref);
    const layer: Layer = { ...fresh, ...saved, params: normalizeParams(paramDefs(fresh), saved.params) };
    for (const key of Object.keys(LAYER_CONTROLS) as ControlKey[]) {
      const { min, max } = LAYER_CONTROLS[key];
      layer[key] = Number.isFinite(layer[key]) ? Math.min(max, Math.max(min, layer[key])) : fresh[key];
    }
    if (!BLEND_MODES.includes(layer.blend)) layer.blend = fresh.blend;
    if (!TIME_CURVES.includes(layer.curve)) layer.curve = fresh.curve;
    return layer;
  } catch {
    return null;
  }
}

const BACKGROUND_DRIVER = { key: 'density' };
/** Some backgrounds share their name with an effect, so the kind decides. */
const layerDriver = (layer: Layer) => (layer.kind === 'background' ? BACKGROUND_DRIVER : driverOf(layer.ref));

/** The layer's own parameters with "Strength" worked in. */
export function layerParams(layer: Layer): Params {
  const defs = paramDefs(layer);
  return strengthenParams(defs, normalizeParams(defs, layer.params), layerDriver(layer), layer.intensity / 100);
}

/** Range of a control for this very layer: "Strength" ends at 100 when nothing stronger is left. */
export function controlRange(layer: Layer, key: ControlKey): { min: number; max: number } {
  const { min, max } = LAYER_CONTROLS[key];
  const full = key === 'intensity' && isStrongest(paramDefs(layer), layer.params, layerDriver(layer));
  return { min, max: full ? 100 : max };
}

function easeTime(curve: TimeCurve, u: number): number {
  switch (curve) {
    case 'easeInOut':
      return u * u * (3 - 2 * u);
    case 'easeIn':
      return u * u;
    case 'easeOut':
      return 1 - (1 - u) * (1 - u);
    default:
      return u;
  }
}

/** Longest fade at the edges of a layer's window, as a share of the loop. */
const FADE = 0.1;

/** How much of the layer is there at loop time t: 1 inside its window, 0 outside, smooth at both edges. */
export function layerPresence(layer: Pick<Layer, 'start' | 'duration'>, t: number): number {
  const span = layer.duration / 100;
  if (span >= 1) return 1;
  let local = t - layer.start / 100;
  local -= Math.floor(local);
  const k = Math.min(local, span - local) / Math.min(FADE, span * 0.35);
  return k <= 0 ? 0 : k >= 1 ? 1 : k * k * (3 - 2 * k);
}

/** Frames one turn of a movement needs; with fewer of them every frame may show the same moment. */
const FRAMES_PER_TURN = 4;

/** Slows down layers that turn faster than a GIF of `count` frames can show. */
export function fitSpeed(layers: Layer[], count: number): Layer[] {
  const most = Math.max(1, Math.floor(count / FRAMES_PER_TURN));
  return layers.some((l) => l.speed > most) ? layers.map((l) => (l.speed > most ? { ...l, speed: most } : l)) : layers;
}

/** Animation input of a layer at loop time t in [0, 1); the movement fills the layer's window. */
export function layerAnim(layer: Layer, t: number): Anim {
  let local = t - layer.start / 100;
  local -= Math.floor(local);
  const span = layer.duration / 100;
  let u = local < span ? local / span : 0;
  u = easeTime(layer.curve, u);
  if (layer.smoothness < 100) {
    const steps = 4 + Math.round(layer.smoothness / 5);
    u = Math.floor(u * steps + 1e-9) / steps;
  }
  return {
    turns: u * layer.speed,
    amount: layer.motion / 100,
    freq: layer.frequency,
    scale: layer.scale / 100,
  };
}
