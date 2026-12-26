import type { TextKey } from '../../i18n';

/** Numbers of fractals, backgrounds and particles that may be animated. They join the values every layer has. */
export interface GenValues {
  /** Doublings: 1 = twice as close, 2 = four times. */
  genZoom: number;
  /** Degrees. */
  genTurn: number;
  /** % of the frame. */
  genX: number;
  genY: number;
  /** %: how far it is on the way to the second form. */
  genMorph: number;
  /** Degrees around the colour wheel. */
  genHue: number;
  /** %: the hybrid engine over the finished picture. */
  genHybrid: number;
  /** %; 100 is one round, after which the form is the same again. */
  fracShape: number;
  /** %; 100 is one round through the palette. */
  fracColour: number;
  fracBands: number;
  fracGlow: number;
  bgTone: number;
  bgGrain: number;
  /** Particles born in a second, or all at once. */
  partRate: number;
  /** Seconds. */
  partLife: number;
  /** px a second. */
  partSpeed: number;
  /** Degrees, 0 = up, clockwise. */
  partWay: number;
  partSpread: number;
  /** px */
  partSize: number;
  /** % of the first size. */
  partSizeEnd: number;
  /** % */
  partVary: number;
  /** % of the life. */
  partFade: number;
  /** Degrees a second. */
  partSpin: number;
  /** px a second, each second. */
  partGravity: number;
  /** px */
  partTurbulence: number;
  /** Place and size of the source, % of the frame. */
  partX: number;
  partY: number;
  partWidth: number;
  partHeight: number;
  /** Colours at birth and at the end, 0..255. */
  partR: number;
  partG: number;
  partB: number;
  partR2: number;
  partG2: number;
  partB2: number;
}
export type GenValue = keyof GenValues;

const light = { min: 0, max: 255 };
const percent = { min: 0, max: 100 };
const place = { min: -500, max: 500 };

/** Range, the value of a new layer, and the name of every number. */
const TABLE: Record<GenValue, { min: number; max: number; value: number; name: TextKey }> = {
  genZoom: { min: 0, max: 20, value: 0, name: 'Zoom (+1 = twice as close)' },
  genTurn: { min: -3600, max: 3600, value: 0, name: 'Turn, °' },
  genX: { ...place, value: 0, name: 'Shift X, %' },
  genY: { ...place, value: 0, name: 'Shift Y, %' },
  genMorph: { ...percent, value: 0, name: 'Morphing, %' },
  genHue: { min: -3600, max: 3600, value: 0, name: 'Hue, °' },
  genHybrid: { ...percent, value: 0, name: 'Hybrid engine, %' },
  fracShape: { min: -1000, max: 1000, value: 0, name: 'Shape, %' },
  fracColour: { min: -10000, max: 10000, value: 0, name: 'Colour flow, %' },
  fracBands: { min: 10, max: 500, value: 100, name: 'Colour changes, %' },
  fracGlow: { min: 0, max: 300, value: 100, name: 'Line glow, %' },
  bgTone: { ...percent, value: 50, name: 'Violet to pink, %' },
  bgGrain: { ...percent, value: 0, name: 'Grain, %' },
  partRate: { min: 0, max: 2000, value: 60, name: 'Amount' },
  partLife: { min: 0.1, max: 20, value: 3, name: 'Life, s' },
  partSpeed: { min: 0, max: 5000, value: 200, name: 'Speed, px/s' },
  partWay: { min: -3600, max: 3600, value: 0, name: 'Direction, ° (0 = up)' },
  partSpread: { min: 0, max: 360, value: 40, name: 'Spread, °' },
  partSize: { min: 0.5, max: 1000, value: 14, name: 'Size, px' },
  partSizeEnd: { min: 0, max: 500, value: 100, name: 'Size at the end, %' },
  partVary: { ...percent, value: 40, name: 'Variety, %' },
  partFade: { ...percent, value: 40, name: 'Fading, % of life' },
  partSpin: { min: -3600, max: 3600, value: 0, name: 'Spin, °/s' },
  partGravity: { min: -5000, max: 5000, value: 0, name: 'Gravity, px/s²' },
  partTurbulence: { min: 0, max: 1000, value: 0, name: 'Turbulence, px' },
  partX: { ...place, value: 50, name: 'Source X, %' },
  partY: { ...place, value: 50, name: 'Source Y, %' },
  partWidth: { min: 0, max: 300, value: 0, name: 'Source width, %' },
  partHeight: { min: 0, max: 300, value: 0, name: 'Source height, %' },
  partR: { ...light, value: 255, name: 'Colour, red' },
  partG: { ...light, value: 255, name: 'Colour, green' },
  partB: { ...light, value: 255, name: 'Colour, blue' },
  partR2: { ...light, value: 255, name: 'Colour at the end, red' },
  partG2: { ...light, value: 255, name: 'Colour at the end, green' },
  partB2: { ...light, value: 255, name: 'Colour at the end, blue' },
};

const column = <T>(read: (row: (typeof TABLE)[GenValue]) => T) =>
  Object.fromEntries(Object.entries(TABLE).map(([key, row]) => [key, read(row)])) as Record<GenValue, T>;

export const GEN_LIMITS = column(({ min, max }) => ({ min, max }));
export const GEN_DEFAULTS: GenValues = column((row) => row.value);
export const GEN_NAMES = column((row) => row.name);
export const isGenValue = (key: string): key is GenValue => key in TABLE;
