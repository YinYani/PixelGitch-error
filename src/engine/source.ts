import type { Img } from '../effects/types';

const ACCEPTED_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/avif', 'image/gif', 'image/tiff', 'image/bmp'];
export const ACCEPT_ATTR =
  '.png,.apng,.jpg,.jpeg,.webp,.avif,.gif,.tif,.tiff,.bmp,image/png,image/jpeg,image/webp,image/avif,image/gif,image/tiff,image/bmp';
export const PREVIEW_MAX_SIDE = 1200;

export function isAcceptedFile(file: File): boolean {
  if (ACCEPTED_TYPES.includes(file.type)) return true;
  return /\.(a?png|jpe?g|webp|avif|gif|tiff?|bmp)$/i.test(file.name);
}

/** Frees the bytes behind an image once nothing shows it any more. */
const urls = typeof FinalizationRegistry === 'undefined' ? null : new FinalizationRegistry<string>((url) => URL.revokeObjectURL(url));

export function loadImageFile(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      urls?.register(img, url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('This file could not be read as an image.'));
    };
    img.src = url;
  });
}

/** Draws the original into a fresh (intermediate) canvas, optionally downscaled, and returns its pixels. */
export function readPixels(image: HTMLImageElement, maxSide = Infinity, colorSpace: PredefinedColorSpace = 'srgb'): ImageData {
  const w0 = image.naturalWidth;
  const h0 = image.naturalHeight;
  const k = Math.min(1, maxSide / Math.max(w0, h0));
  const w = Math.max(1, Math.round(w0 * k));
  const h = Math.max(1, Math.round(h0 * k));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true, colorSpace })!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h);
}

/** Wraps the pipeline result for `putImageData`. Shares pixels (no copy); treat as read-only. */
export function toImageData(img: Img): ImageData {
  const view = new Uint8ClampedArray(img.data.buffer as ArrayBuffer, img.data.byteOffset, img.data.byteLength);
  return new ImageData(view, img.width, img.height, { colorSpace: img.colorSpace ?? 'srgb' });
}
