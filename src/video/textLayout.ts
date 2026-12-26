import type { TextStyle, TextUnit } from './drawn';

/** Where the lines, words and letters of a text stand, in pixels of the layer. */

export interface Piece {
  text: string;
  /** Left end and the line the letters stand on. */
  x: number;
  y: number;
  width: number;
}
export interface Layout {
  width: number;
  height: number;
  lines: Piece[];
  /** Pieces that move apart, in the order of reading. */
  pieces: (by: TextUnit) => Piece[];
}

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type Style = Pick<TextStyle, 'content' | 'font' | 'weight' | 'italic' | 'align'>;

const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/;
/** Their letters are joined and cannot stand alone. */
const JOINED = /[\u0600-\u08ff\u0900-\u0dff\ufb50-\ufdff\ufe70-\ufeff]/;

/** Fonts that are always there. */
export const GENERIC = ['sans-serif', 'serif', 'monospace'];
export const fontText = (font: string, size: number, weight: number, italic: boolean) =>
  `${italic ? 'italic ' : ''}${weight} ${size}px ${GENERIC.includes(font) ? font : `"${font.replace(/["\\]/g, '')}", sans-serif`}`;

let ruler: CanvasRenderingContext2D | null = null;
export const measurer = () => (ruler ??= document.createElement('canvas').getContext('2d')!);

/** The browser knows gaps between letters. */
const SPACED: boolean = typeof CanvasRenderingContext2D !== 'undefined' && 'letterSpacing' in CanvasRenderingContext2D.prototype;

const KEPT = 200;
const kept = new Map<string, Layout>();

export const directionOf = (text: string) => (RTL.test(text) ? 'rtl' : 'ltr');

/** Makes a canvas write exactly as the text was measured. */
export function setFont(ctx: Context, t: Style, size: number, gap: number): void {
  ctx.font = fontText(t.font, size, t.weight, t.italic);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  // Without it letters jump by whole pixels when the size changes.
  if ('textRendering' in ctx) ctx.textRendering = 'geometricPrecision';
  if (SPACED) ctx.letterSpacing = `${gap}px`;
}

function letters(text: string): string[] {
  if (typeof Intl.Segmenter === 'undefined') return [...text];
  return [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].map((s) => s.segment);
}

/** `lineGap` = % of the font size. */
export function layoutText(t: Style, size: number, gap: number, lineGap: number): Layout {
  const key = [t.content, t.font, t.weight, t.italic, t.align, size, gap, lineGap].join('\n');
  const old = kept.get(key);
  if (old) return old;
  if (kept.size >= KEPT) kept.clear();
  const ctx = measurer();
  setFont(ctx, t, size, gap);
  const measure = (text: string) => {
    ctx.direction = directionOf(text);
    return ctx.measureText(text).width + (SPACED ? 0 : letters(text).length * gap);
  };
  const { fontBoundingBoxAscent: up, fontBoundingBoxDescent: down } = ctx.measureText('x');
  const step = (size * lineGap) / 100;
  const texts = t.content.split(/\r?\n/);
  // The gap after the last letter is not a part of the line.
  const widths = texts.map((text) => (text ? Math.max(0, measure(text) - gap) : 0));
  const width = Math.max(1, ...widths);
  const lines = texts.map((text, i) => ({
    text,
    width: widths[i],
    x: ((width - widths[i]) * { left: 0, center: 1, right: 2 }[t.align]) / 2,
    y: i * step + (step - up - down) / 2 + up,
  }));
  const parts = new Map<TextUnit, Piece[]>();
  const cut = (line: Piece, by: TextUnit): Piece[] => {
    const rtl = directionOf(line.text) === 'rtl';
    const chunks = by === 'letter' && !JOINED.test(line.text) ? letters(line.text) : line.text.split(/(\s+)/);
    let before = '';
    let from = 0;
    return chunks.map((text) => {
      before += text;
      // Measured together with everything before it, so that kerning stays.
      const to = text ? measure(before) : from;
      const piece = { text, y: line.y, width: to - from, x: line.x + (rtl ? line.width + gap - to : from) };
      from = to;
      return piece;
    });
  };
  const layout: Layout = {
    width,
    height: Math.max(1, texts.length * step),
    lines,
    pieces: (by) => {
      let list = parts.get(by);
      if (!list) {
        setFont(measurer(), t, size, gap);
        parts.set(by, (list = (by === 'line' ? lines : lines.flatMap((l) => cut(l, by))).filter((x) => x.text.trim())));
      }
      return list;
    },
  };
  kept.set(key, layout);
  return layout;
}

/** Writes a piece; where the browser knows no gaps between letters, letter by letter. */
export function writePiece(ctx: Context, piece: Piece, gap: number, how: 'fillText' | 'strokeText'): void {
  ctx.direction = directionOf(piece.text);
  if (SPACED || !gap || JOINED.test(piece.text)) return ctx[how](piece.text, piece.x, piece.y);
  let before = '';
  for (const letter of letters(piece.text)) {
    ctx[how](letter, piece.x + ctx.measureText(before).width + letters(before).length * gap, piece.y);
    before += letter;
  }
}
