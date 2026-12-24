import type { Img } from '../effects/types';
import { encodeGif } from '../gif/encode';
import { enhance, type EnhanceSettings } from './enhance';
import { resample } from './resample';

/** Heavy picture work. The same code runs in a worker and, without workers, on the page. */
export type MediaTask =
  | { kind: 'decodeTiff'; bytes: Uint8Array }
  | { kind: 'encodeTiff'; img: Img; dpi: number | null }
  | { kind: 'encodeAvif'; img: Img; quality: number; lossless: boolean; effort: number }
  | { kind: 'encodeGif'; img: Img }
  | { kind: 'resize'; img: Img; width: number; height: number }
  | { kind: 'enhance'; img: Img; settings: EnhanceSettings }
  | { kind: 'compare'; a: Img; b: Img };

export interface MediaResults {
  decodeTiff: Img;
  encodeTiff: Uint8Array<ArrayBuffer>;
  encodeAvif: Uint8Array<ArrayBuffer>;
  encodeGif: Uint8Array<ArrayBuffer>;
  resize: Img;
  enhance: Img;
  /** dB; Infinity = identical. */
  compare: number;
}

/** Peak signal-to-noise ratio over what is visible (colours weighted by alpha). */
function psnr(a: Img, b: Img): number {
  if (a.width !== b.width || a.height !== b.height) throw new Error('size');
  let sum = 0;
  const x = a.data;
  const y = b.data;
  for (let i = 0; i < x.length; i += 4) {
    const p = x[i + 3] / 255;
    const q = y[i + 3] / 255;
    for (let c = 0; c < 3; c++) sum += (x[i + c] * p - y[i + c] * q) ** 2;
    sum += (x[i + 3] - y[i + 3]) ** 2;
  }
  return sum ? 10 * Math.log10((255 * 255) / (sum / x.length)) : Infinity;
}

export async function runMediaTask(task: MediaTask, progress: (v: number) => void): Promise<MediaResults[MediaTask['kind']]> {
  switch (task.kind) {
    case 'decodeTiff': {
      const { default: UTIF } = await import('utif2');
      const buffer = task.bytes.slice().buffer;
      const pages = UTIF.decode(buffer);
      // The biggest page is the picture; the others are thumbnails.
      const area = (p: (typeof pages)[number]) => Number((p.t256 as number[])?.[0] ?? 0) * Number((p.t257 as number[])?.[0] ?? 0);
      const page = pages.reduce((best, p) => (area(p) > area(best) ? p : best));
      UTIF.decodeImage(buffer, page);
      const rgba = UTIF.toRGBA8(page);
      if (!page.width || rgba.length !== page.width * page.height * 4) throw new Error('Bad TIFF');
      return { width: page.width, height: page.height, data: new Uint8ClampedArray(rgba) };
    }
    case 'encodeTiff': {
      const { default: UTIF } = await import('utif2');
      const { width, height, data } = task.img;
      const dpi = task.dpi ?? 72;
      const tags = { t282: [[dpi, 1]], t283: [[dpi, 1]], t296: [2], t305: ['PixelGitch'], t338: [2] };
      return new Uint8Array(UTIF.encodeImage(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), width, height, tags as never));
    }
    case 'encodeAvif': {
      const { default: encode } = await import('@jsquash/avif/encode');
      const { width, height, data } = task.img;
      const image = { width, height, data } as ImageData;
      const options = task.lossless ? { lossless: true } : { quality: task.quality, subsample: task.quality >= 80 ? 3 : 1 };
      return new Uint8Array(await encode(image, { ...options, speed: 10 - task.effort }));
    }
    case 'encodeGif':
      return encodeGif([task.img], { delayMs: 100, quality: 100, loop: false, loopCount: 0, matte: null });
    case 'resize':
      return resample(task.img, task.width, task.height, progress);
    case 'enhance':
      return enhance(task.img, task.settings, progress);
    case 'compare':
      return psnr(task.a, task.b);
  }
}
