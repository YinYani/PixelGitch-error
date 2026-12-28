import { Cancelled } from '../../media/ffmpeg';
import { defaultValues, type Asset, type Layer } from '../model';
import { Sources } from '../sources';

/** Looks through a video in a few small pictures: where is it dark, and where does nothing move? */

export interface Sight {
  /** Seconds. */
  at: number;
  /** Brightness on average, 0..255. */
  light: number;
  /** How much the most lively places change in a moment, 0..255. */
  move: number;
}

const SMALL = { width: 32, height: 18 };
/** Seconds between two looks, and between the two pictures of one. */
const STEP = 0.5;
const MOMENT = 0.25;
/** Looks at all videos together, at most, and at one of them. */
const ALL = 120;
const MOST = 24;
const FEWEST = 4;
/** A video that is hard to read is not looked at any longer, ms. */
const PATIENCE = 15000;
/** Only so many of the points have to change: a face that talks is enough. */
const LIVELY = 10;

const known = new Map<string, Sight[]>();

const greys = ({ data }: ImageData) => Array.from({ length: data.length / 4 }, (_, i) => data[i * 4] * 0.299 + data[i * 4 + 1] * 0.587 + data[i * 4 + 2] * 0.114);

async function look(asset: Asset, count: number, signal: AbortSignal, progress: (share: number) => void): Promise<Sight[]> {
  const sources = new Sources(undefined, true);
  const canvas = Object.assign(document.createElement('canvas'), SMALL);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const layer: Layer = { id: 'look', trackId: '', kind: 'video', name: '', assetId: asset.id, start: 0, length: 1, offset: 0, muted: true, values: defaultValues(0, 0) };
  const pictureAt = async (time: number) => {
    const wanted = { path: 'look', layer, time };
    await sources.prepare([wanted]);
    if (signal.aborted) throw new Cancelled();
    const picture = sources.picture(wanted);
    if (!picture) return null;
    ctx.drawImage(picture, 0, 0, SMALL.width, SMALL.height);
    return greys(ctx.getImageData(0, 0, SMALL.width, SMALL.height));
  };
  const seen: Sight[] = [];
  const began = performance.now();
  try {
    for (let i = 0; i < count && performance.now() - began < PATIENCE; i++) {
      const at = ((i + 0.5) / count) * Math.max(0, asset.duration - MOMENT);
      const first = await pictureAt(at);
      const second = await pictureAt(at + Math.min(MOMENT, asset.duration / 2));
      progress((i + 1) / count);
      if (!first || !second) continue;
      const changes = first.map((v, k) => Math.abs(v - second[k])).sort((a, b) => b - a);
      seen.push({ at, light: first.reduce((a, b) => a + b, 0) / first.length, move: changes[LIVELY - 1] });
    }
  } finally {
    sources.close();
  }
  return seen;
}

/** Looks at all videos among the files; every one only once. */
export async function lookAt(assets: readonly Asset[], signal: AbortSignal, progress: (share: number) => void): Promise<ReadonlyMap<string, readonly Sight[]>> {
  const videos = assets.filter((a) => a.kind === 'video' && !known.has(a.id));
  const most = Math.max(FEWEST, Math.min(MOST, Math.floor(ALL / videos.length)));
  for (const [i, video] of videos.entries()) {
    const count = Math.max(1, Math.min(most, Math.floor(video.duration / STEP)));
    known.set(video.id, await look(video, count, signal, (share) => progress((i + share) / videos.length)));
  }
  return known;
}
