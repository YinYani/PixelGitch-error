import { fileStem } from '../engine/export';
import type { ToolId } from './ffmpegArgs';
import type { OutputFile } from './ffmpeg';

const MIME: Record<string, string> = {
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  avi: 'video/x-msvideo',
  mkv: 'video/x-matroska',
  gif: 'image/gif',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  flac: 'audio/flac',
  ogg: 'audio/ogg',
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  tiff: 'image/tiff',
  bmp: 'image/bmp',
};

export const extension = (name: string) => name.split('.').pop()!.toLowerCase();

/** 'video', 'audio' or 'image'. */
export const mediaKind = (blob: Blob, name: string) => (MIME[extension(name)] ?? blob.type).split('/')[0];

/** The names the files get inside FFmpeg: never the user's own, which may hold any characters. */
export function innerNames(tool: ToolId, files: { name: string }[]): string[] {
  const ext = (n: string) => (/^[a-z0-9]{2,5}$/.test(extension(n)) && n.includes('.') ? extension(n) : 'bin');
  return files.map((f, i) => (tool === 'sequence' ? `in-${String(i + 1).padStart(5, '0')}.${ext(f.name)}` : `in${i}.${ext(f.name)}`));
}

export const baseName = (files: File[]) => fileStem(files[0]?.name ?? '', 'media');
export const resultName = (f: OutputFile, files: File[]) => `${baseName(files)}-PixelGitch-error.${extension(f.name)}`;
export const frameName = (f: OutputFile, files: File[]) => `${baseName(files)}-${f.name}`;
export const fileBlob = (f: OutputFile) => new Blob([f.data], { type: MIME[extension(f.name)] });
