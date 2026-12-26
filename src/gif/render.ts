import type { Img, Steady } from '../effects/types';
import { cloneImg, createImg } from '../effects/util';
import { generateBackground, type BackgroundStyle } from '../engine/background';
import { REFERENCE_SIDE } from '../engine/pipeline';
import { behindPicture, effectDef, layerAnim, layerParams, layerPresence, type BlendMode, type Layer } from './layers';

const BLEND: Record<BlendMode, (under: number, over: number) => number> = {
  normal: (_, b) => b,
  replace: (_, b) => b,
  screen: (a, b) => 255 - ((255 - a) * (255 - b)) / 255,
  multiply: (a, b) => (a * b) / 255,
  overlay: (a, b) => (a < 128 ? (2 * a * b) / 255 : 255 - (2 * (255 - a) * (255 - b)) / 255),
  add: (a, b) => Math.min(255, a + b),
  difference: (a, b) => Math.abs(a - b),
};

/** Brightness / contrast / saturation of a layer. `img` is modified. */
function adjust(img: Img, layer: Layer): void {
  if (!layer.brightness && !layer.contrast && !layer.saturation) return;
  const add = layer.brightness * 1.28;
  const contrast = 1 + layer.contrast / 100;
  const sat = 1 + layer.saturation / 100;
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const gray = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    for (let c = 0; c < 3; c++) {
      d[i + c] = (gray + (d[i + c] - gray) * sat - 128) * contrast + 128 + add;
    }
  }
}

/** Finished layer pictures, so that moving one slider does not draw the other layers again. */
export class LayerCache {
  private items = new Map<string, Img>();
  private bytes = 0;
  constructor(private readonly limit: number) {}
  get(key: string, make: () => Img): Img {
    let img = this.items.get(key);
    if (img) this.items.delete(key);
    else {
      img = make();
      this.bytes += img.data.length;
    }
    this.items.set(key, img);
    for (const [old, dropped] of this.items) {
      if (this.bytes <= this.limit || old === key) break;
      this.items.delete(old);
      this.bytes -= dropped.data.length;
    }
    return img;
  }
}

/** What the picture of a layer depends on; opacity and mixing come later. */
function layerKey(layer: Layer, t: number, seed: number): string {
  const { uid: _uid, enabled: _enabled, opacity: _opacity, blend: _blend, clip: _clip, under: _under, ...rest } = layer;
  return JSON.stringify([rest, t, seed]);
}

/** Produces the layer's own picture from the one it is applied to. */
function layerImage(below: Img, layer: Layer, t: number, seed: number, steady?: Steady): Img {
  const anim = layerAnim(layer, t);
  const scale = Math.max(below.width, below.height) / REFERENCE_SIDE;
  if (layer.kind === 'background') {
    const params = layerParams(layer);
    const picture = generateBackground(below.width, below.height, { style: layer.ref as BackgroundStyle, seed, ...params }, anim);
    adjust(picture, layer);
    return picture;
  }
  const def = effectDef(layer.ref)!;
  const out = def.fn(below, layerParams(layer), { scale, seed, g: 1, h: 0.5, anim, steady });
  const own = out === below ? cloneImg(out) : out;
  // The JPEG codec has no alpha channel; give the picture its transparency back.
  if (layer.ref === 'jpegCorrupt') for (let i = 3; i < own.data.length; i += 4) own.data[i] = below.data[i];
  adjust(own, layer);
  return own;
}

/**
 * Lays `over` onto `below`. Opacity fades between the two (alpha included), so a
 * displacement effect can move the outline of a transparent picture.
 */
function composite(below: Img, over: Img, layer: Layer, base: Img, presence: number): Img {
  const out = createImg(below.width, below.height);
  const d = out.data;
  const a = below.data;
  const b = over.data;
  const mix = BLEND[layer.blend];
  const normal = layer.blend === 'normal' || layer.blend === 'replace';
  const opacity = (layer.opacity / 100) * presence;
  const background = layer.kind === 'background';
  for (let i = 0; i < d.length; i += 4) {
    const k = layer.clip ? (opacity * base.data[i + 3]) / 255 : opacity;
    const belowA = a[i + 3] / 255;
    const overA = b[i + 3] / 255;
    // An overlay background covers; an effect replaces what it was computed from.
    const wa = belowA * (background ? 1 - k * overA : 1 - k);
    const wb = overA * k;
    const alpha = wa + wb;
    for (let c = 0; c < 3; c++) {
      const top = normal ? b[i + c] : b[i + c] + (mix(a[i + c], b[i + c]) - b[i + c]) * belowA;
      d[i + c] = alpha > 0 ? (a[i + c] * wa + top * wb) / alpha : a[i + c];
    }
    d[i + 3] = alpha * 255;
  }
  return out;
}

