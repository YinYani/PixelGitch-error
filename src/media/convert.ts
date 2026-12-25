import type { Img } from '../effects/types';
import { hexToRgb } from '../engine/colorText';
import { fileStem } from '../engine/export';
import { readPixels } from '../engine/source';
import type { SourceImage } from '../store/ui';
import { convertAnimation, readMovement, type Movement } from './animation';
import { animatedWebpArgs, deepArgs } from './ffmpegArgs';
import { Cancelled, runFfmpeg, type FfmpegEvents } from './ffmpeg';
import { openImage } from './image';
import { CAN_DPI, CAN_EXIF, readExif, writeInfo, type Bytes } from './metadata';
import { runTask, type Running } from './queue';
import { withPixels } from './resample';
import { countFrames, type ImageFormat } from './sniff';

export type TargetFormat = 'png' | 'jpeg' | 'webp' | 'avif' | 'tiff' | 'gif';
export const TARGETS: TargetFormat[] = ['png', 'jpeg', 'webp', 'avif', 'tiff', 'gif'];
export type ConvertMode = 'lossless' | 'high' | 'balanced' | 'small';

export interface ConvertSettings {
  format: TargetFormat;
  mode: ConvertMode;
  /** 1..100 for JPEG, WebP and AVIF. */
  quality: number;
  /** 0 = automatic, else 1..9: PNG packing and AVIF effort. */
  level: number;
  /** 0 = as in the original. */
  width: number;
  height: number;
  keepAspect: boolean;
  keepAlpha: boolean;
  /** Under transparent areas when they are not kept. */
  fill: string;
  colorSpace: 'keep' | PredefinedColorSpace;
  metadata: boolean;
  /** 0 = do not write. */
  dpi: number;
  animate: boolean;
}

export const defaultConvert = (): ConvertSettings => ({
  format: 'webp',
  mode: 'high',
  quality: 95,
  level: 0,
  width: 0,
  height: 0,
  keepAspect: true,
  keepAlpha: true,
  fill: '#ffffff',
  colorSpace: 'keep',
  metadata: false,
  dpi: 0,
  animate: true,
});

/** AVIF looks as good as JPEG at a lower number. */
const MODE_QUALITY: Record<Exclude<ConvertMode, 'lossless'>, { avif: number; other: number }> = {
  high: { avif: 85, other: 95 },
  balanced: { avif: 65, other: 82 },
  small: { avif: 45, other: 60 },
};
export const modeQuality = (mode: ConvertMode, format: TargetFormat): number =>
  mode === 'lossless' ? 100 : MODE_QUALITY[mode][format === 'avif' ? 'avif' : 'other'];

/** PNG and TIFF are always lossless; JPEG and GIF never are. */
const ALWAYS_LOSSLESS: TargetFormat[] = ['png', 'tiff'];
export const canBeLossless = (f: TargetFormat) => f !== 'jpeg' && f !== 'gif';
export const hasQuality = (f: TargetFormat) => f === 'jpeg' || f === 'webp' || f === 'avif';
/** Formats that hold a movement; the browser takes the source apart, for GIF and PNG FFmpeg can do it too. */
export const canMove = (from: ImageFormat, to: TargetFormat) =>
  (to === 'webp' || to === 'gif') && (typeof ImageDecoder !== 'undefined' || (to === 'webp' && (from === 'gif' || from === 'png')));

/** These writers have no place for a colour profile, so the numbers must be sRGB. */
const ONLY_SRGB: TargetFormat[] = ['avif', 'tiff', 'gif'];

/** 16 bits per colour are kept by FFmpeg, which leaves the colours alone. */
const keepsDepth = (source: SourceImage, s: ConvertSettings) =>
  source.bitDepth === 16 && ALWAYS_LOSSLESS.includes(s.format) && (!source.alpha || s.keepAlpha) && source.colorSpace === 'srgb';

const convertsMovement = (source: SourceImage, s: ConvertSettings) => source.animated && s.animate && canMove(source.format, s.format);

const outputSpace = (source: SourceImage, s: ConvertSettings): PredefinedColorSpace => {
  if (ONLY_SRGB.includes(s.format)) return 'srgb';
  return s.colorSpace === 'keep' ? source.colorSpace : s.colorSpace;
};

/** Which of the finer settings change this file at all. */
export const settingsThatMatter = (source: SourceImage, s: ConvertSettings) => ({
  colorSpace: !ONLY_SRGB.includes(s.format) && !convertsMovement(source, s) && !keepsDepth(source, s),
  level: s.format === 'avif' || (s.format === 'png' && (keepsDepth(source, s) || outputSpace(source, s) === 'srgb')),
});

