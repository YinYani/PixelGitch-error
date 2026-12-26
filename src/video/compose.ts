import { BLENDS } from './blend';
import { needsClip } from './chain';
import { clipOf } from './clip';
import { effectSteps, hasEffects } from './effects';
import { EffectCache } from './fx';
import { Masker } from './maskDraw';
import { budget } from './memory';
import { drawnAt } from './maskPath';
import { shotOf } from './generate/ask';
import { maskTarget, maskTargets, ParticleStage } from './generate/mask';
import { Particles } from './generate/particles';
import {
  activeTracks,
  exactFps,
  findComp,
  heardTracks,
  isSound,
  layerSize,
  valueAt,
  type Composition,
  type Layer,
  type Project,
  type ValueKey,
} from './model';
import { isDrawn } from './drawn';
import { drawDrawn, drawnBox } from './drawnDraw';
import { aroundOf, loudnessAt, sidesAt, type Sides } from './loudness';
import type { Sources, Wanted } from './sources';
import { innerFrame, momentAt, pictureTime, untilNextLap, type Moment } from './time';

/** Draws one frame of a composition. The preview and the export both use exactly this. */

/** Compositions inside each other, at most. */
const MAX_DEPTH = 8;

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Rounds of a repeated part take turns with two players: one is made ready while the other runs. */
export const innerPath = (path: string, l: Layer, { lap }: Pick<Moment, 'lap'> = { lap: 0 }) => `${path}/${l.id}${lap % 2 ? '~' : ''}`;

/** Layers seen at a frame, from the lowest to the highest. */
export function seenLayers(comp: Composition, at: number): Layer[] {
  const active = activeTracks(comp);
  const order = new Map(comp.tracks.map((t, i) => [t.id, i]));
  return comp.layers
    .filter((l) => !isSound(l) && active.has(l.trackId) && at >= l.start && at < l.start + l.length)
    .sort((a, b) => order.get(b.trackId)! - order.get(a.trackId)!);
}

interface Around {
  /** Also layers and rounds that begin within so many seconds. */
  ahead?: number;
  /** For the sound: it has no frames, so moments between them count. */
  exact?: boolean;
  path?: string;
  audible?: boolean;
  visible?: boolean;
  depth?: number;
  /** Speed and loudness of everything around. */
  rate?: number;
  level?: number;
  sides?: Sides;
  /** The track of the outermost composition. */
  bus?: string;
}

const both = (a: Sides, b: Sides): Sides => [a[0] * b[0], a[1] * b[1]];

/** Every video, sound and picture layer at frame `at`, those inside other compositions too. */
export function layersAt(
  p: Project,
  comp: Composition,
  at: number,
  { ahead = 0, exact = false, path = '', audible = true, visible = true, depth = 0, rate = 1, level = 1, sides = [1, 1], bus }: Around = {},
): Wanted[] {
  const active = activeTracks(comp);
  const sounding = heardTracks(comp);
  const masks = maskTargets(comp, active);
  const fps = exactFps(comp.fps);
  const reach = ahead * fps;
  return comp.layers.flatMap((layer) => {
    const audibleHere = sounding.has(layer.trackId);
    if (!(isSound(layer) ? audibleHere : active.has(layer.trackId) || masks.has(layer.id)) || at < layer.start - reach || at >= layer.start + layer.length) return [];
    const heard = audible && audibleHere && !layer.muted;
    const seen = visible && !isSound(layer);
    const around = level * aroundOf(comp, layer);
    const own = (moment: Moment, frame: number): Wanted => ({
      path: innerPath(path, layer, moment),
      layer,
      time: exact ? moment.time : pictureTime(moment, fps),
      rate: rate * moment.rate,
      level: around * loudnessAt(layer, frame - layer.start, fps),
      sides: both(sides, sidesAt(layer, frame - layer.start)),
      bus: bus ?? layer.trackId,
      lap: moment.lap,
      heard,
      seen,
      shot: seen ? shotOf(comp, layer, frame) : null,
    });
    const now = Math.max(at, layer.start);
    const moment = momentAt(layer, now, fps);
    const here = own(moment, now);
    const inner = layer.kind === 'comp' && depth < MAX_DEPTH ? findComp(p, layer.compId) : undefined;
    if (inner)
      return layersAt(p, inner, innerFrame(inner, moment, exact), {
        exact,
        path: here.path,
        audible: heard,
        visible: seen,
        depth: depth + 1,
        rate: here.rate,
        level: here.level,
        sides: here.sides,
        bus: here.bus,
      });
    const next = now + untilNextLap(layer, moment, fps);
    return next <= at + reach && next < layer.start + layer.length ? [here, own(momentAt(layer, next, fps), next)] : [here];
  });
}

