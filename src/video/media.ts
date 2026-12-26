import { canvasToBlob } from '../engine/export';
import { openAnimation } from '../media/animation';
import { Cancelled, IN_PLACE, runFfmpeg, type FfmpegEvents } from '../media/ffmpeg';
import { openImage } from '../media/image';
import { countFrames } from '../media/sniff';
import { extension, mediaKind } from '../media/toolFiles';
import { frameAt } from '../gif/source';
import type { SourceImage } from '../store/ui';
import { isAcceptedFile } from '../engine/source';
import { budget } from './memory';
import { newId, type Asset } from './model';

/** Decoded frames of one moving picture that are kept. */
const FRAME_BYTES = budget(128);
const THUMB = { width: 160, height: 90 };
/** A file that says nothing for so long will not open. */
const OPEN_MS = 20000;

export const VIDEO_ACCEPT = 'video/*,audio/*,image/*,.mkv,.avi,.mov,.flac,.ogg,.m4a,.apng,.tif,.tiff';

/** The files behind the assets. They stay here while the page is open, so that undo can bring an asset back. */
export interface MediaFile {
  /** What the browser plays: the file itself or a working copy. */
  url: string;
  /** The same as `url`; FFmpeg takes the sound from it. */
  blob: Blob;
  name: string;
  thumb: string | null;
  /** The small picture itself, for saving. */
  small?: Blob;
  /** The address of a light copy for the preview. */
  light?: string;
  image?: HTMLImageElement;
  frames?: MovingPicture;
}
const files = new Map<string, MediaFile>();
export const mediaOf = (assetId: string | undefined): MediaFile | undefined => files.get(assetId ?? '');

/** GIF, WebP or PNG taken apart: frames are decoded when they are needed. */
export class MovingPicture {
  private kept = new Map<number, VideoFrame>();
  private coming = new Map<number, Promise<VideoFrame>>();
  private readonly most: number;
  private constructor(
    private readonly film: NonNullable<Awaited<ReturnType<typeof openAnimation>>>,
    /** The moment, 0..1 of a round, when each frame appears. */
    private readonly starts: number[],
    readonly seconds: number,
    size: number,
  ) {
    this.most = Math.max(2, Math.floor(FRAME_BYTES / size));
  }
  static async open(source: SourceImage): Promise<MovingPicture | null> {
    const film = await openAnimation(source.original, `image/${source.format}`);
    if (!film) return null;
    const starts: number[] = [];
    let ms = 0;
    for (let i = 0; i < film.frames; i++) {
      starts.push(ms);
      ms += await film.read(i);
    }
    const share = starts.map((v) => v / ms);
    return new MovingPicture(film, share, ms / 1000, source.width * source.height * 4);
  }
  private index(seconds: number): number {
    const round = seconds / this.seconds;
    return frameAt(this.starts, round - Math.floor(round));
  }
  /** The frame if it is decoded already. */
  ready(seconds: number): VideoFrame | null {
    return this.kept.get(this.index(seconds)) ?? null;
  }
  frame(seconds: number): Promise<VideoFrame> {
    const i = this.index(seconds);
    const kept = this.kept.get(i);
    if (kept) {
      this.kept.delete(i);
      this.kept.set(i, kept);
      return Promise.resolve(kept);
    }
    let next = this.coming.get(i);
    if (!next) {
      next = this.decode(i).finally(() => this.coming.delete(i));
      this.coming.set(i, next);
    }
    return next;
  }
  close(): void {
    for (const frame of this.kept.values()) frame.close();
    this.kept.clear();
  }
  private async decode(i: number): Promise<VideoFrame> {
    let own!: VideoFrame;
    await this.film.read(i, (f) => (own = f.clone()));
    this.kept.set(i, own);
    for (const [old, frame] of this.kept) {
      if (this.kept.size <= this.most) break;
      frame.close();
      this.kept.delete(old);
    }
    return own;
  }
}

interface Probe {
  width: number;
  height: number;
  duration: number;
  hasSound: boolean;
}

