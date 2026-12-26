/**
 * Text and shape layers: what they are made of. Everything that is a number,
 * colours too, lies among the values of the layer, so keys work for it.
 */

export type PaintKind = 'none' | 'color' | 'linear' | 'radial';

interface Paints {
  fill: PaintKind;
  stroke: PaintKind;
  shadow: boolean;
}

/** How letters come and go while `shown` changes. */
export const TEXT_LOOKS = ['type', 'fade', 'rise', 'fall', 'zoom', 'spin'] as const;
export type TextLook = (typeof TEXT_LOOKS)[number];
export type TextUnit = 'letter' | 'word' | 'line';

export interface TextStyle extends Paints {
  content: string;
  font: string;
  /** 100..900 */
  weight: number;
  italic: boolean;
  align: 'left' | 'center' | 'right';
  look: TextLook;
  /** What moves as one piece. */
  by: TextUnit;
}

export const SHAPE_FORMS = ['rect', 'ellipse', 'polygon', 'star', 'line', 'path'] as const;
export type ShapeForm = (typeof SHAPE_FORMS)[number];

/** A point of a path. The box of the shape goes from -0.5 to 0.5; the handles are counted from the point. */
export interface PathPoint {
  readonly x: number;
  readonly y: number;
  readonly inX: number;
  readonly inY: number;
  readonly outX: number;
  readonly outY: number;
}

export interface ShapeStyle extends Paints {
  form: ShapeForm;
  /** Round ends and corners of the stroke. */
  soft: boolean;
  /** Only for a line and a path. */
  path?: readonly PathPoint[];
  closed?: boolean;
}

/** The part of a layer that makes it a text or a shape. */
export interface Drawn {
  text?: TextStyle;
  shape?: ShapeStyle;
}
export const isDrawn = (l: Drawn) => !!(l.text || l.shape);
export const paintsOf = (l: Drawn): Paints | undefined => l.text ?? l.shape;
export const hasPath = (s: ShapeStyle | undefined) => s?.form === 'line' || s?.form === 'path';

export type ColourName = 'fill' | 'fill2' | 'stroke' | 'stroke2' | 'shadow';
type ColourKey = `${ColourName}${'Red' | 'Green' | 'Blue'}`;

const NUMBERS = {
  /** px */
  fontSize: { min: 1, max: 2000, start: 100 },
  letterGap: { min: -200, max: 1000, start: 0 },
  /** % of the font size. */
  lineGap: { min: 10, max: 500, start: 120 },
  /** How much of the text is there, %. */
  shown: { min: 0, max: 100, start: 100 },
  /** Height of the wave the letters go in, px. */
  wave: { min: 0, max: 1000, start: 0 },
  /** px */
  shapeWidth: { min: 1, max: 16384, start: 400 },
  shapeHeight: { min: 1, max: 16384, start: 400 },
  shapeRound: { min: 0, max: 8192, start: 0 },
  shapeCorners: { min: 3, max: 60, start: 5 },
  /** The number of the form of a path among its keys. */
  shapePath: { min: 0, max: Infinity, start: 0 },
  /** Inner corners of a star, % of the outer ones. */
  shapeInner: { min: 1, max: 100, start: 45 },
  /** Direction of the gradient, degrees. */
  fillAngle: { min: -3600, max: 3600, start: 90 },
  strokeAngle: { min: -3600, max: 3600, start: 90 },
  strokeWidth: { min: 0, max: 1000, start: 8 },
  shadowX: { min: -2000, max: 2000, start: 8 },
  shadowY: { min: -2000, max: 2000, start: 8 },
  shadowBlur: { min: 0, max: 500, start: 12 },
  shadowOpacity: { min: 0, max: 100, start: 60 },
};
const COLOURS: Record<ColourName, [red: number, green: number, blue: number]> = {
  fill: [255, 255, 255],
  fill2: [236, 72, 153],
  stroke: [0, 0, 0],
  stroke2: [168, 85, 247],
  shadow: [0, 0, 0],
};

/** The value whose keys carry whole forms. */
export const SHAPE_PATH = 'shapePath';

export type DrawnKey = keyof typeof NUMBERS | ColourKey;
export type DrawnValues = Record<DrawnKey, number>;

export const colourKeys = (name: ColourName) => [`${name}Red`, `${name}Green`, `${name}Blue`] as const;

const channels = Object.entries(COLOURS).flatMap(([name, rgb]) =>
  colourKeys(name as ColourName).map((key, i) => [key, { min: 0, max: 255, start: rgb[i] }] as const),
);
const ALL = Object.entries({ ...NUMBERS, ...Object.fromEntries(channels) });
export const DRAWN_LIMITS = Object.fromEntries(ALL.map(([key, { min, max }]) => [key, { min, max }])) as Record<DrawnKey, { min: number; max: number }>;
export const DRAWN_START = Object.fromEntries(ALL.map(([key, { start }]) => [key, start])) as DrawnValues;

const FORM_KEYS: Partial<Record<string, readonly ShapeForm[]>> = {
  shapeRound: ['rect'],
  shapeCorners: ['polygon', 'star'],
  shapeInner: ['star'],
  shapePath: ['line', 'path'],
};
const TEXT_KEYS: readonly string[] = ['fontSize', 'letterGap', 'lineGap', 'shown', 'wave'];

/** Whether a value means something for this layer; undefined = it is not a value of texts and shapes. */
export function drawnUses(l: Drawn, key: string): boolean | undefined {
  if (!(key in DRAWN_LIMITS)) return undefined;
  if (TEXT_KEYS.includes(key)) return !!l.text;
  if (key.startsWith('shape')) return !!l.shape && (FORM_KEYS[key]?.includes(l.shape.form) ?? true);
  return isDrawn(l);
}

export const toHex = (rgb: readonly number[]) => `#${rgb.map((n) => Math.round(n).toString(16).padStart(2, '0')).join('')}`;
/** The three values of a colour, from #rrggbb. */
export const fromHex = (name: ColourName, hex: string): Partial<DrawnValues> =>
  Object.fromEntries(colourKeys(name).map((key, i) => [key, parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16)]));

export type NewDrawn = Drawn & { kind: 'text' | 'shape'; name: string; values: Partial<DrawnValues & { x: number; y: number }> };

export function newText(content: string, font: string, comp: { width: number; height: number }): NewDrawn {
  return {
    kind: 'text',
    name: content,
    text: { content, font, weight: 700, italic: false, align: 'center', look: 'fade', by: 'letter', fill: 'color', stroke: 'none', shadow: false },
    values: { fontSize: Math.max(8, Math.round(Math.min(comp.width, comp.height) / 8)) },
  };
}

const corner = (x: number, y: number): PathPoint => ({ x, y, inX: 0, inY: 0, outX: 0, outY: 0 });

export function newShape(form: ShapeForm, name: string, comp: { width: number; height: number }): NewDrawn {
  const side = Math.round(Math.min(comp.width, comp.height) * 0.4);
  const line = form === 'line';
  return {
    kind: 'shape',
    name,
    shape: {
      form,
      soft: false,
      fill: line ? 'none' : 'color',
      stroke: line ? 'color' : 'none',
      shadow: false,
      ...(line && { path: [corner(-0.5, 0), corner(0.5, 0)] }),
    },
    values: { ...fromHex('fill', '#a855f7'), ...fromHex('stroke', '#ffffff'), shapeWidth: side, shapeHeight: side },
  };
}