/** Where a layer lies: from its own pixels to those of the composition. */
export function layerMatrix(p: Project, comp: Composition, l: Layer, at: number): DOMMatrix {
  const { width, height } = layerSize(p, comp, l, at);
  const v = (key: Parameters<typeof valueAt>[1]) => valueAt(l, key, at - l.start);
  return new DOMMatrix()
    .translateSelf(v('x'), v('y'))
    .rotateSelf(v('rotation'))
    .scaleSelf(v('scaleX') / 100, v('scaleY') / 100)
    .translateSelf((-v('anchorX') / 100) * width, (-v('anchorY') / 100) * height);
}

/** The part of a layer that is left after cutting its sides, in its own pixels. */
export function layerBox(p: Project, comp: Composition, l: Layer, at: number): { x: number; y: number; width: number; height: number } {
  const v = (key: Parameters<typeof valueAt>[1]) => valueAt(l, key, at - l.start);
  const own = drawnBox(drawnAt(l, at - l.start), v) ?? { x: 0, y: 0, ...layerSize(p, comp, l) };
  const cut = (key: Parameters<typeof valueAt>[1], side: number) => (v(key) / 100) * side;
  const [left, top] = [cut('cropLeft', own.width), cut('cropTop', own.height)];
  return {
    x: own.x + left,
    y: own.y + top,
    width: Math.max(0, own.width - left - cut('cropRight', own.width)),
    height: Math.max(0, own.height - top - cut('cropBottom', own.height)),
  };
}

/** Whether effects have work at a frame, also inside other compositions. */
export function usesEffects(p: Project, comp: Composition, at: number, depth = 0): boolean {
  return seenLayers(comp, at).some((l) => {
    const mask = maskTarget(comp, l, at);
    return [l, ...(mask ? [mask] : [])].some((x) => {
      if (hasEffects(x)) return true;
      const inner = x.kind === 'comp' && depth < MAX_DEPTH ? findComp(p, x.compId) : undefined;
      return !!inner && usesEffects(p, inner, innerFrame(inner, momentAt(x, at, exactFps(comp.fps))), depth + 1);
    });
  });
}

type Picture = CanvasImageSource | null;
type Box = { x: number; y: number; width: number; height: number };

/** A layer with everything the players had to give for it. */
interface Shot {
  layer: Layer;
  opacity: number;
  box: Box;
  taken: Picture | Promise<Picture>;
}

/** Texts and shapes with effects are drawn into a picture of the whole frame: their strokes and shadows go over their size. */
const fillsFrame = (l: Layer) => isDrawn(l) && hasEffects(l);

/** Finished effects of the preview. */
const previewCache = new EffectCache(budget(256));

/** Canvases for the compositions inside and for the effects, used again for every frame. One frame at a time. */
export class Composer {
  private canvases = new Map<string, HTMLCanvasElement>();
  private masker = new Masker();
  /** Effects are drawn on pictures not longer than this, px. */
  effectSide = Infinity;
  private readonly stage = new ParticleStage(new Particles(), () => new Composer(this.sources, this.effects));

  constructor(
    private readonly sources: Sources,
    private readonly effects = previewCache,
  ) {}

