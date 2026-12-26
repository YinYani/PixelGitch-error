import { easeAt } from './curve';
import { SHAPE_PATH } from './drawn';
import { readMaskKey, maskKey, mixPaths, type Mask, type MaskPath } from './mask';
import { keyBefore, type Key, type Layer, type ValueKey } from './model';

/** The forms of path masks and of drawn paths. A key of them carries a whole form, and its number only counts the forms. */

function formAt(l: Pick<Layer, 'keys'>, key: ValueKey, own: MaskPath, frame: number): MaskPath {
  const keys = l.keys?.[key];
  if (!keys?.length) return own;
  const i = keyBefore(keys, frame);
  const [a, b] = [keys[Math.max(0, i)], i < 0 ? undefined : keys[i + 1]];
  if (!a.shape || !b?.shape) return a.shape ?? own;
  return mixPaths(a.shape, b.shape, easeAt(a.ease, (frame - a.at) / (b.at - a.at)));
}

export const pathAt = (l: Pick<Layer, 'keys'>, mask: Mask, frame: number): MaskPath => formAt(l, maskKey(mask.id, 'path'), mask.path ?? [], frame);

/** A layer with the form its own path has at a frame. */
export const drawnAt = (l: Layer, frame: number): Layer =>
  l.shape?.path && l.keys?.[SHAPE_PATH] ? { ...l, shape: { ...l.shape, path: formAt(l, SHAPE_PATH, l.shape.path, frame) } } : l;

const isForm = (key: string) => key === SHAPE_PATH || readMaskKey(key)?.value === 'path';

/** The form a key belongs to, as it is without keys. */
const ownForm = (l: Pick<Layer, 'masks' | 'shape'>, key: string): MaskPath | undefined =>
  key === SHAPE_PATH ? l.shape?.path : isForm(key) ? l.masks?.find((m) => m.id === readMaskKey(key)!.id)?.path : undefined;

/** What a new key needs besides its number. */
export function shapeFor(l: Layer, key: ValueKey, frame: number): Pick<Key, 'shape'> {
  const own = ownForm(l, key);
  return own ? { shape: formAt(l, key, own, frame) } : {};
}

/** Whether a copied key may go into this layer: forms change into each other only with as many points. */
export const shapeFits = (l: Layer, key: string, copied: Pick<Key, 'shape'>) => !copied.shape || copied.shape.length === ownForm(l, key)?.length;

/** Forms are counted in their order. */
export const numbered = (key: string, list: readonly Key[]): readonly Key[] =>
  isForm(key) ? list.map((k, i) => (k.value === i ? k : { ...k, value: i })) : list;

/** Another form without a key. */
export function setForm(l: Layer, key: string, path: MaskPath): Layer {
  if (key === SHAPE_PATH) return l.shape ? { ...l, shape: { ...l.shape, path } } : l;
  const id = readMaskKey(key)?.id;
  return { ...l, masks: l.masks?.map((m) => (m.id === id ? { ...m, path } : m)) };
}
