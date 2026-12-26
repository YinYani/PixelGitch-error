import { layerMatrix, type Composer } from '../compose';
import { layerSize, type Composition, type Layer, type Project } from '../model';
import type { ParticleLayer, ParticleMask } from './kinds';
import type { Birthplace, Particles } from './particles';

/** The shape of one layer used by the particles of another. */

/** Longer side of a shape that is read back, px: edges are soft enough and it stays quick. */
const SIDE = { born: 320, seen: 720 };
/** From here on a place belongs to the shape, 0..255. */
const SOLID = 128;

type Canvas = HTMLCanvasElement;
const canvasOf = (width: number, height: number, old?: Canvas): Canvas => {
  const c = old ?? document.createElement('canvas');
  if (c.width !== width || c.height !== height) Object.assign(c, { width, height });
  return c;
};

export const maskOf = (l: Layer): ParticleMask | undefined => (l.gen?.kind === 'particles' ? l.gen.mask : undefined);
/** Layers that particles need although their own track may be hidden. */
export const maskTargets = (comp: Composition, active: ReadonlySet<string>) =>
  new Set(comp.layers.filter((l) => active.has(l.trackId)).map((l) => maskOf(l)?.layerId));

/** The layer particles are seen only inside or outside of, when it is there at a frame. */
export const maskTarget = (comp: Composition, l: Layer, at: number): Layer | undefined => {
  const mask = maskOf(l);
  if (!mask || mask.use === 'born') return undefined;
  return comp.layers.find((x) => x.id === mask.layerId && canMask(x) && at >= x.start && at < x.start + x.length);
};

/** A shape particles can be born on must stand still in itself; it may move as a whole. */
export const canBear = (l: Layer) => !l.gen && !['video', 'audio', 'comp', 'adjust'].includes(l.kind);
export const canMask = (l: Layer) => !['audio', 'particles', 'adjust'].includes(l.kind);

/** A composition with nothing in it but this layer. */
const alone = (comp: Composition, l: Layer): Composition => {
  const track = { id: l.trackId, kind: 'picture' as const, locked: false, hidden: false, solo: false };
  return { ...comp, background: null, tracks: [track], layers: [l] };
};

/** Light instead of transparency. */
function lightToAlpha(data: Uint8ClampedArray): void {
  for (let i = 0; i < data.length; i += 4) data[i + 3] = ((0.3 * data[i] + 0.59 * data[i + 1] + 0.11 * data[i + 2]) * data[i + 3]) / 255;
}

export interface Place {
  p: Project;
  comp: Composition;
  layer: Layer;
  at: number;
  seconds: number;
  scale: number;
  path: string;
  depth: number;
  held: boolean;
}

/** Pictures of particle layers together with their masks. */
export class ParticleStage {
  private pictures = new Map<string, Canvas>();
  /** Every particle layer has its own place for its mask: with effects several of them are in work at a time. */
  private shapes = new Map<string, { canvas: Canvas; composer: Composer }>();
  private bearer: Composer | undefined;
  private births = new Map<string, Float32Array>();

  constructor(
    private readonly particles: Particles,
    private readonly newComposer: () => Composer,
  ) {}