/** Opens a file in a player; null = this browser cannot play it. */
async function probe(url: string, wantsPicture: boolean): Promise<(Probe & { small?: Blob }) | null> {
  const v = document.createElement('video');
  v.muted = true;
  v.preload = 'auto';
  v.playsInline = true;
  const event = (name: string) =>
    new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), OPEN_MS);
      const end = (ok: boolean) => () => {
        clearTimeout(timer);
        resolve(ok);
      };
      v.addEventListener(name, end(true), { once: true });
      v.addEventListener('error', end(false), { once: true });
    });
  try {
    const loaded = event('loadeddata');
    v.src = url;
    if (!(await loaded)) return null;
    if (wantsPicture && !v.videoWidth) return null;
    if (!Number.isFinite(v.duration)) {
      // Recorded in a browser: the length is only known after a look at the end.
      const known = event('durationchange');
      v.currentTime = 1e7;
      await known;
    }
    if (!Number.isFinite(v.duration) || v.duration <= 0) return null;
    let small: Blob | undefined;
    if (v.videoWidth) {
      const there = event('seeked');
      v.currentTime = Math.min(1, v.duration / 3);
      await there;
      small = await makeThumb(v, v.videoWidth, v.videoHeight);
    }
    return { width: v.videoWidth, height: v.videoHeight, duration: v.duration, hasSound: !v.videoWidth || hearsSound(v), small };
  } finally {
    v.removeAttribute('src');
    v.load();
  }
}

/** Whether a player has a sound track. Where the browser does not tell, yes: silence does no harm. */
function hearsSound(v: HTMLVideoElement): boolean {
  const el = v as HTMLVideoElement & {
    captureStream?: () => MediaStream;
    mozHasAudio?: boolean;
    audioTracks?: { length: number };
  };
  if (el.audioTracks) return el.audioTracks.length > 0;
  if (el.mozHasAudio !== undefined) return el.mozHasAudio;
  try {
    return el.captureStream ? el.captureStream().getAudioTracks().length > 0 : true;
  } catch {
    return true;
  }
}

async function makeThumb(picture: CanvasImageSource, width: number, height: number): Promise<Blob> {
  const c = document.createElement('canvas');
  const k = Math.min(THUMB.width / width, THUMB.height / height);
  c.width = Math.max(1, Math.round(width * k));
  c.height = Math.max(1, Math.round(height * k));
  c.getContext('2d')!.drawImage(picture, 0, 0, c.width, c.height);
  return canvasToBlob(c, 'png', 100);
}

/**
 * Raw AAC and some MP3 do not say how long they are, and browsers guess wrong.
 * Gives the kind of file the same sound has to be put into; null = all is well.
 */
async function betterBox(file: File): Promise<'m4a' | 'mp3' | null> {
  const ext = extension(file.name);
  if (ext === 'aac') return 'm4a';
  if (ext !== 'mp3') return null;
  const read = async (from: number, length: number) => new Uint8Array(await file.slice(from, from + length).arrayBuffer());
  // Names and covers come first; their length is written in four parts of seven bits.
  const tag = await read(0, 10);
  const skip = String.fromCharCode(...tag.slice(0, 3)) === 'ID3' ? 10 + tag.slice(6).reduce((n, v) => n * 128 + v, 0) : 0;
  return /Xing|Info|VBRI/.test(String.fromCharCode(...(await read(skip, 2048)))) ? null : 'mp3';
}

