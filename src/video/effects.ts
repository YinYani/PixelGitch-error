import type { ParamDef } from '../effects/types';
import { BLEND_MODES, controlDefault, createLayer, effectDef, LAYER_CONTROLS, type BlendMode } from '../gif/layers';
import type { TextKey } from '../i18n';
import type { Step } from './chain';
import { newId, valueAt, type Key, type Layer } from './model';

/** Effects of a layer: plain data in the project. Their numbers are animated like all the others. */

export interface LayerEffect {
  id: string;
  /** Id from the registry of effects. */
  ref: string;
  enabled: boolean;
  seed: number;
  blend: BlendMode;
  /** Frames its movement has already run when the layer begins; it goes on through a cut. */
  since: number;
  /** Names from `effectValues`. */
  values: Readonly<Record<string, number>>;
}

/** Names an animated number of an effect among the values of a layer. */
export type EffectKey = `fx:${string}`;
export const effectKey = (effectId: string, name: string): EffectKey => `fx:${effectId}:${name}`;
export const isEffectKey = (key: string): key is EffectKey => key.startsWith('fx:');
const partsOf = (key: EffectKey) => {
  const [, id, name] = key.split(':');
  return { id, name };
};

/** One turn of the movement at full speed, seconds. */
const TURN_SECONDS = 4;

/** Settings every effect has. The `@` keeps them apart from parameters with the same name. */
const COMMON: ParamDef[] = [
  { key: '@strength', label: 'Strength', ...LAYER_CONTROLS.intensity },
  { key: '@opacity', label: 'Opacity', ...LAYER_CONTROLS.opacity },
  { key: '@motion', label: 'Motion Amount', ...LAYER_CONTROLS.motion, value: 0 },
  { key: '@speed', label: 'Motion speed, %', min: 0, max: 400, value: 100, needs: '@motion' },
  { key: '@scale', label: 'Scale', ...LAYER_CONTROLS.scale },
];
export const isCommon = (name: string) => name.startsWith('@');

/** These are damage, liquids and disasters: they live by themselves. The others only follow the video. */
const LIVELY = [
  ...['rgbSplit', 'mcuGlitch', 'jpegCorrupt', 'bitCorrupt', 'melt', 'liquid', 'perlinDrift', 'trails', 'noise'],
  ...['apocalypse', 'entropy', 'cataclysm', 'void'],
];

const known = new Map<string, ParamDef[]>();
/** All numbers of an effect with their limits. */
export function effectValues(ref: string): readonly ParamDef[] {
  let defs = known.get(ref);
  if (!defs) {
    const common = COMMON.map((d) => (d.key === '@motion' && LIVELY.includes(ref) ? { ...d, value: controlDefault(ref, 'motion') } : d));
    defs = [...(effectDef(ref)?.params ?? []), ...common];
    known.set(ref, defs);
  }
  return defs;
}

const effectOf = (l: Pick<Layer, 'effects'>, key: EffectKey) => l.effects?.find((e) => e.id === partsOf(key).id);
const defOf = (l: Pick<Layer, 'effects'>, key: EffectKey) => {
  const effect = effectOf(l, key);
  return effect && effectValues(effect.ref).find((d) => d.key === partsOf(key).name);
};

export const effectKeys = (l: Pick<Layer, 'effects'>): EffectKey[] =>
  (l.effects ?? []).flatMap((e) => effectValues(e.ref).map((d) => effectKey(e.id, d.key)));

export const effectNumber = (l: Pick<Layer, 'effects'>, key: EffectKey): number => effectOf(l, key)?.values[partsOf(key).name] ?? defOf(l, key)?.value ?? 0;

export const effectLimits = (l: Pick<Layer, 'effects'>, key: EffectKey): { min: number; max: number } => {
  const { min, max } = defOf(l, key) ?? { min: 0, max: 0 };
  return { min, max };
};

/** The effect and the setting a key belongs to. */
export const effectKeyNames = (l: Pick<Layer, 'effects'>, key: EffectKey): [TextKey, TextKey] | null => {
  const effect = effectOf(l, key);
  const def = defOf(l, key);
  return effect && def ? [effectDef(effect.ref)!.label, def.label] : null;
};

export const setEffectNumber = (l: Layer, key: EffectKey, value: number): Layer => {
  const { id, name } = partsOf(key);
  return { ...l, effects: l.effects?.map((e) => (e.id === id ? { ...e, values: { ...e.values, [name]: value } } : e)) };
};

/* Changes of the list */

export const newEffect = (ref: string): LayerEffect => ({
  id: newId(),
  ref,
  enabled: true,
  seed: newSeed(),
  blend: 'normal',
  since: 0,
  values: Object.fromEntries(effectValues(ref).map((d) => [d.key, d.value])),
});
export const newSeed = () => 1 + Math.floor(Math.random() * 999_999);

export const addEffect = (l: Layer, ref: string): Layer => ({ ...l, effects: [...(l.effects ?? []), newEffect(ref)] });

export const patchEffect = (l: Layer, id: string, patch: Partial<Pick<LayerEffect, 'enabled' | 'seed' | 'blend'>>): Layer => ({
  ...l,
  effects: l.effects?.map((e) => (e.id === id ? { ...e, ...patch } : e)),
});