/** Source-over of the untouched PNG onto the layers placed behind it. */
function placeBase(behind: Img, base: Img): Img {
  const out = createImg(base.width, base.height);
  const d = out.data;
  const s = base.data;
  const u = behind.data;
  for (let i = 0; i < d.length; i += 4) {
    const top = s[i + 3] / 255;
    const rest = (u[i + 3] / 255) * (1 - top);
    const alpha = top + rest;
    for (let c = 0; c < 3; c++) d[i + c] = alpha > 0 ? (s[i + c] * top + u[i + c] * rest) / alpha : s[i + c];
    d[i + 3] = alpha * 255;
  }
  return out;
}

/** The first layer of a stack counts this much against the last one, so the order still matters. */
const FIRST_WEIGHT = 0.85;

/**
 * Puts several layers on the picture at the same time. Each one is made from the
 * same clean picture, and in every pixel its changes, up and down, are added to
 * those of the others as a p-norm: a strong change does not erase a weak one, and
 * many together do not burn the picture out. Transparent parts of a layer change
 * nothing, so they cannot erase a layer below.
 */
class Stack {
  private readonly up: Float32Array;
  private readonly down: Float32Array;
  private readonly power: 2 | 4;
  /** `count` layers are expected; a few may add up more freely than many. */
  constructor(
    private readonly img: Img,
    count: number,
  ) {
    this.up = new Float32Array(img.data.length);
    this.down = new Float32Array(img.data.length);
    this.power = count > 3 ? 4 : 2;
  }
  add(layer: Img, weight: number): void {
    const { up, down } = this;
    const steep = this.power === 4;
    const a = this.img.data;
    const b = layer.data;
    for (let i = 0; i < a.length; i += 4) {
      const ka = a[i + 3] / 255;
      const kb = b[i + 3] / 255;
      for (let c = 0; c < 4; c++) {
        const v = (c < 3 ? b[i + c] * kb - a[i + c] * ka : b[i + 3] - a[i + 3]) * weight;
        const p = steep ? v * v * v * v : v * v;
        if (v > 0) up[i + c] += p;
        else down[i + c] += p;
      }
    }
  }
  /** Applies the collected changes to `onto`, which is the clean picture unless a layer has replaced it. */
  done(onto: Img): Img {
    const { up, down } = this;
    const steep = this.power === 4;
    const out = createImg(onto.width, onto.height);
    const a = onto.data;
    const d = out.data;
    const root = (v: number) => (steep ? Math.sqrt(Math.sqrt(v)) : Math.sqrt(v));
    const change = (i: number) => root(up[i]) - root(down[i]);
    for (let i = 0; i < a.length; i += 4) {
      const ka = a[i + 3] / 255;
      const alpha = Math.min(255, Math.max(0, a[i + 3] + change(i + 3)));
      const k = alpha > 0 ? 255 / alpha : 0;
      for (let c = 0; c < 3; c++) d[i + c] = k ? (a[i + c] * ka + change(i + c)) * k : a[i + c];
      d[i + 3] = alpha;
    }
    return out;
  }
}

interface Options {
  /** Keeps layer pictures for the next time; `base` names the base picture. */
  kept?: { cache: LayerCache; base: string };
  /** A layer that cannot be drawn is left out and reported here. */
  onBroken?: (layer: Layer, reason: string) => void;
  /** Called after every layer with the share of the work that is done. */
  onLayer?: (share: number) => void;
  /** For a frame of a video: its clip. */
  steady?: Steady;
}

/**
 * One frame of the composition at loop time t. `base` is never modified, and the
 * preview and the export both call exactly this function.
 */
