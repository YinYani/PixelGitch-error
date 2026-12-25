import type { ParamDef, Params } from './types';

/** The parameter that makes an effect stronger; `inverse` when a smaller value is the stronger one. */
interface Driver {
  key: string;
  inverse?: boolean;
}

const DRIVERS: Record<string, Driver> = {
  pixelate: { key: 'size' },
  dither: { key: 'levels', inverse: true },
  pixelGrid: { key: 'opacity' },
  rgbSplit: { key: 'offset' },
  scanlines: { key: 'opacity' },
  pixelSort: { key: 'amount' },
  mcuGlitch: { key: 'amount' },
  jpegCorrupt: { key: 'corruption' },
  bitCorrupt: { key: 'amount' },
  melt: { key: 'amount' },
  liquid: { key: 'amplitude' },
  perlinDrift: { key: 'amplitude' },
  trails: { key: 'length' },
  noise: { key: 'amount' },
  halftone: { key: 'mix' },
  dctBlocks: { key: 'quality', inverse: true },
  quantize: { key: 'colors', inverse: true },
  posterize: { key: 'levels', inverse: true },
  colorMap: { key: 'mix' },
  paletteLock: { key: 'lock' },
  proceduralField: { key: 'mix' },
  hybridEngine: { key: 'displacement' },
  apocalypse: { key: 'decay' },
  entropy: { key: 'heat' },
  cataclysm: { key: 'energy' },
  void: { key: 'mass' },
  orbitBloom: { key: 'mix' },
  gasketLens: { key: 'mix' },
  newtonShatter: { key: 'strength' },
  drosteSpiral: { key: 'mix' },
  carpetDive: { key: 'mix' },
  hilbertStream: { key: 'strength' },
  lyapunovTide: { key: 'mix' },
  kleinianMirrors: { key: 'mix' },
  edenFrost: { key: 'strength' },
  thetaVeil: { key: 'mix' },
  quaternionPearl: { key: 'mix' },
  attractorSwarm: { key: 'mix' },
};

/** These read the global distortion (`ctx.g`) themselves, often for more than one of their sizes. */
const DISTORTS_ITSELF = ['pixelate', 'rgbSplit', 'melt', 'liquid', 'perlinDrift', 'trails', 'hybridEngine'];

const mix = (from: number, to: number, k: number) => from + (to - from) * k;

/**
 * A value made `k` times as strong: 0 = the calm end of its range, 1 = as set,
 * 2 = double. When double does not fit the range, 2 is the very end of it, so
 * no part of the way from 1 to 2 is empty.
 */
function strengthen(value: number, { min, max }: ParamDef, k: number, inverse = false): number {
  if (k <= 1) return mix(inverse ? max : min, value, k);
  const double = inverse ? Math.max(min, value / 2) : Math.min(max, value * 2);
  return mix(value, double, k - 1);
}

/** Parameters with the driving one made `k` times (0..2) as strong. */
export function strengthenParams(defs: readonly ParamDef[], params: Params, driver: Driver, k: number): Params {
  const def = defs.find((d) => d.key === driver.key);
  if (!def || k === 1) return params;
  return { ...params, [def.key]: strengthen(params[def.key], def, k, driver.inverse) };
}

/** Whether the driving parameter already is at the strong end of its range. */
export function isStrongest(defs: readonly ParamDef[], params: Params, { key, inverse }: Driver): boolean {
  const def = defs.find((d) => d.key === key);
  return !!def && params[key] === (inverse ? def.min : def.max);
}

export const driverOf = (effectId: string): Driver => DRIVERS[effectId];

/** Applies the global distortion to an effect that does not read it on its own. */
export function distortParams(effectId: string, defs: readonly ParamDef[], params: Params, g: number): Params {
  return DISTORTS_ITSELF.includes(effectId) ? params : strengthenParams(defs, params, driverOf(effectId), g);
}
