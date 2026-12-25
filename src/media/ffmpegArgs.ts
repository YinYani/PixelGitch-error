/** Turns the plain settings of FFmpeg Tools into command lines. No FFmpeg code here, so it is testable. */

export type VideoFormat = 'mp4' | 'webm' | 'mov' | 'avi' | 'mkv';
export type AudioFormat = 'mp3' | 'wav' | 'aac' | 'flac' | 'ogg';
export type StillFormat = 'png' | 'jpg' | 'webp' | 'tiff' | 'bmp';
export type ToolId = 'video' | 'frames' | 'join' | 'audio' | 'picture' | 'sequence';

export const VIDEO_FORMATS: VideoFormat[] = ['mp4', 'webm', 'mov', 'avi', 'mkv'];
export const AUDIO_FORMATS: AudioFormat[] = ['mp3', 'wav', 'aac', 'flac', 'ogg'];
export const STILL_FORMATS: StillFormat[] = ['png', 'jpg', 'webp', 'tiff', 'bmp'];

export type Look = 'none' | 'warm' | 'cool' | 'vintage' | 'mono' | 'film';

export interface Filters {
  /** 0 = keep. */
  width: number;
  height: number;
  rotate: 0 | 90 | 180 | 270;
  /** Percent cut from each side. */
  crop: { left: number; right: number; top: number; bottom: number };
  blur: number;
  sharpen: number;
  denoise: number;
  /** -100..100 */
  brightness: number;
  contrast: number;
  saturation: number;
  look: Look;
}

export interface ToolSettings {
  tool: ToolId;
  video: VideoFormat | 'gif';
  audio: AudioFormat;
  still: StillFormat;
  /** 1..100 */
  quality: number;
  /** 0 = keep. */
  fps: number;
  start: number;
  /** 0 = to the end. */
  end: number;
  /** % */
  volume: number;
  mute: boolean;
  /** kbit/s */
  bitrate: number;
  /** Slower but smaller. */
  careful: boolean;
  filters: Filters;
  /** Advanced Mode: extra output options, as typed. */
  extra: string;
}

export const defaultFilters = (): Filters => ({
  width: 0,
  height: 0,
  rotate: 0,
  crop: { left: 0, right: 0, top: 0, bottom: 0 },
  blur: 0,
  sharpen: 0,
  denoise: 0,
  brightness: 0,
  contrast: 0,
  saturation: 0,
  look: 'none',
});

export const defaultTools = (): ToolSettings => ({
  tool: 'video',
  video: 'mp4',
  audio: 'mp3',
  still: 'png',
  quality: 75,
  fps: 0,
  start: 0,
  end: 0,
  volume: 100,
  mute: false,
  bitrate: 192,
  careful: false,
  filters: defaultFilters(),
  extra: '',
});

const LOOKS: Record<Look, string> = {
  none: '',
  warm: 'colorbalance=rm=0.12:gm=0.02:bm=-0.12',
  cool: 'colorbalance=rm=-0.1:bm=0.14',
  vintage: 'curves=preset=vintage',
  mono: 'hue=s=0',
  film: 'curves=preset=medium_contrast,colorbalance=rs=-0.06:bs=0.08:rh=0.06:bh=-0.06',
};

const num = (v: number) => String(+v.toFixed(3));

/** The thorough filter takes half a second for every picture, too long for the frames of a video. */
const denoise = (amount: number, still: boolean) => (still ? `nlmeans=s=${num(1 + amount * 0.16)}:p=5:r=9` : `hqdn3d=${num(amount * 0.4)}`);

/** `even`: most video codecs need even sides; `still`: one picture rather than many frames. */
function filterChain(f: Filters, { even = false, still = false } = {}): string[] {
  const out: string[] = [];
  const { left, right, top, bottom } = f.crop;
  if (left || right || top || bottom) {
    const w = Math.max(0.02, 1 - (left + right) / 100);
    const h = Math.max(0.02, 1 - (top + bottom) / 100);
    out.push(`crop=iw*${num(w)}:ih*${num(h)}:iw*${num(left / 100)}:ih*${num(top / 100)}`);
  }
  if (f.rotate) out.push({ 90: 'transpose=1', 180: 'hflip,vflip', 270: 'transpose=2' }[f.rotate]);
  // Cleaning comes first and sharpening last, or noise would be sharpened too.
  if (f.denoise) out.push(denoise(f.denoise, still));
  if (f.width || f.height) out.push(`scale=${f.width || -1}:${f.height || -1}:flags=lanczos`);
  if (f.brightness || f.contrast || f.saturation) {
    out.push(`eq=brightness=${num(f.brightness / 250)}:contrast=${num(1 + f.contrast / 100)}:saturation=${num(1 + f.saturation / 100)}`);
  }
  if (LOOKS[f.look]) out.push(LOOKS[f.look]);
  if (f.blur) out.push(`gblur=sigma=${num(f.blur / 5)}`);
  if (f.sharpen) out.push(`unsharp=5:5:${num(f.sharpen / 50)}:5:5:0`);
  if (even) out.push('scale=trunc(iw/2)*2:trunc(ih/2)*2');
  return out;
}