export function renderFrame(base: Img, layers: readonly Layer[], t: number, seed: number, { kept, onBroken, onLayer, steady }: Options = {}): Img {
  const active = layers.filter((l) => l.enabled && l.opacity > 0);
  const under = active.filter(behindPicture);
  const over = active.filter((l) => !behindPicture(l));
  const size = `${base.width}x${base.height}`;
  // A background is drawn from its settings alone, an effect from the picture below.
  const below = kept && `${kept.base}|${size}|${JSON.stringify(under)}`;
  let laidDown = 0;
  /** The layer laid on `from`, or null when it adds nothing now. */
  const laid = (from: Img, l: Layer, onto: Img = from): Img | null => {
    const presence = layerPresence(l, t);
    if (presence === 0) return null;
    const make = () => layerImage(from, l, t, seed, steady);
    try {
      const own = kept ? kept.cache.get(`${l.kind === 'background' ? size : below}|${layerKey(l, t, seed)}`, make) : make();
      return composite(onto, own, l, base, presence);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      // Without memory the other layers would fail too.
      if (/memory|alloc|array length/i.test(reason)) throw err;
      onBroken?.(l, reason);
      return null;
    } finally {
      onLayer?.(++laidDown / active.length);
    }
  };

  let img = base;
  if (under.length) {
    let behind = createImg(base.width, base.height);
    // Behind the picture there is nothing to clip against, so `clip` is ignored.
    for (const l of under) behind = laid(behind, { ...l, clip: false }) ?? behind;
    img = placeBase(behind, base);
  }
  if (!over.length) return img === base ? cloneImg(base) : img;
  if (over.length === 1) return laid(img, over[0]) ?? cloneImg(img);

  let ground = img;
  let stack: Stack | null = null;
  over.forEach((l, i) => {
    if (l.blend === 'replace') {
      ground = laid(img, l, stack ? stack.done(ground) : ground) ?? (stack ? stack.done(ground) : ground);
      stack = null;
      return;
    }
    const picture = laid(img, l);
    if (!picture) return;
    stack ??= new Stack(img, over.length);
    stack.add(picture, FIRST_WEIGHT + ((1 - FIRST_WEIGHT) * i) / (over.length - 1));
  });
  // TypeScript does not see the assignments inside the loop.
  const rest = stack as Stack | null;
  return rest ? rest.done(ground) : ground === base ? cloneImg(base) : ground;
}

/** Share of pixels that differ visibly (any channel by more than `step`). */
function changedShare(a: Img, b: Img, step = 16): number {
  let n = 0;
  const x = a.data;
  const y = b.data;
  for (let i = 0; i < x.length; i += 4) {
    if (
      Math.abs(x[i] - y[i]) > step ||
      Math.abs(x[i + 1] - y[i + 1]) > step ||
      Math.abs(x[i + 2] - y[i + 2]) > step ||
      Math.abs(x[i + 3] - y[i + 3]) > step
    )
      n++;
  }
  return n / (x.length / 4);
}

/** Why a layer that is switched on does nothing, or does not move. */
export type LayerTrouble = 'invisible' | 'behind' | 'covered' | 'motion0' | 'still' | 'broken';
export interface LayerCheck {
  uid: string;
  trouble: LayerTrouble;
  /** For a broken layer: what the effect said. */
  reason?: string;
}

/** Share of the picture that has to change before a movement can be noticed. */
const NOTICEABLE = 0.005;
const CHECK_TIMES = [0, 0.13, 0.27, 0.41, 0.58, 0.72, 0.87];

/** Uids of layers completely hidden under a later one that replaces everything. */
export function coveredLayers(layers: readonly Layer[]): string[] {
  const over = layers.filter((l) => l.enabled && !behindPicture(l));
  const covers = (l: Layer) => l.blend === 'replace' && l.opacity === 100 && l.duration === 100 && !l.clip;
  return over.filter((_, i) => over.slice(i + 1).some(covers)).map((l) => l.uid);
}

function isOpaque({ data }: Img): boolean {
  for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return false;
  return true;
}

/** Looks at one layer on its own, on this very picture; null = it is seen and it moves. */
export function checkLayer(base: Img, layer: Layer, seed: number): LayerCheck | null {
  const { uid } = layer;
  if (layer.opacity === 0) return { uid, trouble: 'invisible' };
  if (behindPicture(layer) && isOpaque(base)) return { uid, trouble: 'behind' };
  let reason: string | undefined;
  const frame = (t: number) => renderFrame(base, [layer], t, seed, { onBroken: (_, why) => (reason ??= why) });
  const first = frame(CHECK_TIMES[0]);
  const moves = CHECK_TIMES.slice(1).some((t) => changedShare(first, frame(t)) > NOTICEABLE);
  if (reason !== undefined) return { uid, trouble: 'broken', reason };
  if (moves) return null;
  return { uid, trouble: layer.motion === 0 ? 'motion0' : 'still' };
}
