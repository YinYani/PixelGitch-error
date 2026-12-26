import type { TextKey } from '../i18n';

/** A plain RGBA pixel buffer. Real ImageData objects fit this shape too. */
export interface Img {
  width: number;
  height: number;
  data: Uint8ClampedArray;
  /** sRGB when absent. Effects work on the numbers and do not care. */
  colorSpace?: PredefinedColorSpace;
}

/** Shared render context passed to every effect. */
export interface Ctx {
  /** Set only by the GIF animation engine. */
  anim?: import('./anim').Anim;
  /** Resolution factor: long side of the image / 1000. Size params are "pixels at 1000 px". */
  scale: number;
  /** Seed for every random decision, so preview and export match. */
  seed: number;
  /** Global distortion multiplier: 0 (calm) … 1 (as set) … 2 (double). */
  g: number;
  /** Hybrid Distortion master, normalised 0..1 (0 = bypass). Optional for standalone calls. */
  h?: number;
  /** Optional user-edited Hybrid Distortion curves (multipliers as a function of h). */
  curves?: import('../engine/curves').HybridCurves;
  /** The same stage of the picture at preview size, for choices that must not depend on the size. */
  guide?: Img;
  /** Frames of a video: a whole clip in one picture, for choices that must not jump from frame to frame. */
  steady?: Steady;
}

export interface Steady {
  /** Several moments side by side: the colours of the clip. */
  colours: Img;
  /** The same moments laid over each other: where things are. */
  places: Img;
}

export type Params = Record<string, number>;
export type EffectFn = (src: Img, p: Params, ctx: Ctx) => Img;

export type CategoryId = 'pixel' | 'glitch' | 'organic' | 'texture' | 'color' | 'hybrid' | 'apocalypse';

export interface ParamDef {
  key: string;
  label: TextKey;
  min: number;
  max: number;
  step?: number;
  value: number;
  /** Names of the values min, min + 1, …: the parameter is shown as a list instead of a slider. */
  options?: TextKey[];
  /** Does nothing while this other parameter is 0. */
  needs?: string;
  /** Advanced parameters are collapsed under "Additional settings" in the UI. */
  advanced?: boolean;
}

export interface EffectDef {
  id: string;
  label: TextKey;
  /** 'fractal' effects live only in the GIF tab. */
  category: CategoryId | 'fractal';
  fn: EffectFn;
  params: ParamDef[];
  /** While this parameter is 0, the effect leaves the picture alone. */
  offAt?: string;
}

/** The parameter that is 0 and so makes parameter `p` useless, if there is one. */
export function blockerOf({ params: defs, offAt }: Pick<EffectDef, 'params' | 'offAt'>, p: ParamDef, params: Params): ParamDef | undefined {
  return defs.find((d) => d !== p && (d.key === offAt || d.key === p.needs) && params[d.key] === 0);
}
