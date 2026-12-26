import type { TextKey } from '../../i18n';
import { effectKeyNames, isEffectKey } from '../../video/effects';
import { GEN_NAMES } from '../../video/generate/values';
import { readMaskKey, type Mask, type MaskShape, type MaskValue } from '../../video/mask';
import type { Layer, OwnKey, ValueKey } from '../../video/model';

export const VALUE_NAMES: Record<OwnKey, TextKey> = {
  x: 'Position X, px',
  y: 'Position Y, px',
  scaleX: 'Width, %',
  scaleY: 'Height, %',
  rotation: 'Rotation, °',
  opacity: 'Opacity',
  anchorX: 'Turning point X, %',
  anchorY: 'Turning point Y, %',
  cropLeft: 'Crop left, %',
  cropRight: 'Crop right, %',
  cropTop: 'Crop top, %',
  cropBottom: 'Crop bottom, %',
  volume: 'Loudness, %',
  pan: 'Balance',
  time: 'Moment of the source, s',
  fontSize: 'Font size, px',
  letterGap: 'Letter spacing, px',
  lineGap: 'Line spacing, %',
  shown: 'Text shown, %',
  wave: 'Wave, px',
  shapeWidth: 'Shape width, px',
  shapeHeight: 'Shape height, px',
  shapeRound: 'Round corners, px',
  shapeCorners: 'Corners',
  shapeInner: 'Inner radius, %',
  shapePath: 'Shape',
  fillAngle: 'Fill angle, °',
  strokeAngle: 'Stroke angle, °',
  strokeWidth: 'Stroke width, px',
  shadowX: 'Shadow X, px',
  shadowY: 'Shadow Y, px',
  shadowBlur: 'Shadow blur, px',
  shadowOpacity: 'Shadow strength, %',
  fillRed: 'Fill: red',
  fillGreen: 'Fill: green',
  fillBlue: 'Fill: blue',
  fill2Red: 'Fill 2: red',
  fill2Green: 'Fill 2: green',
  fill2Blue: 'Fill 2: blue',
  strokeRed: 'Stroke: red',
  strokeGreen: 'Stroke: green',
  strokeBlue: 'Stroke: blue',
  stroke2Red: 'Stroke 2: red',
  stroke2Green: 'Stroke 2: green',
  stroke2Blue: 'Stroke 2: blue',
  shadowRed: 'Shadow: red',
  shadowGreen: 'Shadow: green',
  shadowBlue: 'Shadow: blue',
  ...GEN_NAMES,
};

export const MASK_VALUE_NAMES: Record<MaskValue, TextKey> = {
  x: 'Middle X, %',
  y: 'Middle Y, %',
  width: 'Width, %',
  height: 'Height, %',
  rotation: 'Rotation, °',
  feather: 'Feather, px',
  expansion: 'Expansion, px',
  opacity: 'Opacity',
  path: 'Shape',
};
const SHAPE_NAMES: Record<MaskShape, TextKey> = { rect: 'Rectangle', ellipse: 'Ellipse', path: 'Path' };

type Translate = (key: TextKey) => string;
export const maskName = (t: Translate, mask: Mask) => `${t(SHAPE_NAMES[mask.shape])} ${mask.number}`;

/** The name of a value; for one of a mask or of an effect together with the name of it. */
export function valueName(t: Translate, layer: Layer, key: ValueKey): string {
  if (isEffectKey(key)) return effectKeyNames(layer, key)?.map(t).join(': ') ?? '';
  const own = readMaskKey(key);
  if (!own) return t(VALUE_NAMES[key as OwnKey]);
  const mask = layer.masks?.find((m) => m.id === own.id);
  return `${mask ? `${maskName(t, mask)}: ` : ''}${t(MASK_VALUE_NAMES[own.value])}`;
}
