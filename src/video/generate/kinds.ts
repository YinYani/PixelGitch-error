import type { BackgroundParams } from '../../engine/background';
import { bends, depthOf } from '../../fractals/film';
import type { FractalChoice } from '../../fractals/scene';
import type { TextKey } from '../../i18n';
import type { Layer } from '../model';
import { GEN_DEFAULTS, GEN_LIMITS, type GenValue, type GenValues } from './values';

/** Layers that are computed: what they are made of. Only plain data, like everything in a project. */

export interface FractalLayer {
  kind: 'fractal';
  fractal: FractalChoice;
  seed: number;
  /** The fractal it can turn into. */
  to?: { fractal: FractalChoice; seed: number };
  /** Movement without keys, for a second: added to the values. */
  flow: Partial<Record<FlowKey, number>>;
}
export const FLOW_KEYS = ['genZoom', 'genTurn', 'fracColour', 'fracShape'] as const;
export type FlowKey = (typeof FLOW_KEYS)[number];

export type BackgroundForm = Pick<BackgroundParams, 'style' | 'seed' | 'density'>;
export interface BackgroundLayer extends BackgroundForm {
  kind: 'background';
  seamless: boolean;
  to?: BackgroundForm;
  /** % */
  motion: number;
  /** Seconds until the movement begins again. */
  period: number;
}

export const PARTICLE_LOOKS = ['dot', 'glow', 'square', 'star', 'streak'] as const;
export type ParticleLook = (typeof PARTICLE_LOOKS)[number];
export const MASK_USES = ['born', 'inside', 'outside'] as const;
export interface ParticleMask {
  layerId: string;
  /** Particles are born on the shape of that layer, or are seen only inside or outside of it. */
  use: (typeof MASK_USES)[number];
  /** The shape is what is not transparent, or what is light. */
  by: 'alpha' | 'light';
}
export interface ParticleLayer {
  kind: 'particles';
  look: ParticleLook;
  seed: number;
  /** All at once instead of a stream. */
  burst: boolean;
  /** The air is full of them already in the first frame. */
  ready: boolean;
  /** Overlapping ones get brighter. */
  shine: boolean;
  mask?: ParticleMask;
}

export type Gen = FractalLayer | BackgroundLayer | ParticleLayer;
export type GenKind = Gen['kind'];
export const GEN_KINDS: readonly GenKind[] = ['fractal', 'background', 'particles'];
export const GEN_LABELS: Record<GenKind, TextKey> = { fractal: 'Fractal', background: 'Background', particles: 'Particles' };

export const SEED_MAX = 0x7fffffff;
export const newSeed = () => Math.floor(Math.random() * SEED_MAX);

const VIEW: readonly GenValue[] = ['genZoom', 'genTurn', 'genX', 'genY', 'genHue', 'genHybrid'];

/** Values that change something in this layer. */
export function hasGenValue({ gen }: Pick<Layer, 'gen'>, key: GenValue): boolean {
  if (!gen) return false;
  if (gen.kind === 'particles') return key.startsWith('part');
  if (key === 'genMorph') return !!gen.to;
  if (VIEW.includes(key)) return true;
  if (gen.kind === 'background') return key.startsWith('bg');
  if (key === 'fracShape') return bends(gen.fractal) || (!!gen.to && bends(gen.to.fractal));
  return key.startsWith('frac');
}

/** A drawing that is only enlarged gets blurred soon; a formula can be entered deeply. */
export function genLimits({ gen }: Pick<Layer, 'gen'>, key: GenValue): { min: number; max: number } {
  if (key !== 'genZoom' || !gen || gen.kind === 'particles') return GEN_LIMITS[key];
  if (gen.kind === 'background') return { min: 0, max: 5 };
  return { min: 0, max: Math.max(depthOf(gen.fractal), gen.to ? depthOf(gen.to.fractal) : 0) };
}

export function newGen(kind: GenKind): { gen: Gen; values: Partial<GenValues> } {
  const seed = newSeed();
  if (kind === 'fractal') return { gen: { kind, fractal: 'julia', seed, flow: { fracColour: 5 } }, values: {} };
  if (kind === 'background')
    return { gen: { kind, style: 'spectral', seed, density: 58, seamless: false, motion: 50, period: 10 }, values: { bgTone: 52 } };
  return { gen: { kind, look: 'glow', seed, burst: false, ready: true, shine: true }, values: presetValues(PARTICLE_PRESETS[0]) };
}

interface ParticlePreset {
  name: TextKey;
  gen: Omit<ParticleLayer, 'kind' | 'seed' | 'mask'>;
  values: Partial<GenValues>;
}
const colours = (from: string, to: string): Partial<GenValues> => {
  const [partR, partG, partB] = rgbOf(from);
  const [partR2, partG2, partB2] = rgbOf(to);
  return { partR, partG, partB, partR2, partG2, partB2 };
};
const stream = { burst: false, ready: true, shine: true };

export const PARTICLE_PRESETS: readonly ParticlePreset[] = [
  {
    name: 'Fireflies',
    gen: { look: 'glow', ...stream },
    values: { ...colours('#ffd7f5', '#a855f7'), partRate: 30, partLife: 5, partSpeed: 40, partSpread: 360, partSize: 130, partSizeEnd: 60, partVary: 60, partFade: 70, partTurbulence: 120, partWidth: 100, partHeight: 100 },
  },
  {
    name: 'Snow',
    gen: { look: 'dot', ...stream, shine: false },
    values: { ...colours('#ffffff', '#dbeafe'), partRate: 60, partLife: 12, partSpeed: 260, partWay: 180, partSpread: 20, partSize: 12, partVary: 60, partFade: 10, partTurbulence: 60, partY: -3, partWidth: 120 },
  },
  {
    name: 'Sparks',
    gen: { look: 'streak', ...stream },
    values: { ...colours('#fff1b8', '#ff4d2e'), partRate: 140, partLife: 1.4, partSpeed: 800, partSpread: 70, partSize: 6, partSizeEnd: 30, partVary: 70, partFade: 50, partGravity: 1100, partY: 80 },
  },
  {
    name: 'Fire',
    gen: { look: 'glow', ...stream },
    values: { ...colours('#ffb347', '#c2185b'), partRate: 220, partLife: 1.6, partSpeed: 330, partSpread: 24, partSize: 200, partSizeEnd: 35, partVary: 50, partFade: 80, partGravity: -260, partTurbulence: 45, partY: 88, partWidth: 18 },
  },
  {
    name: 'Burst',
    gen: { look: 'star', burst: true, ready: false, shine: true },
    values: { ...colours('#ff7ad9', '#7c5cff'), partRate: 260, partLife: 2.6, partSpeed: 900, partSpread: 360, partSize: 26, partSizeEnd: 40, partVary: 80, partFade: 60, partSpin: 240, partGravity: 380 },
  },
];

/** Everything a sample does not name goes back to its usual value. */
export const presetValues = ({ values }: ParticlePreset): Partial<GenValues> => ({
  ...Object.fromEntries(Object.entries(GEN_DEFAULTS).filter(([key]) => key.startsWith('part'))),
  ...values,
});

export function rgbOf(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
}
export const hexOf = (...rgb: number[]) => `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
