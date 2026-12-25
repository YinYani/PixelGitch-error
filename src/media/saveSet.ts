import { hexToRgb } from '../engine/colorText';
import { exportFilename, renderExport, resultFilename } from '../engine/export';
import { exportGif } from '../gif/export';
import { fitSpeed } from '../gif/layers';
import { Pool, Stopped } from '../gif/pool';
import { movingSource, stillSource } from '../gif/source';
import { frameCount, ownTiming, restoreGif, trimRange, type GifWork } from '../store/gif';
import type { ConvertSettings } from './convert';
import { defaultSettings, normalizeSettings } from '../store/settings';
import { usePictures } from '../store/pictures';
import { useUi } from '../store/ui';
import { workOf } from '../store/works';
import { openImage } from './image';

/** What a picture of the set is saved as; it follows the open tab. */
export type SaveKind = 'editor' | 'gif' | 'convert';

/** One picture with its own settings as a finished file; null = a GIF of it would stand still. */
export async function makeFile(
  id: string,
  kind: SaveKind,
  signal: AbortSignal,
  progress: (value: number) => void,
): Promise<{ name: string; blob: Blob } | null> {
  const file = await usePictures.getState().file(id);
  if (!file) throw new Error('The browser has not kept this file');
  const source = await openImage(file, file.name);
  const work = await workOf(id);
  if (signal.aborted) throw new Stopped();
  if (kind === 'editor') {
    const saved = work?.editor as { settings?: unknown } | undefined;
    const { exportFormat, exportQuality, exportFill } = useUi.getState();
    const settings = normalizeSettings(saved?.settings) ?? defaultSettings();
    return {
      name: exportFilename(source.name, exportFormat),
      blob: await renderExport(source, settings, exportFormat, exportQuality, exportFill),
    };
  }
  if (kind === 'convert') {
    const { convertImage, defaultConvert } = await import('./convert');
    const { useMedia } = await import('../store/media');
    const saved = (work?.media as { convert?: ConvertSettings } | undefined)?.convert;
    const settings = { ...defaultConvert(), ...(saved ?? { ...useMedia.getState().convert, width: 0, height: 0 }) };
    const { image } = await convertImage(source, settings, signal, { progress: (_, v) => progress(v ?? 0) });
    return { name: image.name, blob: image.original };
  }
  const { layers, settings: own, timed } = restoreGif(work?.gif as GifWork | undefined);
  const moving = await movingSource(source, own.longSide, () => !signal.aborted);
  if (!moving && !layers.some((l) => l.enabled)) return null;
  const settings = moving && !timed ? { ...own, ...ownTiming(moving) } : own;
  const count = frameCount(settings);
  const pool = new Pool();
  const stop = () => pool.close();
  signal.addEventListener('abort', stop);
  try {
    if (signal.aborted) throw new Stopped();
    const { blob, report } = await exportGif(
      pool,
      { source: moving ?? stillSource(source, settings.longSide), layers: fitSpeed(layers, count), seed: settings.seed, count },
      trimRange(settings),
      { ...settings, matte: settings.matte ? hexToRgb(settings.matte) : null },
      progress,
    );
    return report.distinct > 1 ? { name: resultFilename(source.name, 'gif'), blob } : null;
  } finally {
    signal.removeEventListener('abort', stop);
    pool.close();
  }
}

/** Two pictures of the set may have the same name; in a ZIP each needs its own. */
export function uniqueNames(files: readonly { name: string }[]): string[] {
  const used = new Set<string>();
  return files.map(({ name }) => {
    const [, base, ext] = /^(.*?)(\.[^.]+)?$/.exec(name)!;
    let own = name;
    for (let n = 2; used.has(own.toLowerCase()); n++) own = `${base}-${n}${ext ?? ''}`;
    used.add(own.toLowerCase());
    return own;
  });
}