/** Splits typed options like a shell would, quotes included. */
function splitArgs(text: string): string[] {
  return [...text.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
}

const videoCodec = (s: ToolSettings): string[] => {
  const q = s.quality / 100;
  switch (s.video) {
    case 'webm':
      return [
        '-c:v',
        'libvpx',
        '-crf',
        String(Math.round(50 - q * 44)),
        '-b:v',
        `${Math.round(500 + q * q * 9500)}k`,
        '-deadline',
        s.careful ? 'good' : 'realtime',
        '-cpu-used',
        s.careful ? '2' : '6',
        '-pix_fmt',
        'yuv420p',
      ];
    case 'avi':
      return ['-c:v', 'mpeg4', '-q:v', String(Math.round(20 - q * 18)), '-pix_fmt', 'yuv420p'];
    default:
      return [
        '-c:v',
        'libx264',
        '-preset',
        s.careful ? 'medium' : 'veryfast',
        '-crf',
        // The careful preset looks better at the same number, so two more give the same look in a smaller file.
        String(Math.round(40 - q * 26) + (s.careful ? 2 : 0)),
        '-pix_fmt',
        'yuv420p',
      ];
  }
};

const soundCodec = (s: ToolSettings): string[] => {
  const rate = ['-b:a', `${s.bitrate}k`];
  if (s.video === 'webm') return ['-c:a', 'libopus', ...rate];
  if (s.video === 'avi') return ['-c:a', 'libmp3lame', ...rate];
  return ['-c:a', 'aac', ...rate];
};

/** Vorbis refuses a high bitrate for one channel; its quality scale works for any sound. */
const vorbisQuality = (rate: number) => (rate <= 128 ? (rate - 64) / 16 : rate <= 256 ? (rate - 64) / 32 + 2 : 9);

const AUDIO: Record<AudioFormat, (rate: number) => string[]> = {
  mp3: (r) => ['-c:a', 'libmp3lame', '-b:a', `${r}k`],
  wav: () => ['-c:a', 'pcm_s16le'],
  aac: (r) => ['-c:a', 'aac', '-b:a', `${r}k`],
  flac: () => ['-c:a', 'flac'],
  ogg: (r) => ['-c:a', 'libvorbis', '-q:a', num(vorbisQuality(r))],
};

function stillCodec(format: StillFormat, quality: number): string[] {
  if (format === 'jpg') return ['-q:v', String(Math.round(31 - (quality / 100) * 29)), '-pix_fmt', quality >= 90 ? 'yuvj444p' : 'yuvj420p'];
  if (format === 'webp') return quality >= 100 ? ['-c:v', 'libwebp', '-lossless', '1'] : ['-c:v', 'libwebp', '-quality', String(quality)];
  if (format === 'tiff') return ['-compression_algo', 'deflate'];
  return [];
}

interface Plan {
  args: string[];
  /** A file name, or a pattern with %05d when there are many results. */
  output: string;
  many: boolean;
}

/** The length limits the result, not the reading: with uneven frames the two differ. */
const cut = (s: ToolSettings, file: string) => [
  ...(s.start > 0 ? ['-ss', num(s.start)] : []),
  '-i',
  file,
  ...(s.end > s.start ? ['-t', num(s.end - s.start)] : []),
];
const volume = (s: ToolSettings) => (s.volume !== 100 ? [`volume=${num(s.volume / 100)}`] : []);
const flag = (name: string, chain: string[]) => (chain.length ? [name, chain.join(',')] : []);

/** `files` are names inside FFmpeg's file system. `hasSound` tells which of them carry sound (for joining). */
export function planTool(s: ToolSettings, files: string[], hasSound: boolean[] = files.map(() => true)): Plan {
  const extra = splitArgs(s.extra);
  const rate = s.fps > 0 ? [`fps=${num(s.fps)}`] : [];
  switch (s.tool) {
    case 'video': {
      const input = cut(s, files[0]);
      if (s.video === 'gif')
        return {
          args: [...input, ...gifArgs([...rate, ...filterChain(s.filters)]), ...extra, 'out.gif'],
          output: 'out.gif',
          many: false,
        };
      const output = `out.${s.video}`;
      const sound = s.mute ? ['-an'] : [...flag('-af', volume(s)), ...soundCodec(s)];
      const fast = s.video === 'mp4' || s.video === 'mov' ? ['-movflags', '+faststart'] : [];
      return {
        args: [
          ...input,
          ...flag('-vf', [...rate, ...filterChain(s.filters, { even: true })]),
          ...videoCodec(s),
          ...sound,
          ...fast,
          ...extra,
          output,
        ],
        output,
        many: false,
      };
    }
    case 'frames': {
      const output = `frame-%05d.${s.still}`;
      return {
        args: [
          ...cut(s, files[0]),
          ...flag('-vf', [`fps=${num(s.fps || 1)}`, ...filterChain(s.filters)]),
          ...stillCodec(s.still, s.quality),
          ...extra,
          output,
        ],
        output,
        many: true,
      };
    }
    case 'join': {
      const w = s.filters.width || 1280;
      const h = s.filters.height || 720;
      const even = (v: number) => Math.round(v / 2) * 2;
      const size = `${even(w)}:${even(h)}`;
      const fit = [
        `scale=${size}:force_original_aspect_ratio=decrease:flags=lanczos`,
        `pad=${size}:(ow-iw)/2:(oh-ih)/2`,
        'setsar=1',
        `fps=${num(s.fps || 30)}`,
        'format=yuv420p',
      ].join(',');
      const sound = !s.mute && hasSound.every(Boolean);
      const parts = files.map(
        (_, i) => `[${i}:v:0]${fit}[v${i}];${sound ? `[${i}:a:0]aresample=48000,aformat=channel_layouts=stereo[a${i}];` : ''}`,
      );
      const list = files.map((_, i) => `[v${i}]${sound ? `[a${i}]` : ''}`).join('');
      const format = s.video === 'gif' ? 'mp4' : s.video;
      const output = `out.${format}`;
      return {
        args: [
          ...files.flatMap((f) => ['-i', f]),
          '-filter_complex',
          `${parts.join('')}${list}concat=n=${files.length}:v=1:a=${sound ? 1 : 0}[v]${sound ? '[a]' : ''}`,
          '-map',
          '[v]',
          ...(sound ? ['-map', '[a]', ...soundCodec({ ...s, video: format })] : []),
          ...videoCodec({ ...s, video: format }),
          ...extra,
          output,
        ],
        output,
        many: false,
      };
    }
    case 'audio': {
      const output = s.audio === 'aac' ? 'out.m4a' : `out.${s.audio}`;
      return {
        args: [...cut(s, files[0]), '-vn', ...flag('-af', volume(s)), ...AUDIO[s.audio](s.bitrate), ...extra, output],
        output,
        many: false,
      };
    }
    case 'picture': {
      const output = `out.${s.still}`;
      return {
        args: [
          '-i',
          files[0],
          ...flag('-vf', filterChain(s.filters, { still: true })),
          '-frames:v',
          '1',
          ...stillCodec(s.still, s.quality),
          ...extra,
          output,
        ],
        output,
        many: false,
      };
    }
    case 'sequence': {
      const fps = num(s.fps || 12);
      const input = ['-framerate', fps, '-i', sequencePattern(files)];
      if (s.video === 'gif')
        return { args: [...input, ...gifArgs(filterChain(s.filters)), ...extra, 'out.gif'], output: 'out.gif', many: false };
      const output = `out.${s.video}`;
      return {
        args: [...input, ...flag('-vf', filterChain(s.filters, { even: true })), ...videoCodec(s), ...extra, output],
        output,
        many: false,
      };
    }
  }
}

/** Pictures of a sequence are stored as in-00001.png, in-00002.png, … */
const sequencePattern = (files: string[]) => `in-%05d.${files[0].split('.').pop()}`;

const gifArgs = (chain: string[]) => [
  '-filter_complex',
  `${[...chain, 'split'].join(',')}[a][b];[a]palettegen=reserve_transparent=1[p];[b][p]paletteuse=dither=sierra2_4a`,
  '-loop',
  '0',
];

/** Moving GIF/WebP/PNG to animated WebP, transparency kept. */
export const animatedWebpArgs = (
  input: string,
  quality: number,
  lossless: boolean,
  width: number,
  height: number,
  resize: boolean,
): string[] => [
  '-i',
  input,
  ...(resize ? ['-vf', `scale=${width}:${height}:flags=lanczos`] : []),
  '-c:v',
  'libwebp_anim',
  '-pix_fmt',
  lossless ? 'bgra' : 'yuva420p',
  ...(lossless ? ['-lossless', '1'] : ['-quality', String(quality)]),
  '-loop',
  '0',
  'out.webp',
];

/** 16-bit PNG and TIFF, which a browser canvas would cut to 8 bits. */
export const deepArgs = (
  input: string,
  format: 'png' | 'tiff',
  width: number,
  height: number,
  resize: boolean,
  level: number,
): string[] => [
  '-i',
  input,
  ...(resize ? ['-vf', `scale=${width}:${height}:flags=lanczos+accurate_rnd+full_chroma_int`] : []),
  '-frames:v',
  '1',
  '-pix_fmt',
  format === 'png' ? 'rgba64be' : 'rgba64le',
  ...(format === 'png' ? ['-compression_level', String(level)] : ['-compression_algo', 'deflate']),
  `out.${format}`,
];
