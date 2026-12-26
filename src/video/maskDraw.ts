import { maskKey, pathPieces, type Mask, type MaskMode, type MaskPath, type MaskShape, type MaskValue } from './mask';
import { pathAt } from './maskPath';
import { valueAt, type Layer } from './model';

/** Draws the masks of a layer. */

type Size = { width: number; height: number };

/** Finished masks that are kept: most of them do not change from frame to frame. */
const KEPT = 6;
/** The soft edge is this many times as wide as the spread of the blur. */
const FEATHER_SPREADS = 3;
/** The blur is not seen further away than this many spreads. */
const REACH = 3;

const JOIN: Record<MaskMode, GlobalCompositeOperation> = { add: 'source-over', subtract: 'destination-out', intersect: 'destination-in' };

/** From the middle of a mask to the pixels of its layer. */
export function maskMatrix(l: Layer, mask: Mask, frame: number, size: Size): DOMMatrix {
  const v = (value: MaskValue) => valueAt(l, maskKey(mask.id, value), frame);
  return new DOMMatrix().translateSelf((v('x') / 100) * size.width, (v('y') / 100) * size.height).rotateSelf(v('rotation'));
}

/** The sides of a mask in pixels of its layer. */
export const maskSize = (l: Layer, mask: Mask, frame: number, size: Size): Size => ({
  width: (valueAt(l, maskKey(mask.id, 'width'), frame) / 100) * size.width,
  height: (valueAt(l, maskKey(mask.id, 'height'), frame) / 100) * size.height,
});

/** The outline of a mask around its middle, as a path of SVG. */
export function outline(shape: MaskShape, { width, height }: Size, path: MaskPath): string {
  const [w, h] = [width / 2, height / 2];
  if (shape === 'rect') return `M${-w} ${-h}H${w}V${h}H${-w}Z`;
  if (shape === 'ellipse') return `M${-w} 0A${w} ${h} 0 0 1 ${w} 0A${w} ${h} 0 0 1 ${-w} 0Z`;
  if (!path.length) return '';
  return `M${path[0].x * width} ${path[0].y * height}${pathPieces(path, width, height)
    .map((c) => `C${c.join(' ')}`)
    .join('')}Z`;
}

/** Everything a mask is drawn from; in pixels of the canvas, except for what `matrix` turns into them. */
interface Drawn {
  mode: MaskMode;
  invert: boolean;
  opacity: number;
  spread: number;
  /** Pixels of the layer. */
  expansion: number;
  round: boolean;
  matrix: number[];
  line: string;
}

const canvasOf = (width: number, height: number, old?: HTMLCanvasElement): HTMLCanvasElement => {
  const canvas = old ?? document.createElement('canvas');
  if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
  return canvas;
};

const clean = (canvas: HTMLCanvasElement): CanvasRenderingContext2D => {
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  return ctx;
};

export class Masker {
  /** One canvas for every depth of compositions inside each other. */
  private readonly stages: HTMLCanvasElement[] = [];
  private readonly kept = new Map<string, { of: string; canvas: HTMLCanvasElement; pad: number }>();
  private form?: HTMLCanvasElement;
  private single?: HTMLCanvasElement;

  /** An empty place as big as the canvas, where a layer is drawn before it is cut. */
  stage(size: Size, depth: number): CanvasRenderingContext2D {
    const ctx = clean((this.stages[depth] = canvasOf(size.width, size.height, this.stages[depth])));
    ctx.imageSmoothingQuality = 'high';
    return ctx;
  }

  /** Leaves on the stage only what the masks let through. `matrix` leads from the pixels of the layer to the stage. */
  cut(ctx: CanvasRenderingContext2D, l: Layer, frame: number, size: Size, matrix: DOMMatrix, path: string): void {
    const drawn = (l.masks ?? []).map((m) => describe(l, m, frame, size, matrix));
    const { width, height } = ctx.canvas;
    const of = JSON.stringify([width, height, drawn]);
    let made = this.kept.get(path);
    if (made?.of !== of) {
      if (!made && this.kept.size >= KEPT) made = this.kept.get([...this.kept.keys()][0]);
      // The blur needs to know what lies around the picture.
      const pad = Math.ceil(Math.max(0, ...drawn.map((d) => d.spread)) * REACH);
      made = { of, pad, canvas: this.join(drawn, canvasOf(width + pad * 2, height + pad * 2, made?.canvas), pad) };
      for (const [key, x] of this.kept) if (x.canvas === made.canvas) this.kept.delete(key);
      this.kept.set(path, made);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(made.canvas, -made.pad, -made.pad);
    ctx.globalCompositeOperation = 'source-over';
  }

  private join(drawn: readonly Drawn[], all: HTMLCanvasElement, pad: number): HTMLCanvasElement {
    const ctx = clean(all);
    const { width, height } = all;
    // Something can be taken away only from the whole picture.
    if (drawn[0].mode !== 'add') ctx.fillRect(0, 0, width, height);
    this.form = canvasOf(width, height, this.form);
    this.single = canvasOf(width, height, this.single);
    for (const d of drawn) {
      const form = clean(this.form);
      drawForm(form, d, pad);
      const one = clean(this.single);
      if (d.invert) {
        one.fillRect(0, 0, width, height);
        one.globalCompositeOperation = 'destination-out';
      }
      if (d.spread > 0.2) {
        // Only the shadow of the form falls on the canvas: unlike filters, every browser can blur it.
        one.shadowColor = '#000';
        one.shadowBlur = d.spread * 2;
        one.shadowOffsetX = width;
        one.drawImage(this.form, -width, 0);
        one.shadowColor = 'transparent';
        one.shadowBlur = one.shadowOffsetX = 0;
      } else one.drawImage(this.form, 0, 0);
      ctx.globalCompositeOperation = JOIN[d.mode];
      ctx.globalAlpha = d.opacity;
      ctx.drawImage(this.single, 0, 0);
    }
    return all;
  }
}

function describe(l: Layer, m: Mask, frame: number, size: Size, matrix: DOMMatrix): Drawn {
  const v = (value: MaskValue) => valueAt(l, maskKey(m.id, value), frame);
  const { a, b, c, d, e, f } = matrix.multiply(maskMatrix(l, m, frame, size));
  return {
    mode: m.mode,
    invert: !!m.invert,
    opacity: v('opacity') / 100,
    spread: (v('feather') / FEATHER_SPREADS) * Math.sqrt(Math.abs(a * d - b * c)),
    expansion: v('expansion'),
    round: m.shape === 'path',
    matrix: [a, b, c, d, e, f],
    line: outline(m.shape, maskSize(l, m, frame, size), m.shape === 'path' ? pathAt(l, m, frame) : []),
  };
}

function drawForm(ctx: CanvasRenderingContext2D, { matrix: [a, b, c, d, e, f], line, expansion, round }: Drawn, pad: number): void {
  const form = new Path2D(line);
  ctx.setTransform(a, b, c, d, e + pad, f + pad);
  ctx.fill(form);
  if (!expansion) return;
  // Half of the line lies outside of the form and half inside.
  ctx.lineWidth = Math.abs(expansion) * 2;
  ctx.lineJoin = round ? 'round' : 'miter';
  if (expansion < 0) ctx.globalCompositeOperation = 'destination-out';
  ctx.stroke(form);
}