/** Together with its keys. */
export function removeEffect(l: Layer, id: string): Layer {
  const effects = l.effects?.filter((e) => e.id !== id);
  const keys = Object.entries(l.keys ?? {}).filter(([key]) => !(isEffectKey(key) && partsOf(key).id === id));
  return { ...l, effects: effects?.length ? effects : undefined, keys: keys.length ? Object.fromEntries(keys) : undefined };
}

export function moveEffect(l: Layer, id: string, step: -1 | 1): Layer {
  const effects = [...(l.effects ?? [])];
  const at = effects.findIndex((e) => e.id === id);
  const to = at + step;
  if (at < 0 || !effects[to]) return l;
  [effects[at], effects[to]] = [effects[to], effects[at]];
  return { ...l, effects };
}

/** Settings as they are at the beginning. */
export function resetEffect(l: Layer, id: string): Layer {
  const old = l.effects?.find((e) => e.id === id);
  if (!old) return l;
  const { keys } = removeEffect(l, id);
  const { values, blend } = newEffect(old.ref);
  return { ...l, keys, effects: l.effects!.map((e) => (e.id === id ? { ...e, values, blend } : e)) };
}

/** Copied effects with their keys, by the name of the setting. */
export type CopiedEffects = { effect: LayerEffect; keys: Record<string, readonly Key[]> }[];

export const copyEffects = (l: Layer, id?: string): CopiedEffects =>
  (l.effects ?? [])
    .filter((e) => !id || e.id === id)
    .map((effect) => ({
      effect,
      keys: Object.fromEntries(
        Object.entries(l.keys ?? {}).flatMap(([key, list]) => (isEffectKey(key) && partsOf(key).id === effect.id ? [[partsOf(key).name, list]] : [])),
      ),
    }));

/** Puts them after the effects that are there. */
export function pasteEffects(l: Layer, copied: CopiedEffects): Layer {
  if (!copied.length) return l;
  const effects = [...(l.effects ?? [])];
  const keys: Record<string, readonly Key[]> = { ...l.keys };
  for (const { effect, keys: own } of copied) {
    const id = newId();
    effects.push({ ...effect, id });
    for (const [name, list] of Object.entries(own)) keys[effectKey(id, name)] = list.map((k) => ({ ...k, id: newId() }));
  }
  return { ...l, effects, keys: Object.keys(keys).length ? keys : undefined };
}

/** The clocks of the effects when the frames of a layer are counted anew. */
export const retimeEffects = (l: Layer, place: (at: number) => number): Layer =>
  l.effects ? { ...l, effects: l.effects.map((e) => ({ ...e, since: -place(-e.since) })) } : l;

/** Numbers as they are at a frame, without keys; the movement begins where it is then. */
export const stillEffects = (l: Layer, frame: number): Layer['effects'] =>
  l.effects?.map((e) => ({
    ...e,
    since: e.since + frame,
    values: Object.fromEntries(effectValues(e.ref).map((d) => [d.key, valueAt(l, effectKey(e.id, d.key), frame)])),
  }));

/* What is drawn */

const isOn = (e: LayerEffect) => e.enabled && !!effectDef(e.ref);
export const hasEffects = (l: Pick<Layer, 'effects'>) => !!l.effects?.some(isOn);

/** Sums of an animated speed, whole frame by whole frame; a list of keys is never changed, only replaced. */
const paths = new WeakMap<readonly Key[], { from: number; sums: number[] }>();

/** Frames of full speed that have passed at a frame of the layer. */
function passed(l: Layer, e: LayerEffect, frame: number): number {
  const key = effectKey(e.id, '@speed');
  const list = l.keys?.[key];
  if (!list?.length) return ((frame + e.since) * effectNumber(l, key)) / 100;
  let path = paths.get(list);
  if (!path || path.from !== e.since) paths.set(list, (path = { from: e.since, sums: [0] }));
  const at = Math.max(0, frame + e.since);
  const whole = Math.floor(at);
  const { sums } = path;
  const speed = (i: number) => valueAt(l, key, i - e.since) / 100;
  while (sums.length <= whole) sums.push(sums[sums.length - 1] + speed(sums.length - 0.5));
  return sums[whole] + (at - whole) * speed((whole + at) / 2);
}

/** The work for one frame of a layer. */
export function effectSteps(l: Layer, frame: number, fps: number): Step[] {
  return (l.effects ?? []).filter(isOn).flatMap((e) => {
    const v = (name: string) => valueAt(l, effectKey(e.id, name), frame);
    const [opacity, intensity, motion] = [v('@opacity'), v('@strength'), v('@motion')];
    if (opacity <= 0) return [];
    const own = effectDef(e.ref)!.params;
    // Names of a list have nothing between them.
    const params = Object.fromEntries(own.map((d) => [d.key, d.options ? Math.round(v(d.key)) : v(d.key)]));
    const blend = BLEND_MODES.includes(e.blend) ? e.blend : 'normal';
    const turns = motion > 0 ? passed(l, e, frame) / fps / TURN_SECONDS : 0;
    const layer = { ...createLayer('effect', e.ref), uid: e.id, params, opacity, intensity, motion, scale: v('@scale'), blend };
    return [{ layer, t: turns - Math.floor(turns), seed: e.seed }];
  });
}