export function targetSize(source: { width: number; height: number }, s: ConvertSettings): { width: number; height: number } {
  const ratio = source.width / source.height;
  const clamp = (v: number) => Math.min(16384, Math.max(1, Math.round(v)));
  let { width, height } = s;
  if (!width && !height) return { width: source.width, height: source.height };
  if (s.keepAspect || !width || !height) {
    if (width) height = width / ratio;
    else width = height * ratio;
  }
  return { width: clamp(width), height: clamp(height) };
}

export interface Converted {
  blob: Blob;
  image: SourceImage;
  /** dB against the source at the same size; Infinity = every pixel is the same; null = not comparable. */
  quality: number | null;
  /** Frames of a moving picture before and after, read from both files. */
  movement: { before: Movement | null; after: Movement } | null;
  /** What could not be done as asked. */
  notes: ('16bit' | 'srgb' | 'frame' | 'frameOff' | 'frameLost' | 'timing' | 'exif' | 'dpi')[];
}

const EXTENSION: Record<TargetFormat, string> = { png: 'png', jpeg: 'jpg', webp: 'webp', avif: 'avif', tiff: 'tiff', gif: 'gif' };

/** Runs queue tasks under one AbortSignal. */
export async function under<T>(signal: AbortSignal, running: Running<T>): Promise<T> {
  const stop = () => running.cancel();
  signal.addEventListener('abort', stop);
  if (signal.aborted) stop();
  try {
    const result = await running.done;
    if (result === null) throw new Cancelled();
    return result;
  } finally {
    signal.removeEventListener('abort', stop);
  }
}

export function flatten(img: Img, fill: string): Img {
  const under = hexToRgb(fill);
  const data = new Uint8ClampedArray(img.data);
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3] / 255;
    if (a === 1) continue;
    for (let c = 0; c < 3; c++) data[i + c] = data[i + c] * a + under[c] * (1 - a);
    data[i + 3] = 255;
  }
  return withPixels(img, data);
}

function canvasBlob(img: Img, type: string, quality?: number): Promise<Blob> {
  const colorSpace = img.colorSpace ?? 'srgb';
  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  const x = c.getContext('2d', { colorSpace });
  if (!x) return Promise.reject(new Error('memory'));
  x.putImageData(new ImageData(img.data as Uint8ClampedArray<ArrayBuffer>, img.width, img.height, { colorSpace }), 0, 0);
  return new Promise((resolve, reject) =>
    c.toBlob((b) => (b && b.type === type ? resolve(b) : reject(new Error(b ? 'unsupported' : 'memory'))), type, quality),
  );
}