  picture({ p, comp, layer, at, seconds, scale, path, depth, held }: Place): Canvas | Promise<Canvas> {
    const canvas = canvasOf(Math.max(1, Math.round(comp.width * scale)), Math.max(1, Math.round(comp.height * scale)), this.pictures.get(path));
    this.pictures.set(path, canvas);
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const mask = (layer.gen as ParticleLayer).mask;
    const target = mask && comp.layers.find((l) => l.id === mask.layerId && canMask(l));
    // The mask lies in the composition, the particles in their layer, which may be moved itself.
    const toLayer = layerMatrix(p, comp, layer, at).inverse();
    const birthplace = target && mask.use === 'born' && canBear(target) ? this.birthplace(p, comp, target, mask, toLayer) : undefined;
    ctx.scale(canvas.width / comp.width, canvas.height / comp.height);
    this.particles.draw(ctx, comp, layer, seconds, scale, birthplace);
    if (!target || mask.use === 'born') return canvas;

    const k = Math.min(scale, SIDE.seen / Math.max(comp.width, comp.height));
    let place = this.shapes.get(path);
    if (!place) this.shapes.set(path, (place = { canvas: canvasOf(1, 1), composer: this.newComposer() }));
    const shape = canvasOf(Math.max(1, Math.round(comp.width * k)), Math.max(1, Math.round(comp.height * k)), place.canvas);
    const own = shape.getContext('2d', { willReadFrequently: true })!;
    const cut = () => {
      ctx.globalCompositeOperation = mask.use === 'inside' ? 'destination-in' : 'destination-out';
      ctx.transform(toLayer.a, toLayer.b, toLayer.c, toLayer.d, toLayer.e, toLayer.f);
      ctx.drawImage(shape, 0, 0, comp.width, comp.height);
      ctx.globalCompositeOperation = 'source-over';
      return canvas;
    };
    if (!maskTarget(comp, layer, at)) {
      own.setTransform(1, 0, 0, 1, 0, 0);
      own.clearRect(0, 0, shape.width, shape.height);
      return cut();
    }
    return place.composer.draw(own, p, alone(comp, target), at, k, path.slice(0, path.lastIndexOf('/')), depth + 1, held).then(() => {
      if (mask.by === 'light') {
        const pixels = own.getImageData(0, 0, shape.width, shape.height);
        lightToAlpha(pixels.data);
        own.putImageData(pixels, 0, 0);
      }
      return cut();
    });
  }

  private birthplace(p: Project, comp: Composition, target: Layer, mask: ParticleMask, toLayer: DOMMatrix): Birthplace {
    const spots = this.spots(p, comp, target, mask);
    let size = layerSize(p, comp, target);
    let frame = NaN;
    let m = toLayer;
    return (pick, u, v, at) => {
      if (!spots.length) return null;
      if (at !== frame) {
        frame = at;
        size = layerSize(p, comp, target, at);
        m = toLayer.multiply(layerMatrix(p, comp, target, at));
      }
      const i = Math.floor(pick * (spots.length / 2)) * 2;
      const [x, y] = [(spots[i] + u / SIDE.born) * size.width, (spots[i + 1] + v / SIDE.born) * size.height];
      return [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f];
    };
  }

  /** Places of the shape as shares of its size. */
  private spots(p: Project, comp: Composition, target: Layer, mask: ParticleMask): Float32Array {
    // Keys and effects would change the shape while it bears.
    const still: Layer = {
      ...target,
      keys: undefined,
      effects: undefined,
      values: { ...target.values, x: 0, y: 0, anchorX: 0, anchorY: 0, scaleX: 100, scaleY: 100, rotation: 0, opacity: 100 },
    };
    const { width, height } = layerSize(p, comp, still);
    const { start: _, trackId: __, length: ___, name: ____, ...look } = still;
    const key = JSON.stringify([look, width, height, mask.by]);
    const old = this.births.get(key);
    if (old) return old;
    const k = SIDE.born / Math.max(width, height, 1);
    const canvas = canvasOf(Math.max(1, Math.round(width * k)), Math.max(1, Math.round(height * k)));
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    // The layer in a frame of exactly its own size.
    // Without effects and compositions inside it is there at once.
    void (this.bearer ??= this.newComposer()).draw(ctx, p, alone({ ...comp, width, height }, still), target.start, canvas.width / width, 'mask', 1, false);
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    if (mask.by === 'light') lightToAlpha(data);
    const found: number[] = [];
    for (let i = 3, n = 0; i < data.length; i += 4, n++)
      if (data[i] >= SOLID) found.push((n % canvas.width) / canvas.width, Math.floor(n / canvas.width) / canvas.height);
    const spots = Float32Array.from(found);
    // An empty shape may only be late.
    if (spots.length) this.births.set(key, spots);
    return spots;
  }
}
