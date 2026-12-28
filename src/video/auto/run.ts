import { Cancelled } from '../../media/ffmpeg';
import { useVideo } from '../../store/video';
import { mediaOf } from '../media';
import { exactFps, type Asset } from '../model';
import { readSound, SOUND_POINTS } from '../wave';
import { findBeats, repeatBeats, rhythm } from './beats';
import { lookAt } from './look';
import { lapFrames, layMontage, makeMontage, type Wish } from './montage';

/** Auto Edit: looks at the files, listens to the music and lays a montage on the timeline. */

export const canShow = (a: Asset) => a.kind !== 'audio' && a.width > 0 && !!mediaOf(a.id);

const heard = new Map<string, number[]>();

/** Beats in the first `seconds` of a music; none when it has no beat or cannot be read. */
async function beatsOf(music: Asset, seconds: number, signal: AbortSignal): Promise<number[]> {
  const until = Math.min(seconds, music.duration);
  const name = `${music.id}|${until}`;
  let beats = heard.get(name);
  if (beats) return beats;
  const sound = new Float32Array(Math.ceil(until * SOUND_POINTS));
  try {
    await readSound(mediaOf(music.id)!.blob, music.duration, until, signal, ({ from, channels, full }) => {
      const first = Math.round(from * SOUND_POINTS);
      const count = Math.min(sound.length - first, channels[0].length);
      for (const c of channels) for (let i = 0; i < count; i++) sound[first + i] += c[i] / full / channels.length;
    });
    beats = findBeats(sound, SOUND_POINTS);
  } catch {
    beats = [];
  }
  if (signal.aborted) throw new Cancelled();
  heard.set(name, beats);
  return beats;
}

export interface AutoEditSettings extends Pick<Wish, 'seconds' | 'style' | 'flash'> {
  music?: Asset;
}

/** Every call makes another variant. The whole montage is one step back. */
export async function autoEdit({ music, seconds, ...rest }: AutoEditSettings, signal: AbortSignal, progress: (share: number) => void): Promise<void> {
  const sights = await lookAt(useVideo.getState().project.assets.filter(canShow), signal, progress);
  const found = music ? await beatsOf(music, seconds, signal) : [];
  let from: number | undefined;
  useVideo.getState().editComp((comp, { assets: now }) => {
    // Something may have been changed while the videos were looked at.
    const assets = now.filter(canShow);
    if (!assets.length) return comp;
    const track = music && now.find((a) => a.id === music.id);
    const fps = exactFps(comp.fps);
    const beats = rhythm(track ? repeatBeats(found, lapFrames(track, fps) / fps, seconds) : [], seconds);
    const made = layMontage(comp, makeMontage(comp, { ...rest, seconds, assets, sights, music: track, beats, random: Math.random }));
    from = made.start;
    return made.comp;
  });
  if (from === undefined) return;
  const { set, select, seek } = useVideo.getState();
  set({ playing: false, zoom: null });
  select(null);
  seek(from);
}