export async function convertImage(
  source: SourceImage,
  s: ConvertSettings,
  signal: AbortSignal,
  on: FfmpegEvents = {},
): Promise<Converted> {
  const size = targetSize(source, s);
  const resize = size.width !== source.width || size.height !== source.height;
  const lossless = canBeLossless(s.format) && (s.mode === 'lossless' || ALWAYS_LOSSLESS.includes(s.format));
  const quality = s.quality;
  const notes: Converted['notes'] = [];
  const inputName = `in.${source.format === 'jpeg' ? 'jpg' : source.format}`;
  const file = async (args: string[], output: string) =>
    (await runFfmpeg({ inputs: [{ name: inputName, data: source.original }], args, output }, signal, on))[0].data;
  const name = `${fileStem(source.name)}.${EXTENSION[s.format]}`;
  const finish = async (bytes: Bytes, compareWith: Img | null, movement: Converted['movement'] = null): Promise<Converted> => {
    const exif = s.metadata && source.format !== 'tiff' ? readExif(new Uint8Array(await source.original.arrayBuffer())) : null;
    if (exif && !CAN_EXIF.includes(s.format)) notes.push('exif');
    if (s.dpi && !CAN_DPI.includes(s.format)) notes.push('dpi');
    const full = s.format === 'tiff' ? bytes : writeInfo(bytes, { exif, dpi: s.dpi || null, ...size, alpha: source.alpha && s.keepAlpha });
    const blob = new Blob([full], { type: `image/${s.format}` });
    // Opened again on purpose: the numbers shown are those of the finished file.
    const image = await openImage(blob, name, source);
    if (signal.aborted) throw new Cancelled();
    const db =
      compareWith && compareWith.width === image.width && compareWith.height === image.height
        ? await under(signal, runTask({ kind: 'compare', a: compareWith, b: readPixels(image.image, Infinity, compareWith.colorSpace) }))
        : null;
    return { blob, image, quality: db, movement, notes };
  };

  if (source.animated) {
    const target = s.format;
    if (!canMove(source.format, target)) notes.push(target === 'webp' || target === 'gif' ? 'frameLost' : 'frame');
    else if (!s.animate) notes.push('frameOff');
    else if (target === 'webp' || target === 'gif') {
      const fill = s.keepAlpha ? null : s.fill;
      let bytes = await convertAnimation(source, target, { ...size, fill, quality, lossless }, signal, (v) => on.progress?.('work', v));
      if (signal.aborted) throw new Cancelled();
      const own = !!bytes;
      if (!bytes && target === 'webp' && (source.format === 'gif' || source.format === 'png'))
        bytes = await file(animatedWebpArgs(inputName, quality, lossless, size.width, size.height, resize), 'out.webp');
      if (bytes) {
        const before = await readMovement(source.original, `image/${source.format}`);
        const after = (await readMovement(new Blob([bytes]), `image/${target}`)) ?? { frames: countFrames(bytes), ms: 0 };
        if (own && before && before.frames !== after.frames) throw new Error(`${after.frames} / ${before.frames} frames`);
        if (before && after.ms && Math.abs(after.ms / before.ms - 1) > 0.05) notes.push('timing');
        if (own && source.colorSpace !== 'srgb') notes.push('srgb');
        return finish(bytes, null, { before, after });
      }
      notes.push('frameLost');
    }
  }
  if (source.bitDepth === 16) {
    if (keepsDepth(source, s) && (s.format === 'png' || s.format === 'tiff')) {
      const pixels = resize ? null : readPixels(source.image);
      return finish(await file(deepArgs(inputName, s.format, size.width, size.height, resize, s.level || 6), `out.${s.format}`), pixels);
    }
    notes.push('16bit');
  }

  const colorSpace = outputSpace(source, s);
  if (colorSpace === 'srgb' && source.colorSpace !== 'srgb' && s.colorSpace !== 'srgb') notes.push('srgb');
  let img: Img = readPixels(source.image, Infinity, colorSpace);
  if (source.alpha && (!s.keepAlpha || s.format === 'jpeg')) img = flatten(img, s.fill);
  if (resize) img = await under(signal, runTask({ kind: 'resize', img, ...size }));
  if (signal.aborted) throw new Cancelled();

  let bytes: Bytes;
  switch (s.format) {
    case 'png': {
      const png = await canvasBlob(img, 'image/png');
      bytes = new Uint8Array(await png.arrayBuffer());
      if (s.level && colorSpace === 'srgb') {
        const [packed] = await runFfmpeg(
          {
            inputs: [{ name: 'in.png', data: png }],
            args: ['-i', 'in.png', '-compression_level', String(s.level), '-pred', 'mixed', 'out.png'],
            output: 'out.png',
          },
          signal,
          on,
        );
        bytes = packed.data;
      }
      break;
    }
    case 'jpeg':
      bytes = new Uint8Array(await (await canvasBlob(img, 'image/jpeg', quality / 100)).arrayBuffer());
      break;
    case 'webp': {
      const blob = await canvasBlob(img, 'image/webp', lossless ? 1 : Math.min(0.99, quality / 100)).catch((err: Error) => {
        if (err.message !== 'unsupported') throw err;
        return null;
      });
      bytes = blob ? new Uint8Array(await blob.arrayBuffer()) : new Uint8Array();
      // Some browsers cannot write WebP, or only with losses; FFmpeg can.
      const isLossless = new TextDecoder('latin1').decode(bytes.subarray(0, 4096)).includes('VP8L');
      if (!blob || (lossless && !isLossless)) {
        const png = await canvasBlob(img, 'image/png');
        const how = lossless ? ['-lossless', '1', '-pix_fmt', 'bgra'] : ['-quality', String(quality)];
        [{ data: bytes }] = await runFfmpeg(
          { inputs: [{ name: 'in.png', data: png }], args: ['-i', 'in.png', '-c:v', 'libwebp', ...how, 'out.webp'], output: 'out.webp' },
          signal,
          on,
        );
      }
      break;
    }
    case 'avif':
      bytes = await under(signal, runTask({ kind: 'encodeAvif', img, quality, lossless, effort: s.level || 3 }));
      break;
    case 'tiff':
      bytes = await under(signal, runTask({ kind: 'encodeTiff', img, dpi: s.dpi || null }));
      break;
    case 'gif':
      bytes = await under(signal, runTask({ kind: 'encodeGif', img }));
  }
  return finish(bytes, img);
}
