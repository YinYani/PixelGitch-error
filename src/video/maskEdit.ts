import { putKey } from './keys';
import { maskKey, maskKeys, pathBox, type Mask, type MaskPath, type MaskShape, type MaskValue } from './mask';
import { setForm } from './maskPath';
import { newId, type Key, type Layer, type ValueKey } from './model';

/** Changes of masks. Every function gives a new layer and leaves the old one as it was. */

type Box = Partial<Record<Exclude<MaskValue, 'path'>, number>>;

function withMask(l: Layer, shape: MaskShape, box: Box, path?: MaskPath): { layer: Layer; id: string } {
  const id = newId();
  const old = l.masks ?? [];
  const number = Math.max(0, ...old.filter((m) => m.shape === shape).map((m) => m.number)) + 1;
  const mask: Mask = { id, shape, number, mode: 'add', path };
  const values = { x: 50, y: 50, width: 60, height: 60, rotation: 0, feather: 0, expansion: 0, opacity: 100, path: 0, ...box };
  const own = Object.fromEntries(maskKeys([mask]).map((key) => [key, values[key.split(':')[2] as MaskValue]]));
  return { layer: { ...l, masks: [...old, mask], values: { ...l.values, ...own } }, id };
}

export const addShape = (l: Layer, shape: 'rect' | 'ellipse') => withMask(l, shape, {});

/** A path drawn in the pixels of a layer of this size; null when nothing is inside of it. */
export function addPath(l: Layer, drawn: MaskPath, size: { width: number; height: number }): { layer: Layer; id: string } | null {
  const box = pathBox(drawn);
  if (!(box.width > 0 && box.height > 0)) return null;
  const path = drawn.map((p) => ({
    x: (p.x - box.x) / box.width - 0.5,
    y: (p.y - box.y) / box.height - 0.5,
    inX: p.inX / box.width,
    inY: p.inY / box.height,
    outX: p.outX / box.width,
    outY: p.outY / box.height,
  }));
  const share = (v: number, of: number) => (v / of) * 100;
  return withMask(
    l,
    'path',
    {
      x: share(box.x + box.width / 2, size.width),
      y: share(box.y + box.height / 2, size.height),
      width: share(box.width, size.width),
      height: share(box.height, size.height),
    },
    path,
  );
}

export const setMask = (l: Layer, id: string, patch: Partial<Pick<Mask, 'mode' | 'invert'>>): Layer => ({
  ...l,
  masks: l.masks?.map((m) => (m.id === id ? { ...m, ...patch } : m)),
});

export function removeMask(l: Layer, id: string): Layer {
  const gone = new Set<string>(maskKeys(l.masks?.filter((m) => m.id === id)));
  const without = <T extends object>(from: T) => Object.fromEntries(Object.entries(from).filter(([key]) => !gone.has(key))) as T;
  const masks = l.masks?.filter((m) => m.id !== id);
  const keys = l.keys && without(l.keys);
  return {
    ...l,
    masks: masks?.length ? masks : undefined,
    values: without(l.values),
    keys: keys && Object.keys(keys).length ? keys : undefined,
  };
}

/** Another form at frame `at` of the layer; an animated one gets a key there. */
export function putPath(l: Layer, id: string, path: MaskPath, at: number): Layer {
  return putForm(l, maskKey(id, 'path'), path, at);
}
export const putForm = (l: Layer, key: ValueKey, path: MaskPath, at: number): Layer =>
  l.keys?.[key] ? putKey(l, key, at, 0, { shape: path }) : setForm(l, key, path);

/** The same change in every form of a mask: all of them keep as many points. */
export function changePaths(l: Layer, id: string, change: (path: MaskPath) => MaskPath): Layer {
  const own = l.masks?.find((m) => m.id === id)?.path;
  return own ? changeForms(l, maskKey(id, 'path'), own, change) : l;
}
export function changeForms(l: Layer, key: ValueKey, own: MaskPath, change: (path: MaskPath) => MaskPath): Layer {
  const list = l.keys?.[key];
  const shaped = (k: Key): Key => (k.shape ? { ...k, shape: change(k.shape) } : k);
  return { ...setForm(l, key, change(own)), keys: list ? { ...l.keys, [key]: list.map(shaped) } : l.keys };
}
