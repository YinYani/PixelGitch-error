import type { Anim } from '../../effects/anim';
import type { BackgroundParams, BackgroundView } from '../../engine/background';
import type { FilmFrame } from '../../fractals/film';
import type { FractalChoice } from '../../fractals/scene';
import { exactFps, valueAt, type Composition, type Layer } from '../model';
import { momentAt } from '../time';
import type { FlowKey } from './kinds';
import type { GenValue } from './values';

/** What a computed picture shows at one moment: everything about it except its size in pixels. */

export interface FractalAsk {
  kind: 'fractal';
  aspect: number;
  from: { fractal: FractalChoice; seed: number };
  to?: { fractal: FractalChoice; seed: number };
  view: Omit<FilmFrame, 'from' | 'to'>;
}
export interface BackgroundAsk {
  kind: 'background';
  params: BackgroundParams;
  view: BackgroundView;
  anim: Anim;
}
export interface GenAsk {
  body: FractalAsk | BackgroundAsk;
  /** The hybrid engine over the picture. */
  hybrid?: { amount: number; seed: number; turns: number };
}
export interface Shot {
  ask: GenAsk;
  /** The same for equal pictures. */
  key: string;
  width: number;
  height: number;
}

/** The hybrid engine comes back to its beginning after so many seconds. */
const HYBRID_PERIOD = 12;
/** Equal pictures should have equal numbers. */
const tidy = (v: number) => Math.round(v * 1e6) / 1e6;

/** The picture of a computed layer at a frame of the composition; null when it is of another kind. */
export function shotOf(comp: Composition, layer: Layer, frame: number): Shot | null {
  const { gen } = layer;
  if (!gen || gen.kind === 'particles') return null;
  const seconds = momentAt(layer, frame, exactFps(comp.fps)).time;
  const { width, height } = comp;
  const v = (key: GenValue) => valueAt(layer, key, frame - layer.start);
  const moved = (key: FlowKey) => tidy(v(key) + (gen.kind === 'fractal' ? (gen.flow[key] ?? 0) * seconds : 0));
  const place = { turn: moved('genTurn') % 360, x: tidy(v('genX') / 100), y: tidy(v('genY') / 100), hue: tidy(v('genHue') % 360) };
  const morph = gen.to ? tidy(v('genMorph') / 100) : 0;
  let body: GenAsk['body'];
  if (gen.kind === 'fractal') {
    const view = {
      ...place,
      morph,
      zoom: Math.max(0, moved('genZoom')),
      shape: moved('fracShape') / 100,
      colour: moved('fracColour') / 100,
      bands: tidy(v('fracBands') / 100),
      glow: tidy(v('fracGlow') / 100),
    };
    body = { kind: 'fractal', aspect: width / height, from: { fractal: gen.fractal, seed: gen.seed }, to: morph ? gen.to : undefined, view };
  } else {
    const { style, seed, density, seamless, motion, period } = gen;
    body = {
      kind: 'background',
      params: { style, seed, density, seamless, hue: tidy(v('bgTone')), grain: tidy(v('bgGrain')) },
      view: { ...place, closer: 2 ** tidy(v('genZoom')), morph, to: morph ? gen.to : undefined },
      anim: { turns: motion ? tidy(seconds / period) : 0, amount: motion / 100, freq: 1, scale: 1 },
    };
  }
  const amount = tidy(v('genHybrid') / 100);
  const ask: GenAsk = amount ? { body, hybrid: { amount, seed: gen.seed, turns: tidy(seconds / HYBRID_PERIOD) } } : { body };
  return { ask, key: JSON.stringify(ask), width, height };
}

/** Whether the layer shows something else as its own time goes on. */
export const runsByItself = (l: Pick<Layer, 'gen' | 'values' | 'keys'>): boolean => {
  const { gen } = l;
  if (!gen || gen.kind === 'particles') return true;
  if (l.values.genHybrid || l.keys?.genHybrid) return true;
  return gen.kind === 'fractal' ? Object.values(gen.flow).some(Boolean) : gen.motion > 0;
};

/** Frames of the layer for a moment of its own time. Held, repeated and remapped layers are read as if they ran straight on. */
export function ownFrame(l: Layer, seconds: number, fps: number): number {
  const straight = l.freeze !== undefined || l.keys?.time;
  const speed = straight ? 1 : (l.speed ?? 1);
  const at = ((seconds - (straight ? 0 : l.offset)) * exactFps(fps)) / speed;
  return l.reverse && !straight ? l.length - at : at;
}
