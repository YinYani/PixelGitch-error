import { hasPath, isDrawn, paintsOf, type ColourName, type Drawn, type DrawnKey, type PaintKind, type ShapeStyle, type TextLook, type TextStyle } from './drawn';
import { pathBox, pathText, type Box } from './path';
import { layoutText, setFont, writePiece, type Piece } from './textLayout';

/** Draws text and shape layers. They are drawn anew in the size they are seen in, so they are always sharp. */

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
/** Gives a value of the layer at the moment that is drawn. */
export type Read = (key: DrawnKey) => number;

const layoutOf = (t: TextStyle, v: Read) => layoutText(t, v('fontSize'), v('letterGap'), v('lineGap'));

/** The size its place and its turning point are counted from. */
export function drawnSize(l: Drawn, v: Read): { width: number; height: number } | null {
  if (l.text) return layoutOf(l.text, v);
  return l.shape ? { width: v('shapeWidth'), height: v('shapeHeight') } : null;
}

/** What it really takes; the points of a path may lie outside of its size. */
export function drawnBox(l: Drawn, v: Read): Box | null {
  const size = drawnSize(l, v);
  if (!size) return null;
  const { width, height } = size;
  if (!hasPath(l.shape)) return { x: 0, y: 0, width, height };
  const box = pathBox(l.shape!.path ?? [], !!l.shape!.closed);
  // A straight line has no height of its own.
  const edge = Math.max(1, l.shape!.stroke === 'none' ? 0 : v('strokeWidth')) / 2;
  return {
    x: (box.x + 0.5) * width - edge,
    y: (box.y + 0.5) * height - edge,
    width: box.width * width + edge * 2,
    height: box.height * height + edge * 2,
  };
}

const colour = (name: ColourName, v: Read) => `rgb(${Math.round(v(`${name}Red`))}, ${Math.round(v(`${name}Green`))}, ${Math.round(v(`${name}Blue`))})`;

function paintStyle(ctx: Context, kind: PaintKind, name: 'fill' | 'stroke', v: Read, box: Box): string | CanvasGradient {
  if (kind === 'none' || kind === 'color') return colour(name, v);
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  let gradient: CanvasGradient;
  if (kind === 'radial') gradient = ctx.createRadialGradient(x, y, 0, x, y, Math.max(box.width, box.height) / 2);
  else {
    // 0 = to the right, 90 = down; it reaches from corner to corner.
    const turn = (v(name === 'fill' ? 'fillAngle' : 'strokeAngle') * Math.PI) / 180;
    const [dx, dy] = [Math.cos(turn), Math.sin(turn)];
    const half = (Math.abs(dx) * box.width + Math.abs(dy) * box.height) / 2;
    gradient = ctx.createLinearGradient(x - dx * half, y - dy * half, x + dx * half, y + dy * half);
  }
  gradient.addColorStop(0, colour(name, v));
  gradient.addColorStop(1, colour(`${name}2`, v));
  return gradient;
}

function outline(s: ShapeStyle, v: Read): Path2D {
  const [w, h] = [v('shapeWidth'), v('shapeHeight')];
  if (hasPath(s)) return new Path2D(pathText(s.path ?? [], !!s.closed, w, h, w / 2, h / 2));
  const path = new Path2D();
  if (s.form === 'rect') path.roundRect(0, 0, w, h, Math.min(v('shapeRound'), w / 2, h / 2));
  else if (s.form === 'ellipse') path.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
  else {
    const corners = Math.round(v('shapeCorners'));
    const star = s.form === 'star';
    const count = star ? corners * 2 : corners;
    for (let i = 0; i < count; i++) {
      const far = star && i % 2 ? v('shapeInner') / 200 : 0.5;
      const turn = (i / count) * Math.PI * 2 - Math.PI / 2;
      path.lineTo(w / 2 + Math.cos(turn) * far * w, h / 2 + Math.sin(turn) * far * h);
    }
    path.closePath();
  }
  return path;
}

function paintShape(ctx: Context, s: ShapeStyle, v: Read, box: Box): void {
  const path = outline(s, v);
  if (s.fill !== 'none' && s.form !== 'line') {
    ctx.fillStyle = paintStyle(ctx, s.fill, 'fill', v, box);
    ctx.fill(path);
  }
  const width = v('strokeWidth');
  if (s.stroke === 'none' || !width) return;
  ctx.strokeStyle = paintStyle(ctx, s.stroke, 'stroke', v, box);
  ctx.lineWidth = width;
  ctx.lineJoin = s.soft ? 'round' : 'miter';
  ctx.lineCap = s.soft ? 'round' : 'butt';
  ctx.stroke(path);
}

/** So many pieces are on their way at a time. */
const TOGETHER = 4;
/** Letters on one wave, and waves in a second. */
const WAVE = { letters: 8, speed: 1 };

/** How piece `i` of `count` stands while `share` of the text is there; null = it is not seen. */
function pose(look: TextLook, i: number, count: number, share: number) {
  if (look === 'type') return share * count >= i + 1 - 1e-6 ? { alpha: 1, down: 0, size: 1, turn: 0 } : null;
  const at = Math.min(1, Math.max(0, (share * (count + TOGETHER - 1) - i) / TOGETHER));
  if (!at) return null;
  const left = (1 - at) ** 3;
  return {
    alpha: at,
    down: look === 'rise' ? left : look === 'fall' ? -left : 0,
    size: look === 'zoom' ? 1 - left : 1,
    turn: look === 'spin' ? -left * 90 : 0,
  };
}

