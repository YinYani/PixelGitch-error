import { BACKGROUND_STYLES } from '../../engine/background';
import { FRACTALS } from '../../fractals/catalog';
import { effectDef } from '../../gif/layers';
import { BLENDS, type BlendMode } from '../blend';
import { SHAPE_FORMS, TEXT_LOOKS, type PathPoint, type ShapeStyle, type TextStyle } from '../drawn';
import type { LayerEffect } from '../effects';
import { MASK_USES, PARTICLE_LOOKS, type Gen } from '../generate/kinds';
import { MASK_MODES, type Mask } from '../mask';
import {
  defaultValues,
  FPS_LIST,
  LIMITS,
  newComp,
  newId,
  newTrack,
  trackOf,
  valueKeys,
  within,
  type Asset,
  type Composition,
  type Key,
  type Layer,
  type LayerKind,
  type Project,
  type Track,
} from '../model';

/**
 * Reads a project that comes from a file or from an older version. What it knows is
 * checked and what is missing gets its usual value, so nothing in a file can stop the studio.
 * Everything else passes as it is: a project that was saved comes back unchanged.
 */

type Raw = Record<string, unknown>;
const raw = (v: unknown): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : {});
const list = (v: unknown): Raw[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const num = (v: unknown, usual: number) => (isNumber(v) ? v : usual);
const text = (v: unknown, usual = '') => (typeof v === 'string' ? v : usual);
const one = <T>(all: readonly T[], v: unknown, usual: T): T => (all.includes(v as T) ? (v as T) : usual);
const colour = (v: unknown, usual: string) => (/^#[0-9a-f]{6}$/i.test(text(v)) ? (v as string) : usual);
/** Whole frames. */
const frames = (v: unknown, usual: number, min = 0) => Math.max(min, Math.round(num(v, usual)));
/** An optional field stays away when it is not there. */
const maybe = <T>(name: string, v: T | undefined) => (v === undefined ? {} : { [name]: v });
const numbers = (v: unknown): Record<string, number> => Object.fromEntries(Object.entries(raw(v)).filter((x): x is [string, number] => isNumber(x[1])));

const KINDS: readonly LayerKind[] = ['video', 'image', 'gif', 'audio', 'solid', 'comp', 'text', 'shape', 'adjust', 'fractal', 'background', 'particles'];
const ASSETS = ['video', 'image', 'gif', 'audio'] as const;
const PAINTS = ['none', 'color', 'linear', 'radial'] as const;
/** The longest composition in frames. */
const MOST_FRAMES = LIMITS.duration.max * 60;

const pathOf = (v: unknown): PathPoint[] | undefined =>
  Array.isArray(v)
    ? v.map((p) => {
        const { x, y, inX, inY, outX, outY } = raw(p);
        return { x: num(x, 0), y: num(y, 0), inX: num(inX, 0), inY: num(inY, 0), outX: num(outX, 0), outY: num(outY, 0) };
      })
    : undefined;

function keysOf(v: unknown): Key[] {
  const keys = list(v).filter((k) => isNumber(k.at) && isNumber(k.value));
  const sorted = keys
    .map((k): Key => {
      const { ease, shape, ...rest } = k;
      const curve = Array.isArray(ease) && ease.length === 4 && ease.every(isNumber) ? (ease as unknown as Key['ease']) : undefined;
      return { ...rest, id: text(k.id) || newId(), at: Math.round(k.at as number), value: k.value as number, ...maybe('ease', curve), ...maybe('shape', pathOf(shape)) };
    })
    .sort((a, b) => a.at - b.at);
  return sorted.filter((k, i) => !i || k.at !== sorted[i - 1].at);
}

const paints = (v: Raw) => ({ fill: one(PAINTS, v.fill, 'color'), stroke: one(PAINTS, v.stroke, 'none'), shadow: !!v.shadow });
const textOf = (v: Raw): TextStyle => ({
  ...v,
  ...paints(v),
  content: text(v.content),
  font: text(v.font, 'sans-serif').replace(/["\\,]/g, ' '),
  weight: within(num(v.weight, 700), { min: 100, max: 900 }),
  italic: !!v.italic,
  align: one(['left', 'center', 'right'] as const, v.align, 'center'),
  look: one(TEXT_LOOKS, v.look, 'fade'),
  by: one(['letter', 'word', 'line'] as const, v.by, 'letter'),
});
function shapeOf(v: Raw): ShapeStyle | undefined {
  const form = one(SHAPE_FORMS, v.form, 'rect');
  const path = pathOf(v.path);
  if ((form === 'path' || form === 'line') && !path?.length) return undefined;
  return { ...v, ...paints(v), form, soft: !!v.soft, ...maybe('path', path) } as ShapeStyle;
}

function genOf(v: Raw): Gen | undefined {
  const seed = num(v.seed, 1);
  const fractal = (x: unknown) => (x === 'hybrid' || FRACTALS.some((f) => f.id === x) ? (x as 'hybrid') : ('julia' as const));
  const to = v.to ? raw(v.to) : undefined;
  if (v.kind === 'fractal')
    return { ...v, kind: 'fractal', fractal: fractal(v.fractal), seed, flow: numbers(v.flow), ...maybe('to', to && { ...to, fractal: fractal(to.fractal), seed: num(to.seed, 1) }) };
  const form = (x: Raw) => ({ ...x, style: one(BACKGROUND_STYLES, x.style, 'spectral'), seed: num(x.seed, 1), density: num(x.density, 58) });
  if (v.kind === 'background')
    return { ...v, ...form(v), kind: 'background', seamless: !!v.seamless, motion: num(v.motion, 0), period: Math.max(0.1, num(v.period, 10)), ...maybe('to', to && form(to)) };
  if (v.kind !== 'particles') return undefined;
  const mask = v.mask ? raw(v.mask) : undefined;
  return {
    ...v,
    ...{ kind: 'particles', look: one(PARTICLE_LOOKS, v.look, 'glow'), seed, burst: !!v.burst, ready: !!v.ready, shine: !!v.shine },
    ...maybe('mask', mask && { layerId: text(mask.layerId), use: one(MASK_USES, mask.use, 'inside'), by: one(['alpha', 'light'] as const, mask.by, 'alpha') }),
  } as Gen;
}

const masksOf = (v: unknown): Mask[] =>
  list(v).flatMap((m, i) => {
    const shape = one(['rect', 'ellipse', 'path'] as const, m.shape, 'rect');
    const path = pathOf(m.path);
    if ((shape === 'path' && !path?.length) || !text(m.id)) return [];
    return [{ ...m, id: text(m.id), shape, number: num(m.number, i + 1), mode: one(MASK_MODES, m.mode, 'add'), ...maybe('path', path) } as Mask];
  });

const effectsOf = (v: unknown): LayerEffect[] =>
  list(v)
    .filter((e) => effectDef(text(e.ref)) && text(e.id))
    .map((e) => ({ ...e, enabled: e.enabled !== false, seed: num(e.seed, 1), blend: text(e.blend, 'normal'), since: num(e.since, 0), values: numbers(e.values) }) as unknown as LayerEffect);

function layerOf(v: Raw, comp: Composition, assets: ReadonlySet<string>, comps: ReadonlySet<string>): Layer | null {
  const kind = one(KINDS, v.kind, 'solid');
  if (!KINDS.includes(v.kind as LayerKind) || !trackOf(comp, { trackId: text(v.trackId) })) return null;
  if ((ASSETS as readonly string[]).includes(kind) && !assets.has(text(v.assetId))) return null;
  if (kind === 'comp' && !comps.has(text(v.compId))) return null;
  const drawn = kind === 'text' ? { text: textOf(raw(v.text)) } : kind === 'shape' ? { shape: shapeOf(raw(v.shape)) } : {};
  if ('shape' in drawn && !drawn.shape) return null;
  const gen = v.gen ? genOf(raw(v.gen)) : undefined;
  if (['fractal', 'background', 'particles'].includes(kind) && gen?.kind !== kind) return null;
  const { keys, masks, effects, gen: _gen, text: _text, shape: _shape, blend, loop, ...rest } = v;
  const span = raw(loop);
  const layer = {
    ...rest,
    ...drawn,
    ...maybe('gen', gen),
    ...{ id: text(v.id) || newId(), kind, name: text(v.name), trackId: text(v.trackId) },
    ...{ start: Math.min(MOST_FRAMES, frames(v.start, 0)), length: Math.min(MOST_FRAMES, frames(v.length, 1, 1)), offset: num(v.offset, 0), muted: !!v.muted },
    values: { ...defaultValues(comp.width / 2, comp.height / 2), ...numbers(v.values) },
    ...maybe('masks', masks === undefined ? undefined : masksOf(masks)),
    ...maybe('effects', effects === undefined ? undefined : effectsOf(effects)),
    ...maybe('blend', (blend as string) in BLENDS ? (blend as BlendMode) : undefined),
    ...maybe('loop', isNumber(span.from) && isNumber(span.to) && span.to > span.from ? { from: span.from, to: span.to } : undefined),
  } as Layer;
  // Numbers that have to be numbers when they are there at all.
  for (const name of ['speed', 'freeze', 'fadeIn', 'fadeOut'] as const) if (name in layer && !isNumber(layer[name])) delete layer[name];
  if (layer.speed !== undefined && layer.speed <= 0) delete layer.speed;
  if (kind === 'solid') layer.color = colour(v.color, '#ffffff');
  if (keys !== undefined) {
    const own = new Set<string>(valueKeys(layer));
    const good = Object.entries(raw(keys)).flatMap(([name, x]): [string, Key[]][] => {
      const all = own.has(name) ? keysOf(x) : [];
      return all.length ? [[name, all]] : [];
    });
    if (good.length) layer.keys = Object.fromEntries(good);
  }
  return layer;
}

function compOf(v: Raw, assets: ReadonlySet<string>, comps: ReadonlySet<string>): Composition {
  const usual = newComp('');
  const side = (x: unknown, d: number) => Math.round(within(num(x, d), LIMITS.side));
  const tracks = list(v.tracks)
    .filter((t) => text(t.id))
    .map((t) => ({ ...newTrack(one(['picture', 'sound'] as const, t.kind, 'picture')), ...t, locked: !!t.locked, hidden: !!t.hidden, solo: !!t.solo }) as Track);
  const comp: Composition = {
    ...usual,
    ...v,
    ...{ id: text(v.id) || newId(), name: text(v.name), width: side(v.width, usual.width), height: side(v.height, usual.height) },
    ...{ fps: one(FPS_LIST, v.fps, usual.fps), length: Math.min(MOST_FRAMES, frames(v.length, usual.length, 1)) },
    ...{ background: v.background === null ? null : colour(v.background, '#000000'), tracks, layers: [] },
    markers: (Array.isArray(v.markers) ? v.markers : []).filter(isNumber),
  };
  return { ...comp, layers: list(v.layers).flatMap((l) => layerOf(l, comp, assets, comps) ?? []) };
}

/** A composition that shows itself, however deep, would never end. */
function untangle(comps: Composition[]): Composition[] {
  const done = new Map<string, Composition>();
  const open = new Set<string>();
  const visit = (comp: Composition): void => {
    open.add(comp.id);
    const layers = comp.layers.filter((l) => {
      if (l.kind !== 'comp') return true;
      if (open.has(l.compId!)) return false;
      if (!done.has(l.compId!)) visit(comps.find((c) => c.id === l.compId)!);
      return true;
    });
    open.delete(comp.id);
    done.set(comp.id, layers.length === comp.layers.length ? comp : { ...comp, layers });
  };
  for (const comp of comps) if (!done.has(comp.id)) visit(comp);
  return comps.map((c) => done.get(c.id)!);
}

/** null = this is no project at all. */
export function readProject(v: unknown): Project | null {
  const { assets, comps } = raw(v);
  const files = list(assets)
    .filter((a) => text(a.id) && ASSETS.includes(a.kind as Asset['kind']))
    .map(
      (a) =>
        ({
          ...a,
          ...{ name: text(a.name), width: num(a.width, 0), height: num(a.height, 0), duration: num(a.duration, 0), hasSound: !!a.hasSound, bytes: num(a.bytes, 0) },
        }) as Asset,
    );
  const all = list(comps).filter((c) => text(c.id));
  if (!all.length) return null;
  const [assetIds, compIds] = [new Set(files.map((a) => a.id)), new Set(all.map((c) => c.id as string))];
  return { version: 1, assets: files, comps: untangle(all.map((c) => compOf(c, assetIds, compIds))) };
}
