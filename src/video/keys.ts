import { splitEase, type Ease } from './curve';
import { numbered, setForm, shapeFits, shapeFor } from './maskPath';
import { drawnUses } from './drawn';
import { genLimits, hasGenValue } from './generate/kinds';
import { isGenValue } from './generate/values';
import {
  canSound,
  isLocked,
  isSound,
  keyBefore,
  newId,
  sourceSeconds,
  valueAt,
  valueKeys,
  VALUE_LIMITS,
  valueLimits,
  within,
  type Composition,
  type Key,
  type Layer,
  type Project,
  type ValueKey,
} from './model';
import { isEffectKey, retimeEffects, setEffectNumber } from './effects';
import { isRemapped } from './time';

/** Changes of animated values. Like in edit.ts, every function leaves the old composition as it was. */

/** Names one key of a composition. */
export type KeyRef = string;
export const keyRef = (l: Pick<Layer, 'id'>, value: ValueKey, key: Pick<Key, 'id'>): KeyRef => `${l.id}/${value}/${key.id}`;

/** Values that mean something for a layer. */
export const valuesOf = (p: Project, l: Layer): ValueKey[] =>
  valueKeys(l).filter((k) => (isGenValue(k) ? hasGenValue(l, k) : (drawnUses(l, k) ?? (k === 'time' ? isRemapped(l) : k === 'volume' || k === 'pan' ? canSound(p, l) : !isSound(l)))));

/** Another number without a key. */
const setNumber = (l: Layer, value: ValueKey, number: number): Layer =>
  isEffectKey(value) ? setEffectNumber(l, value, number) : { ...l, values: { ...l.values, [value]: number } };

/** What a value of this layer may be: a moment cannot lie after the end of the source. */
export const limitsOf = (p: Project, l: Layer, value: ValueKey) =>
  isGenValue(value) ? genLimits(l, value) : value === 'time' ? { min: 0, max: Math.min(VALUE_LIMITS.time.max, sourceSeconds(p, l)) } : valueLimits(l, value);

/** The frame of the layer under the playhead; beside the layer its nearest one. */
export const localFrame = (l: Layer, frame: number) => within(Math.round(frame) - l.start, { min: 0, max: l.length - 1 });

export const keyAt = (l: Layer, value: ValueKey, at: number) => l.keys?.[value]?.find((k) => k.at === at);

/** In order and one for a frame; of two on the same frame the later one in the list stays. */
const ordered = (list: readonly Key[]): Key[] => [...new Map(list.map((k) => [k.at, k])).values()].sort((a, b) => a.at - b.at);

/** Another list of keys; when none are left, the value stays as it was at the first of them. */
export function withKeys(l: Layer, value: ValueKey, list: readonly Key[]): Layer {
  const { [value]: old, ...rest } = l.keys ?? {};
  if (list.length) return { ...l, keys: { ...rest, [value]: numbered(value, ordered(list)) } };
  const free = { ...l, keys: Object.keys(rest).length ? rest : undefined };
  if (!old?.length) return free;
  const next = setNumber(free, value, old[0].value);
  // A form stays as it was there.
  return old[0].shape ? setForm(next, value, old[0].shape) : next;
}

/** A new key, or another value for the one that is there. The way around a new key stays as it was. */
export function putKey(l: Layer, value: ValueKey, at: number, number: number, more: Pick<Key, 'shape'> = shapeFor(l, value, at)): Layer {
  const list = l.keys?.[value] ?? [];
  if (keyAt(l, value, at))
    return withKeys(
      l,
      value,
      list.map((k) => (k.at === at ? { ...k, value: number, ...more } : k)),
    );
  const i = keyBefore(list, at);
  const [a, b] = [list[i], list[i + 1]];
  const [before, after] = a && b ? splitEase(a.ease, (at - a.at) / (b.at - a.at)) : [a?.ease, undefined];
  return withKeys(l, value, [...list.map((k) => (k === a ? { ...k, ease: before } : k)), { id: newId(), at, value: number, ease: after, ...more }]);
}

/** Sets values as they are seen at frame `at` of the layer: animated ones get a key there. */
export function putValues(l: Layer, patch: Partial<Record<ValueKey, number>>, at: number): Layer {
  let next = l;
  for (const [value, number] of Object.entries(patch) as [ValueKey, number][]) {
    if (next.keys?.[value]) next = putKey(next, value, at, number);
    else if (value !== 'time') next = setNumber(next, value, number);
  }
  return next;
}

/** Puts keys for these values at a frame of the layer, or takes them away. */
export const switchKeys = (l: Layer, values: readonly ValueKey[], at: number, on: boolean): Layer =>
  values.reduce(
    (next, value) =>
      on
        ? putKey(next, value, at, valueAt(next, value, at))
        : withKeys(
            next,
            value,
            (next.keys?.[value] ?? []).filter((k) => k.at !== at),
          ),
    l,
  );

/** Every key moved in time by a rule of its own, as when the layer is cut or runs faster. */
export function retimeKeys(old: Layer, place: (at: number) => number): Layer {
  const l = retimeEffects(old, place);
  if (!l.keys) return l;
  const keys = Object.fromEntries(
    Object.entries(l.keys).map(([value, list]) => [
      value,
      numbered(value, ordered(list.map((k) => ({ ...k, at: Math.round(place(k.at)) })))),
    ]),
  );
  return { ...l, keys };
}

