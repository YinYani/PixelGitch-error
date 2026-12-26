import { create } from 'zustand';
import { IN_PLACE, runFfmpeg, type FfmpegEvents } from '../media/ffmpeg';
import { extension } from '../media/toolFiles';
import { lightMedia, mediaOf } from './media';
import type { Asset, Project } from './model';
import * as shelf from './project/shelf';

/**
 * Light copies of big videos: small and quick to jump in. Only the preview plays
 * them; exports, saved frames and project files always take the source itself.
 */

/** Longer side of a copy, px. Smaller videos need none. */
const SIDE = 960;

/** Assets that have a light copy now. */
export const useLights = create<{ ids: ReadonlySet<string> }>(() => ({ ids: new Set() }));

const change = (id: string, blob: Blob | null) => {
  if (!lightMedia(id, blob)) return;
  const ids = new Set(useLights.getState().ids);
  if (blob) ids.add(id);
  else ids.delete(id);
  useLights.setState({ ids });
};

export const canLighten = (a: Asset) => a.kind === 'video' && Math.max(a.width, a.height) > SIDE;

export async function makeLight(asset: Asset, signal: AbortSignal, on: FfmpegEvents): Promise<void> {
  const file = mediaOf(asset.id);
  if (!file) return;
  const ext = /^[a-z0-9]{2,5}$/.test(extension(file.name)) ? extension(file.name) : 'mp4';
  const input = `in.${ext}`;
  const output = 'light.mp4';
  const wide = asset.width >= asset.height;
  const [made] = await runFfmpeg(
    {
      inputs: [],
      inPlace: [{ name: input, data: file.blob }],
      args: [
        ...['-i', `${IN_PLACE}/${input}`, '-map', '0:v:0', '-map', '0:a:0?'],
        ...['-vf', `scale=${wide ? `${SIDE}:-2` : `-2:${SIDE}`},format=yuv420p`],
        // The same frames at the same times; many whole ones, so that every jump is short.
        ...['-fps_mode', 'passthrough', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '24', '-g', '8'],
        ...['-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', output],
      ],
      output,
    },
    signal,
    on,
  );
  const blob = new Blob([made.data], { type: 'video/mp4' });
  change(asset.id, blob);
  // Without room it lives as long as the page does.
  await shelf.keepLight(asset.id, blob).catch(() => {});
}

export async function dropLight(id: string): Promise<void> {
  change(id, null);
  await shelf.keepLight(id, null).catch(() => {});
}

/** Finds the light copies of an opened project again. */
export async function restoreLights(p: Project): Promise<void> {
  const known = new Set(p.assets.map((a) => a.id));
  useLights.setState({ ids: new Set([...useLights.getState().ids].filter((id) => known.has(id))) });
  for (const a of p.assets) {
    if (!canLighten(a) || useLights.getState().ids.has(a.id)) continue;
    const blob = await shelf.readLight(a.id).catch(() => undefined);
    if (blob) change(a.id, blob);
  }
}
