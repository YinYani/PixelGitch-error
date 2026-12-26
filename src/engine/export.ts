import type { Settings } from '../store/settings';
import { drawRenderOutput, renderPipelineTask } from './renderClient';
import { readPixels } from './source';
import type { ExportFormat, SourceImage } from '../store/ui';

export const FORMAT_EXT: Record<ExportFormat, string> = { png: 'png', jpeg: 'jpg', webp: 'webp' };

/** A finished canvas as a file; `quality` is 1..100 and means nothing for PNG. */
export function canvasToBlob(canvas: HTMLCanvasElement, format: ExportFormat, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Export failed'))),
      `image/${format}`,
      format === 'png' ? undefined : quality / 100,
    );
  });
}

/** Runs the same pipeline as the preview, but on the full-resolution original. */
export async function renderExport(
  source: Pick<SourceImage, 'image' | 'colorSpace'>,
  settings: Settings,
  format: ExportFormat,
  quality: number,
  /** Colour under transparent areas in JPEG, which has no transparency. */
  fill = '#000',
): Promise<Blob> {
  const result = await renderPipelineTask(readPixels(source.image, Infinity, source.colorSpace), settings, { cacheSource: false });
  const canvas = document.createElement('canvas');
  drawRenderOutput(canvas, result, { fill: format === 'jpeg' ? fill : undefined });
  return canvasToBlob(canvas, format, quality);
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** The name of a file without its extension. */
export const fileStem = (name: string, fallback = 'image') => name.replace(/\.[^.]+$/, '') || fallback;

/** For names that are not names of files: a dot in them is a part of the name. */
export const titledFilename = (title: string, extension: string) => `${title.trim() || 'video'}-PixelGitch-error.${extension}`;

export const resultFilename = (sourceName: string, extension: string) => titledFilename(fileStem(sourceName), extension);

export const exportFilename = (sourceName: string, format: ExportFormat) => resultFilename(sourceName, FORMAT_EXT[format]);