function paintText(ctx: Context, t: TextStyle, v: Read, box: Box, seconds: number): void {
  const [size, gap, shown, wave] = [v('fontSize'), v('letterGap'), v('shown') / 100, v('wave')];
  const layout = layoutOf(t, v);
  const still = shown >= 1 && !wave;
  const pieces = still ? layout.lines : layout.pieces(t.by);
  setFont(ctx, t, size, gap);
  const alpha = ctx.globalAlpha;
  const put = (piece: Piece, i: number, how: 'fillText' | 'strokeText') => {
    if (still) return writePiece(ctx, piece, gap, how);
    const now = pose(t.look, i, pieces.length, shown);
    if (!now) return;
    const [x, y] = [piece.x + piece.width / 2, piece.y - size * 0.35];
    const swing = wave * Math.sin((seconds * WAVE.speed - i / WAVE.letters) * Math.PI * 2);
    ctx.save();
    ctx.globalAlpha = alpha * now.alpha;
    ctx.translate(x, y + now.down * size * 0.8 + swing);
    ctx.rotate((now.turn * Math.PI) / 180);
    ctx.scale(now.size, now.size);
    // Back again: the gradient lies over the whole text.
    ctx.translate(-x, -y);
    writePiece(ctx, piece, gap, how);
    ctx.restore();
  };
  // The stroke of a letter may not cover the letter before it.
  const width = v('strokeWidth');
  if (t.stroke !== 'none' && width) {
    ctx.strokeStyle = paintStyle(ctx, t.stroke, 'stroke', v, box);
    // Its inner half is under the fill.
    ctx.lineWidth = t.fill === 'none' ? width : width * 2;
    ctx.lineJoin = 'round';
    pieces.forEach((piece, i) => put(piece, i, 'strokeText'));
  }
  if (t.fill !== 'none') {
    ctx.fillStyle = paintStyle(ctx, t.fill, 'fill', v, box);
    pieces.forEach((piece, i) => put(piece, i, 'fillText'));
  }
}

/** Canvases beside the one that is drawn on; they go away together with it. */
const beside = new WeakMap<object, HTMLCanvasElement[]>();

function aside(ctx: Context, n: number, edge: number): CanvasRenderingContext2D {
  let list = beside.get(ctx.canvas);
  if (!list) beside.set(ctx.canvas, (list = []));
  const canvas = (list[n] ??= document.createElement('canvas'));
  const [width, height] = [ctx.canvas.width + edge * 2, ctx.canvas.height + edge * 2];
  if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
  // Drawn by the same means as the picture itself; mixed ones smooth the edges differently from frame to frame.
  const willReadFrequently = 'getContextAttributes' in ctx && !!ctx.getContextAttributes().willReadFrequently;
  const to = canvas.getContext('2d', { willReadFrequently })!;
  to.setTransform(1, 0, 0, 1, 0, 0);
  to.clearRect(0, 0, width, height);
  return to;
}

/** A shadow may come in from so far outside of the picture, px. */
const FAR = 1024;

/**
 * Draws the layer with the transform, the opacity and the blending the canvas has
 * now. `clip` = the part that is left after cropping, `seconds` = time for the wave.
 */
export function drawDrawn(ctx: Context, l: Drawn, v: Read, seconds: number, clip: Box | null): void {
  const paints = paintsOf(l);
  const box = drawnBox(l, v);
  if (!isDrawn(l) || !paints || !box) return;
  const paint = (to: Context) => {
    to.save();
    if (clip) {
      to.beginPath();
      to.rect(clip.x, clip.y, clip.width, clip.height);
      to.clip();
    }
    if (l.text) paintText(to, l.text, v, box, seconds);
    else paintShape(to, l.shape!, v, box);
    to.restore();
  };
  const strength = paints.shadow ? v('shadowOpacity') / 100 : 0;
  const plain = ctx.globalAlpha === 1 && ctx.globalCompositeOperation === 'source-over';
  const single = (paints.fill === 'none') !== (paints.stroke === 'none') && l.shape;
  if (!strength && (plain || single)) return paint(ctx);

  // Stroke, fill and shadow lie over each other, so they become one picture first.
  const m = ctx.getTransform();
  const scale = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c));
  const [sx, sy, blur] = [v('shadowX'), v('shadowY'), v('shadowBlur') * scale];
  const [dx, dy] = [m.a * sx + m.c * sy, m.b * sx + m.d * sy];
  const edge = strength ? Math.min(FAR, Math.ceil((Math.max(Math.abs(dx), Math.abs(dy)) + blur) / 64) * 64) : 0;
  const whole = aside(ctx, 0, edge);
  whole.setTransform(new DOMMatrix().translateSelf(edge, edge).multiplySelf(m));
  paint(whole);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (!strength) ctx.drawImage(whole.canvas, 0, 0);
  else {
    const to = plain ? ctx : aside(ctx, 1, 0);
    to.save();
    to.shadowColor = colour('shadow', v).replace('rgb', 'rgba').replace(')', `, ${strength})`);
    to.shadowOffsetX = dx;
    to.shadowOffsetY = dy;
    to.shadowBlur = blur;
    to.drawImage(whole.canvas, -edge, -edge);
    to.restore();
    if (to !== ctx) ctx.drawImage(to.canvas, 0, 0);
  }
  ctx.restore();
}
