import { IN_PLACE } from '../media/ffmpeg';
import { innerPath } from './compose';
import { mediaOf } from './media';
import { EDGE, IN_TIME, mixSound, readFrom, SOUND_RATE } from './mixer';
import { aroundOf } from './loudness';
import { canSound, exactFps, findComp, heardTracks, type Composition, type Project } from './model';
import type { Wanted } from './sources';
import { isPlain } from './time';

/** Sound of the finished file: what is heard and when, as a command for FFmpeg. */

/** A piece of a source that is heard; everything in seconds. */
export interface SoundPart {
  assetId: string;
  /** Beginning in the result. */
  at: number;
  /** Beginning in the source. */
  from: number;
  length: number;
  /** 1 = as it is. */
  volume: number;
}

/**
 * What is heard between `from` and `to` of a composition; `at` in the parts is
 * counted from `from`. Layers with a time or a loudness of their own go to
 * `special` by their paths: mixer.ts makes their sound.
 */
export function soundParts(
  p: Project,
  comp: Composition,
  from: number,
  to: number,
  { volume = 1, path = '', depth = 0 } = {},
): { parts: SoundPart[]; special: string[] } {
  const fps = exactFps(comp.fps);
  const active = heardTracks(comp);
  const parts: SoundPart[] = [];
  const special: string[] = [];
  for (const l of comp.layers) {
    if (l.muted || !active.has(l.trackId) || !canSound(p, l) || depth > 8) continue;
    const start = Math.max(from, l.start / fps);
    const length = Math.min(to, (l.start + l.length) / fps) - start;
    if (length <= 0) continue;
    const here = innerPath(path, l);
    if (!isPlain(l)) {
      special.push(here);
      continue;
    }
    const own = (volume * aroundOf(comp, l) * l.values.volume) / 100;
    if (own <= 0) continue;
    const inside = l.offset + start - l.start / fps;
    const inner = l.kind === 'comp' ? findComp(p, l.compId) : undefined;
    if (inner) {
      const found = soundParts(p, inner, inside, inside + length, { volume: own, path: here, depth: depth + 1 });
      parts.push(...found.parts.map((s) => ({ ...s, at: s.at + start - from })));
      special.push(...found.special);
    } else parts.push({ assetId: l.assetId!, at: start - from, from: inside, length, volume: own });
  }
  return { parts, special };
}

/** Sound is made in stretches of this length, seconds. */
const STRETCH = 10;

/** The sound of the special layers from the beginning to the end as raw numbers; null = nothing is heard. */
export async function specialSound(
  p: Project,
  comp: Composition,
  from: number,
  to: number,
  special: readonly string[],
  signal: AbortSignal,
  progress: (share: number) => void,
): Promise<Blob | null> {
  if (!special.length) return null;
  const take = (w: Wanted) => special.some((path) => w.path.startsWith(path));
  const made: Blob[] = [];
  let heard = false;
  const all = Math.ceil((to - from) / STRETCH);
  for (let i = 0; i < all; i++) {
    const end = Math.min(to, from + (i + 1) * STRETCH);
    const sound = await mixSound(p, comp, from + i * STRETCH, end, take, signal);
    heard ||= !!sound;
    made.push(new Blob([sound ?? new Float32Array(Math.round((end - from - i * STRETCH) * SOUND_RATE) * 2)]));
    progress((i + 1) / all);
  }
  return heard ? new Blob(made) : null;
}

/** Many loud layers together go over what a file can hold; only such places are made quieter. */
const LIMITER = 'alimiter=level_in=1:level_out=1:limit=0.95:attack=5:release=50:level=0:latency=1';

const num = (v: number) => String(+v.toFixed(6));

/** A decoder needs a moment to begin, so a little more is read and then cut off exactly, seconds. */
const leadOf = (s: SoundPart) => Math.min(s.from, EDGE);

const fileName = (assetId: string) => `sound-${assetId}`;

/** The files the parts are taken from, by the names FFmpeg sees them under. */
export const soundFiles = (parts: readonly SoundPart[]) =>
  [...new Set(parts.map((s) => s.assetId))].map((id) => ({ id, name: fileName(id), data: mediaOf(id)!.blob }));

/**
 * Mixes the parts into [sound], exactly `seconds` long; the first of them is input number `first`.
 * `ready` = the input after them is sound that only has to be added.
 * `mono` names the assets with one channel: it goes to both sides as loud as it is, like in a player.
 */
export function soundMix(parts: readonly SoundPart[], mono: ReadonlySet<string>, first: number, seconds: number, ready: boolean) {
  const inputs = parts.flatMap((s) => [...readFrom(s.from - leadOf(s)), '-t', num(s.length + leadOf(s)), '-i', `${IN_PLACE}/${fileName(s.assetId)}`]);
  const chains = parts.map(
    (s, i) =>
      `[${first + i}:a:0]${mono.has(s.assetId) ? 'pan=stereo|c0=c0|c1=c0,' : ''}${IN_TIME},aformat=sample_fmts=fltp:channel_layouts=stereo,` +
      `atrim=start_sample=${Math.round(leadOf(s) * SOUND_RATE)},asetpts=N/SR/TB,volume=${num(s.volume)},` +
      `adelay=${Math.round(s.at * SOUND_RATE)}S:all=1[s${i}]`,
  );
  const all = parts.map((_, i) => `[s${i}]`).join('') + (ready ? `[${first + parts.length}:a]` : '');
  const mix = `${all}amix=inputs=${parts.length + (ready ? 1 : 0)}:normalize=0:duration=longest,${LIMITER},apad,atrim=end=${num(seconds)}[sound]`;
  return { inputs, filter: [...chains, mix].join(';') };
}
