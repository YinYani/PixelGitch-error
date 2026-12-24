import type { Anim } from '../effects/anim';
import { FRACTAL_EFFECTS } from '../effects/fractal';
import { EFFECTS } from '../effects/registry';
import type { EffectDef, ParamDef, Params } from '../effects/types';
import { BACKGROUND_DEFAULTS, BACKGROUND_STYLES, type BackgroundStyle } from '../engine/background';
import { normalizeParams } from '../engine/params';

export const BLEND_MODES = ['normal', 'screen', 'multiply', 'overlay', 'add', 'difference'] as const;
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

let nextUid = 1;

export function createLayer(kind: Layer['kind'], ref: string, patch: Partial<Layer> = {}): Layer {
  const known = kind === 'effect' ? !!effectDef(ref) : BACKGROUND_STYLES.includes(ref as BackgroundStyle);
  if (!known) throw new Error(`Unknown ${kind} layer: ${ref}`);
  const controls = Object.fromEntries(Object.entries(LAYER_CONTROLS).map(([key, c]) => [key, c.value])) as Record<ControlKey, number>;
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

/** Which parameter "Intensity" drives, and whether a smaller value is the stronger one. */
const INTENSITY: Record<string, [key: string, inverse?: boolean]> = {
  pixelate: ['size'],
  dither: ['strength'],
  pixelGrid: ['opacity'],
  rgbSplit: ['offset'],
  scanlines: ['opacity'],
  pixelSort: ['amount'],
  mcuGlitch: ['amount'],
  jpegCorrupt: ['corruption'],
  bitCorrupt: ['amount'],
  melt: ['amount'],
  liquid: ['amplitude'],
  perlinDrift: ['amplitude'],
  trails: ['length'],
  noise: ['amount'],
  halftone: ['mix'],
  dctBlocks: ['quality', true],
  quantize: ['colors', true],
  posterize: ['levels', true],
  colorMap: ['mix'],
  paletteLock: ['lock'],
  proceduralField: ['mix'],
  hybridEngine: ['displacement'],
  apocalypse: ['depth'],
  entropy: ['heat'],
  cataclysm: ['energy'],
  void: ['mass'],
  orbitBloom: ['mix'],
  gasketLens: ['mix'],
  newtonShatter: ['strength'],
  drosteSpiral: ['mix'],
  carpetDive: ['mix'],
  hilbertStream: ['strength'],
  lyapunovTide: ['mix'],
  kleinianMirrors: ['mix'],
  edenFrost: ['strength'],
  thetaVeil: ['mix'],
  quaternionPearl: ['mix'],
  attractorSwarm: ['mix'],
};

export function layerParams(layer: Layer): Params {
  const defs = paramDefs(layer);
  const params = { ...layer.params };
  // Some backgrounds share their name with an effect, so the kind decides.
  const [key, inverse] = layer.kind === 'background' ? ['density'] : INTENSITY[layer.ref];
  const k = layer.intensity / 100;
  if (key in params && k !== 1) params[key] = inverse ? params[key] / Math.max(0.05, k) : params[key] * k;
  return normalizeParams(defs, params);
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

/** Animation input of a layer at loop time t in [0, 1). Outside its window the layer rests. */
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
