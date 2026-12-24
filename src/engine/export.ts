import type { Settings } from '../store/settings';
import { drawRenderOutput, renderPipelineTask } from './renderClient';
import { readPixels } from './source';
import type { ExportFormat, SourceImage } from '../store/ui';

export const FORMAT_EXT: Record<ExportFormat, string> = { png: 'png', jpeg: 'jpg', webp: 'webp' };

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
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Export failed'))),
      `image/${format}`,
      format === 'png' ? undefined : quality / 100,
    );
  });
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

export function exportFilename(sourceName: string, format: ExportFormat): string {
  const base = sourceName.replace(/\.[^.]+$/, '') || 'image';
  return `${base}-PixelGitch-error.${FORMAT_EXT[format]}`;
}