/** A copy the browser can play, made by FFmpeg. The file is read in place, so its size does not matter. */
async function workingCopy(file: File, sound: boolean, signal: AbortSignal, on: FfmpegEvents, box?: 'm4a' | 'mp3' | null): Promise<Blob> {
  const ext = /^[a-z0-9]{2,5}$/.test(extension(file.name)) ? extension(file.name) : 'bin';
  const input = `in.${ext}`;
  const output = box ? `out.${box}` : sound ? 'out.m4a' : 'out.mp4';
  const picture = [
    '-map',
    '0:v:0',
    '-map',
    '0:a:0?',
    '-vf',
    'scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p',
    ...['-c:v', 'libx264', '-preset', 'superfast', '-crf', '16', '-g', '30', '-movflags', '+faststart'],
  ];
  const [made] = await runFfmpeg(
    {
      inputs: [],
      inPlace: [{ name: input, data: file }],
      args: ['-i', `${IN_PLACE}/${input}`, ...(sound ? ['-vn'] : picture), ...(box ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', '256k']), output],
      output,
    },
    signal,
    on,
  );
  return new Blob([made.data], { type: box === 'mp3' ? 'audio/mpeg' : sound ? 'audio/mp4' : 'video/mp4' });
}

export class NotMedia extends Error {}

const put = (id: string, file: Omit<MediaFile, 'thumb'>) =>
  files.set(id, { ...file, thumb: file.small ? URL.createObjectURL(file.small) : null });
const keep = (asset: Omit<Asset, 'id'>, file: Omit<MediaFile, 'thumb'>): Asset => {
  const id = newId();
  put(id, file);
  return { id, ...asset };
};

/** Brings back a file of a saved project. */
export async function restoreMedia(asset: Asset, blob: Blob, small?: Blob): Promise<void> {
  if (files.has(asset.id)) return;
  const { id, name, kind } = asset;
  if (kind === 'video' || kind === 'audio') {
    put(id, { url: URL.createObjectURL(blob), blob, name, small });
    return;
  }
  const source = await openImage(blob, name);
  const frames = kind === 'gif' ? ((await MovingPicture.open(source)) ?? undefined) : undefined;
  put(id, { url: source.image.src, blob, name, small, image: source.image, frames });
}

/** Gives a video a light copy or takes it away; false = the video is not here any more. */
export function lightMedia(id: string, blob: Blob | null): boolean {
  const file = files.get(id);
  if (!file) return false;
  if (file.light) URL.revokeObjectURL(file.light);
  files.set(id, { ...file, light: blob ? URL.createObjectURL(blob) : undefined });
  return true;
}

/** Lets go of all files but these. */
export function releaseMedia(but: ReadonlySet<string>): void {
  for (const [id, file] of files) {
    if (but.has(id)) continue;
    file.frames?.close();
    // Pictures may be shared with the other tabs.
    if (!file.image) URL.revokeObjectURL(file.url);
    if (file.thumb) URL.revokeObjectURL(file.thumb);
    if (file.light) URL.revokeObjectURL(file.light);
    files.delete(id);
  }
}

export async function importPicture(source: SourceImage): Promise<Asset> {
  const { width, height, name, original, image } = source;
  const frames = source.animated ? await MovingPicture.open(source) : null;
  return keep(
    { kind: frames ? 'gif' : 'image', name, width, height, duration: frames?.seconds ?? 0, hasSound: false, bytes: original.size },
    { url: image.src, blob: original, name, small: await makeThumb(image, width, height), image, frames: frames ?? undefined },
  );
}

/** Any file the studio can use. A file the browser cannot play is converted first, which `on` tells about. */
export async function importFile(file: File, signal: AbortSignal, on: FfmpegEvents): Promise<{ asset: Asset; still: boolean }> {
  if (isAcceptedFile(file)) {
    const source = await openImage(file, file.name);
    const asset = await importPicture(source);
    const lost = source.animated && asset.kind === 'image' && countFrames(new Uint8Array(await file.arrayBuffer())) > 1;
    return { asset, still: lost };
  }
  const kind = mediaKind(file, file.name);
  const soundOnly = kind === 'audio';
  let blob: Blob = file;
  let url = URL.createObjectURL(blob);
  const box = soundOnly ? await betterBox(file) : null;
  let found = box ? null : await probe(url, !soundOnly && kind === 'video');
  if (signal.aborted) throw new Cancelled();
  if (!found) {
    URL.revokeObjectURL(url);
    if (!/^(video|audio)/.test(kind) && !/\.(mkv|avi|mov|m2?ts|wmv|flv|mpe?g|vob|3gp|ogv|wma|ac3|aiff?|amr|opus|mxf)$/i.test(file.name))
      throw new NotMedia();
    const sound = soundOnly || /\.(wma|ac3|aiff?|amr|opus)$/i.test(file.name);
    blob = await workingCopy(file, sound, signal, on, box).catch((err: Error) => {
      // FFmpeg has looked at the file and does not know it either.
      throw err.message.startsWith('ffmpeg:') ? new NotMedia() : err;
    });
    url = URL.createObjectURL(blob);
    found = await probe(url, false);
    if (!found) throw new NotMedia();
  }
  const { small, ...info } = found;
  return {
    asset: keep({ kind: info.width ? 'video' : 'audio', name: file.name, ...info, bytes: file.size }, { url, blob, name: file.name, small }),
    still: false,
  };
}
