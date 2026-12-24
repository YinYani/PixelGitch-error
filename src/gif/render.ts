import type { Img } from '../effects/types';
import { cloneImg, createImg } from '../effects/util';
import { generateBackground, type BackgroundStyle } from '../engine/background';
import { REFERENCE_SIDE } from '../engine/pipeline';
import { effectDef, layerAnim, layerParams, type BlendMode, type Layer } from './layers';

const BLEND: Record<BlendMode, (under: number, over: number) => number> = {
  normal: (_, b) => b,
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

/** Produces the layer's own picture from the composite under it. */
function layerImage(below: Img, layer: Layer, t: number, seed: number): Img {
  const anim = layerAnim(layer, t);
  const scale = Math.max(below.width, below.height) / REFERENCE_SIDE;
  if (layer.kind === 'background') {
    const params = layerParams(layer);
    const picture = generateBackground(below.width, below.height, { style: layer.ref as BackgroundStyle, seed, ...params }, anim);
    adjust(picture, layer);
    return picture;
  }
  const def = effectDef(layer.ref)!;
  const out = def.fn(below, layerParams(layer), { scale, seed, g: 1, h: 0.5, anim });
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
function composite(below: Img, over: Img, layer: Layer, base: Img): Img {
  const out = createImg(below.width, below.height);
  const d = out.data;
  const a = below.data;
  const b = over.data;
  const mix = BLEND[layer.blend];
  const normal = layer.blend === 'normal';
  const opacity = layer.opacity / 100;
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

const behindBase = (l: Layer) => l.kind === 'background' && l.under;

/**
 * One frame of the composition at loop time t. `base` is never modified, and the
 * preview and the export both call exactly this function.
 */
export function renderFrame(base: Img, layers: readonly Layer[], t: number, seed: number): Img {
  const active = layers.filter((l) => l.enabled);
  const under = active.filter(behindBase);
  let img = base;
  if (under.length) {
    let behind = createImg(base.width, base.height);
    // Behind the picture there is nothing to clip against, so `clip` is ignored.
    for (const l of under) behind = composite(behind, layerImage(behind, l, t, seed), { ...l, clip: false }, base);
    img = placeBase(behind, base);
  }
  for (const l of active) {
    if (behindBase(l)) continue;
    img = composite(img, layerImage(img, l, t, seed), l, base);
  }
  return img === base ? cloneImg(base) : img;
}

/** Share of pixels that differ visibly (any channel by more than `step`). */
export function changedShare(a: Img, b: Img, step = 16): number {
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

/**
 * Uids of enabled layers that would not visibly move on this picture (nothing for
 * the effect to act on, or motion set to 0).
 */
export function stillLayers(base: Img, layers: readonly Layer[], seed: number): string[] {
  const still: string[] = [];
  const active = layers.filter((l) => l.enabled);
  let img = base;
  for (const l of [...active.filter(behindBase), ...active.filter((x) => !behindBase(x))]) {
    const first = layerImage(img, l, 0, seed);
    // A layer behind the PNG only counts where the picture lets it show through.
    const seen = behindBase(l) ? (frame: Img) => placeBase(frame, base) : (frame: Img) => frame;
    const moves = [0.21, 0.47, 0.73].some((u) => {
      const t = (l.start + u * l.duration) / 100;
      return changedShare(seen(first), seen(layerImage(img, l, t - Math.floor(t), seed))) > 0.005;
    });
    if (!moves || l.opacity === 0) still.push(l.uid);
    img = composite(img, first, l, base);
  }
  return still;
}