  /**
   * `scale` = pixels of the canvas for one pixel of the composition. Everything is taken from the players
   * before this function returns; with effects the drawing itself ends later. `held` = the players will not wait.
   */
  async draw(ctx: Context, p: Project, comp: Composition, at: number, scale: number, path = '', depth = 0, held = usesEffects(p, comp, at)): Promise<void> {
    const shots = seenLayers(comp, at).flatMap((layer): Shot[] => {
      const opacity = valueAt(layer, 'opacity', at - layer.start) / 100;
      const box = layerBox(p, comp, layer, at);
      if (opacity <= 0 || !box.width || !box.height) return [];
      return [{ layer, opacity, box, taken: this.take(p, comp, layer, at, scale, path, depth, held) }];
    });
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    if (comp.background) {
      ctx.fillStyle = comp.background;
      ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    }
    ctx.imageSmoothingQuality = 'high';
    for (const shot of shots) {
      const { layer, opacity, taken } = shot;
      const matrix = new DOMMatrix().scaleSelf(scale, scale).multiplySelf(layerMatrix(p, comp, layer, at));
      if (layer.kind === 'adjust') {
        await this.adjust(ctx, p, comp, shot, at, path, depth, matrix);
        continue;
      }
      const picture = taken instanceof Promise ? await taken : taken;
      if (!picture && layer.kind !== 'solid' && !isDrawn(layer)) continue;
      const blend = BLENDS[layer.blend ?? 'normal'];
      if (!layer.masks?.length) {
        ctx.globalAlpha = opacity;
        ctx.globalCompositeOperation = blend;
        this.lay(ctx, p, comp, shot, picture, at, matrix);
        continue;
      }
      // A layer with masks is drawn aside and cut there first.
      const aside = this.masker.stage(ctx.canvas, depth);
      this.lay(aside, p, comp, shot, picture, at, matrix);
      this.masker.cut(aside, layer, at - layer.start, layerSize(p, comp, layer, at), matrix, innerPath(path, layer));
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = opacity;
      ctx.globalCompositeOperation = blend;
      ctx.drawImage(aside.canvas, 0, 0);
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  /** Puts a layer on a canvas, with the opacity and the blending the canvas has now. */
  private lay(ctx: Context, p: Project, comp: Composition, { layer, box }: Shot, picture: Picture, at: number, matrix: DOMMatrix): void {
    if (picture && fillsFrame(layer)) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(picture, 0, 0, ctx.canvas.width, ctx.canvas.height);
      return;
    }
    ctx.setTransform(matrix);
    if (isDrawn(layer)) return paintDrawn(ctx, comp, layer, box, at);
    if (!picture) {
      ctx.fillStyle = layer.color ?? '#ffffff';
      ctx.fillRect(box.x, box.y, box.width, box.height);
      return;
    }
    // A picture may come in another size than the one it is laid out with.
    const size = layerSize(p, comp, layer, at);
    const [w, h] = pixels(picture);
    const [kx, ky] = [w / size.width, h / size.height];
    ctx.drawImage(picture, box.x * kx, box.y * ky, box.width * kx, box.height * ky, box.x, box.y, box.width, box.height);
  }

  /** What a layer shows, with its effects. A colour, a text and a shape without effects have no picture. */
  private take(p: Project, comp: Composition, l: Layer, at: number, scale: number, path: string, depth: number, held: boolean): Picture | Promise<Picture> {
    if (l.kind === 'adjust') return null;
    const fps = exactFps(comp.fps);
    const moment = momentAt(l, at, fps);
    const here = innerPath(path, l, moment);
    const effects = hasEffects(l);
    if (isDrawn(l)) return effects ? this.affectDrawn(p, comp, l, at, scale, here) : null;
    if (l.kind === 'solid') return effects ? this.affect(p, comp, l, null, at, scale, here) : null;
    if (l.kind === 'comp') {
      const inner = this.inner(p, l, moment, scale, here, depth, held);
      return effects ? inner.then((canvas) => canvas && this.affect(p, comp, l, canvas, at, scale, here)) : inner;
    }
    if (l.kind === 'particles') {
      const made = this.stage.picture({ p, comp, layer: l, at, seconds: moment.time, scale, path: here, depth, held });
      if (!effects) return made;
      return made instanceof Promise ? made.then((canvas) => this.affect(p, comp, l, canvas, at, scale, here)) : this.affect(p, comp, l, made, at, scale, here);
    }
    const picture = this.sources.picture({ path: here, layer: l, time: pictureTime(moment, fps), shot: shotOf(comp, l, at) });
    if (!picture) return null;
    if (effects) return this.affect(p, comp, l, picture, at, scale, here);
    return held && l.kind !== 'image' ? this.copy(p, comp, l, picture, scale, here).canvas : picture;
  }

  private async inner(p: Project, l: Layer, moment: Moment, scale: number, path: string, depth: number, held: boolean): Promise<Picture> {
    const inner = findComp(p, l.compId);
    if (!inner || depth >= MAX_DEPTH) return null;
    const { canvas, ctx } = this.canvas(path, inner.width * scale, inner.height * scale);
    await this.draw(ctx, p, inner, innerFrame(inner, moment), scale, path, depth + 1, held);
    return canvas;
  }

  private canvas(name: string, width: number, height: number, reading = false) {
    // A canvas stays the way it was first asked for, and the two ways do not scale pictures quite alike.
    const key = reading ? `${name}|read` : name;
    let canvas = this.canvases.get(key);
    if (!canvas) this.canvases.set(key, (canvas = document.createElement('canvas')));
    const [w, h] = [Math.max(1, Math.round(width)), Math.max(1, Math.round(height))];
    if (canvas.width !== w || canvas.height !== h) Object.assign(canvas, { width: w, height: h });
    return { canvas, ctx: canvas.getContext('2d', { willReadFrequently: reading })! };
  }

  /** The whole picture of a layer, not larger than it is ever seen. */
  private copy(p: Project, comp: Composition, l: Layer, picture: Picture, scale: number, path: string, side = Infinity, reading = false) {
    const { width, height } = layerSize(p, comp, l);
    // The largest size of all keys: with a size of its own for every frame the effects would tremble.
    const sizes = (['scaleX', 'scaleY'] as const).flatMap((key) => l.keys?.[key]?.map((k) => k.value) ?? [l.values[key]]);
    const k = Math.min(1, (scale * Math.max(...sizes.map(Math.abs))) / 100, side / Math.max(width, height));
    const made = this.canvas(`${path}|copy`, width * k, height * k, reading);
    const { canvas, ctx } = made;
    ctx.imageSmoothingQuality = 'high';
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (picture) ctx.drawImage(picture, 0, 0, canvas.width, canvas.height);
    else {
      ctx.fillStyle = l.color ?? '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    return made;
  }

  /** The picture of a layer after its effects; it is copied before the first wait. */
  private affect(p: Project, comp: Composition, l: Layer, picture: Picture, at: number, scale: number, path: string): Promise<Picture> {
    const { ctx } = this.copy(p, comp, l, picture, scale, path, this.effectSide, true);
    return this.run(ctx, p, comp, l, at, path);
  }

  /** The same for a text or a shape, in its place in the frame. */
  private affectDrawn(p: Project, comp: Composition, l: Layer, at: number, scale: number, path: string): Promise<Picture> {
    const k = Math.min(scale, this.effectSide / Math.max(comp.width, comp.height));
    const { canvas, ctx } = this.canvas(`${path}|copy`, comp.width * k, comp.height * k, true);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(new DOMMatrix().scaleSelf(k, k).multiplySelf(layerMatrix(p, comp, l, at)));
    paintDrawn(ctx, comp, l, layerBox(p, comp, l, at), at);
    return this.run(ctx, p, comp, l, at, path);
  }

  private async run({ canvas }: CanvasRenderingContext2D, p: Project, comp: Composition, l: Layer, at: number, path: string): Promise<HTMLCanvasElement> {
    const steps = effectSteps(l, at - l.start, exactFps(comp.fps));
    if (!steps.length) return canvas;
    const { width, height, data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    const clip = needsClip(steps) ? await clipOf(p, comp, l) : undefined;
    const img = await this.effects.run({ base: { width, height, data }, steps, clip });
    const done = this.canvas(`${path}|done`, width, height);
    done.ctx.putImageData(new ImageData(img.data as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0);
    return done.canvas;
  }

  /** Effects of an adjustment layer: they change what is drawn so far, inside its box and its masks. */
  private async adjust(ctx: Context, p: Project, comp: Composition, { layer: l, box, opacity }: Shot, at: number, path: string, depth: number, matrix: DOMMatrix): Promise<void> {
    if (!hasEffects(l)) return;
    const { width, height } = ctx.canvas;
    const k = Math.min(1, this.effectSide / Math.max(width, height));
    const here = innerPath(path, l);
    const below = this.canvas(`${here}|copy`, width * k, height * k, true);
    below.ctx.clearRect(0, 0, below.canvas.width, below.canvas.height);
    below.ctx.drawImage(ctx.canvas, 0, 0, below.canvas.width, below.canvas.height);
    const done = await this.run(below.ctx, p, comp, l, at, here);
    // First only the place it works on.
    const aside = this.masker.stage(ctx.canvas, depth);
    aside.setTransform(matrix);
    aside.fillStyle = '#000000';
    aside.fillRect(box.x, box.y, box.width, box.height);
    if (l.masks?.length) this.masker.cut(aside, l, at - l.start, layerSize(p, comp, l), matrix, here);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = opacity;
    const blend = l.blend ?? 'normal';
    if (blend === 'normal') {
      // The old picture leaves exactly as much room as the new one takes, so empty places stay right.
      ctx.globalCompositeOperation = 'destination-out';
      ctx.drawImage(aside.canvas, 0, 0);
    }
    aside.setTransform(1, 0, 0, 1, 0, 0);
    aside.globalCompositeOperation = 'source-in';
    aside.drawImage(done, 0, 0, width, height);
    aside.globalCompositeOperation = 'source-over';
    ctx.globalCompositeOperation = blend === 'normal' ? 'lighter' : BLENDS[blend];
    ctx.drawImage(aside.canvas, 0, 0);
  }
}

function paintDrawn(ctx: Context, comp: Composition, l: Layer, box: Box, at: number): void {
  const frame = at - l.start;
  const v = (key: ValueKey) => valueAt(l, key, frame);
  const cropped = v('cropLeft') || v('cropRight') || v('cropTop') || v('cropBottom');
  drawDrawn(ctx, drawnAt(l, frame), v, at / exactFps(comp.fps), cropped ? box : null);
}

function pixels(picture: CanvasImageSource): [number, number] {
  if (picture instanceof HTMLVideoElement) return [picture.videoWidth, picture.videoHeight];
  if (picture instanceof HTMLImageElement) return [picture.naturalWidth, picture.naturalHeight];
  if (typeof VideoFrame !== 'undefined' && picture instanceof VideoFrame) return [picture.displayWidth, picture.displayHeight];
  const { width, height } = picture as HTMLCanvasElement;
  return [width, height];
}
