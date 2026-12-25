import { loadImageFile } from '../engine/source';
import { fingerprint, usePictures } from '../store/pictures';
import { openWork, workOf } from '../store/works';
import { FIT, useUi, type AppMode, type SourceImage } from '../store/ui';
import { sniff } from './sniff';
import { runTask } from './queue';

class ImageError extends Error {}

/** Side of the sampled copy used to look at transparency and colours. */
const PROBE_SIDE = 512;

const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

/** True when Display P3 pixels hold colours that sRGB cannot. */
function outsideSrgb(p3: Uint8ClampedArray): boolean {
  const limit = 0.02;
  let hits = 0;
  for (let i = 0; i < p3.length; i += 4) {
    if (p3[i + 3] < 128) continue;
    const r = toLinear(p3[i] / 255);
    const g = toLinear(p3[i + 1] / 255);
    const b = toLinear(p3[i + 2] / 255);
    const R = 1.2249 * r - 0.2247 * g;
    const G = -0.042 * r + 1.0419 * g;
    const B = -0.0197 * r - 0.0786 * g + 1.0979 * b;
    if (Math.min(R, G, B) < -limit || Math.max(R, G, B) > 1 + limit) if (++hits > 3) return true;
  }
  return false;
}

/** Samples real pixels (no averaging) for transparency and wide colours. */
function probe(image: HTMLImageElement): Pick<SourceImage, 'alpha' | 'colorSpace'> {
  const k = Math.min(1, PROBE_SIDE / Math.max(image.naturalWidth, image.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(image.naturalWidth * k));
  c.height = Math.max(1, Math.round(image.naturalHeight * k));
  const x = c.getContext('2d', { colorSpace: 'display-p3', willReadFrequently: true })!;
  x.imageSmoothingEnabled = false;
  x.drawImage(image, 0, 0, c.width, c.height);
  const wide = outsideSrgb(x.getImageData(0, 0, c.width, c.height).data);
  // A thin transparent edge must not be missed, so alpha is looked at with averaging.
  x.clearRect(0, 0, c.width, c.height);
  x.imageSmoothingEnabled = true;
  x.imageSmoothingQuality = 'high';
  x.drawImage(image, 0, 0, c.width, c.height);
  const { data } = x.getImageData(0, 0, c.width, c.height);
  let alpha = false;
  for (let i = 3; i < data.length && !alpha; i += 4) alpha = data[i] < 255;
  return { alpha, colorSpace: wide ? 'display-p3' : 'srgb' };
}

/** The single way any picture enters the app. The file itself is kept untouched. */
export async function openImage(file: Blob, name: string, parent?: SourceImage): Promise<SourceImage> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const info = sniff(bytes);
  if (!info) throw new ImageError('This file could not be read as an image.');
  let shown = file;
  if (info.format === 'tiff') {
    // Browsers do not read TIFF: a lossless PNG copy is shown, the original stays TIFF.
    const img = await runTask({ kind: 'decodeTiff', bytes }).done;
    if (!img) throw new ImageError('This file could not be read as an image.');
    shown = await pixelsToPng(img);
  }
  const image = await loadImageFile(shown).catch(() => {
    throw new ImageError('This file could not be read as an image.');
  });
  return {
    ...info,
    ...probe(image),
    original: file,
    image,
    name,
    width: image.naturalWidth,
    height: image.naturalHeight,
    parent: parent?.parent ?? parent,
  };
}

export function pixelsToPng(img: {
  width: number;
  height: number;
  data: Uint8ClampedArray;
  colorSpace?: PredefinedColorSpace;
}): Promise<Blob> {
  const colorSpace = img.colorSpace ?? 'srgb';
  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  const x = c.getContext('2d', { colorSpace });
  if (!x) return Promise.reject(new Error('memory'));
  x.putImageData(new ImageData(img.data as Uint8ClampedArray<ArrayBuffer>, img.width, img.height, { colorSpace }), 0, 0);
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('memory'))), 'image/png'));
}

let turn = 0;

/** Makes `source` the picture of every tab, with the settings that belong to it, and, if asked, opens one of the tabs. */
export async function sendTo(source: SourceImage, mode?: AppMode): Promise<void> {
  const mine = ++turn;
  const id = await fingerprint(source.original);
  const work = await workOf(id);
  // Another picture was chosen meanwhile.
  if (mine !== turn) return;
  openWork(id, work, source);
  const set = useUi.getState().set;
  set({ source, loadError: null, view: FIT, ...(mode ? { mode } : {}) });
  if (mode === 'backgrounds') set({ overlay: true });
  await usePictures.getState().remember(source);
}