/** Goes through the chosen keys of layers that may be changed. */
function changeLists(comp: Composition, change: (l: Layer, value: ValueKey, list: readonly Key[]) => readonly Key[]): Composition {
  let changed = false;
  const layers = comp.layers.map((l) => {
    if (!l.keys || isLocked(comp, l)) return l;
    let next = l;
    for (const [value, list] of Object.entries(l.keys) as [ValueKey, readonly Key[]][]) {
      const now = change(l, value, list);
      if (now === list) continue;
      next = withKeys(next, value, now);
      changed = true;
    }
    return next;
  });
  return changed ? { ...comp, layers } : comp;
}

const chosenIn = (refs: ReadonlySet<KeyRef>, l: Layer, value: ValueKey, list: readonly Key[]) => list.filter((k) => refs.has(keyRef(l, value, k)));

export const removeKeys = (comp: Composition, refs: ReadonlySet<KeyRef>) =>
  changeLists(comp, (l, value, list) => {
    const gone = new Set(chosenIn(refs, l, value, list));
    return gone.size ? list.filter((k) => !gone.has(k)) : list;
  });

/** Moves keys in time and, when `up` is given, also changes their values. A key that was in the way is replaced. */
export function moveKeys(p: Project, comp: Composition, refs: ReadonlySet<KeyRef>, by: number, up?: (l: Layer, value: ValueKey) => number): Composition {
  // All of them go equally far, and none leaves its layer.
  let [least, most] = [-Infinity, Infinity];
  for (const l of comp.layers)
    for (const [value, list] of Object.entries(l.keys ?? {}) as [ValueKey, readonly Key[]][])
      for (const k of isLocked(comp, l) ? [] : chosenIn(refs, l, value, list)) {
        least = Math.max(least, Math.min(0, -k.at));
        most = Math.min(most, Math.max(0, l.length - 1 - k.at));
      }
  const shift = Math.min(most, Math.max(least, by));
  return changeLists(comp, (l, value, list) => {
    const moved = new Set(chosenIn(refs, l, value, list));
    if (!moved.size) return list;
    const add = up?.(l, value) ?? 0;
    return [
      ...list.filter((k) => !moved.has(k)),
      ...[...moved].map((k) => ({ ...k, at: k.at + shift, value: add ? within(Math.round((k.value + add) * 1000) / 1000, limitsOf(p, l, value)) : k.value })),
    ];
  });
}

export const setKeys = (p: Project, comp: Composition, refs: ReadonlySet<KeyRef>, patch: { value?: number; ease?: Ease }) =>
  changeLists(comp, (l, value, list) => {
    const chosen = new Set(chosenIn(refs, l, value, list));
    if (!chosen.size) return list;
    const own = patch.value === undefined ? patch : { ...patch, value: within(patch.value, limitsOf(p, l, value)) };
    return list.map((k) => (chosen.has(k) ? { ...k, ...own } : k));
  });

/** Copied keys: for every layer they came from, its values with frames counted from the first key. */
export type CopiedKeys = LayerKeysCopy[];
type LayerKeysCopy = { value: ValueKey; keys: Omit<Key, 'id'>[] }[];

export function copyKeys(comp: Composition, refs: ReadonlySet<KeyRef>): CopiedKeys {
  const found = comp.layers.map((l) => ({
    l,
    lists: (Object.entries(l.keys ?? {}) as [ValueKey, readonly Key[]][])
      .map(([value, list]) => ({ value, keys: chosenIn(refs, l, value, list) }))
      .filter((x) => x.keys.length),
  }));
  const from = Math.min(...found.flatMap(({ l, lists }) => lists.flatMap((x) => x.keys.map((k) => l.start + k.at))));
  return found
    .filter((x) => x.lists.length)
    .map(({ l, lists }) => lists.map(({ value, keys }) => ({ value, keys: keys.map(({ id: _, ...k }) => ({ ...k, at: l.start + k.at - from })) })));
}

/** Puts copied keys at `frame` into the layers: into all of them the same, or one after another when they came from several. */
export function pasteKeys(p: Project, comp: Composition, ids: ReadonlySet<string>, copied: CopiedKeys, frame: number): { comp: Composition; made: KeyRef[] } {
  const made: KeyRef[] = [];
  let turn = 0;
  const layers = comp.layers.map((l) => {
    if (!ids.has(l.id) || isLocked(comp, l) || !copied.length) return l;
    const fits = valuesOf(p, l);
    let next = l;
    for (const { value, keys } of copied[turn++ % copied.length]) {
      if (!fits.includes(value)) continue;
      const fresh = keys
        .map((k) => ({ ...k, id: newId(), at: frame - l.start + k.at, value: within(k.value, limitsOf(p, l, value)) }))
        .filter((k) => k.at >= 0 && k.at < l.length && shapeFits(l, value, k));
      if (!fresh.length) continue;
      next = withKeys(next, value, [...(next.keys?.[value] ?? []), ...fresh]);
      made.push(...fresh.map((k) => keyRef(l, value, k)));
    }
    return next;
  });
  return { comp: made.length ? { ...comp, layers } : comp, made };
}

/** Frames of the composition with a key of these layers, in order. */
export const keyFrames = (comp: Composition, ids: ReadonlySet<string>): number[] =>
  [
    ...new Set(comp.layers.filter((l) => ids.has(l.id)).flatMap((l) => Object.values(l.keys ?? {}).flatMap((list) => list.map((k) => l.start + k.at)))),
  ].sort((a, b) => a - b);
