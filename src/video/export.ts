import { laneCount } from '../gif/pool';
import { writeAnimation, type Film } from '../media/animation';
import { Cancelled, IN_PLACE, runFfmpeg, type Stage } from '../media/ffmpeg';
import { layersAt, usesEffects } from './compose';
import { hasEffects } from './effects';
import { openWriter, type VideoStream } from './encode';
import { FrameSlots, slotCount, type Slot } from './frames';
import { EffectCache } from './fx';
import { exactFps, fpsParts, type Composition, type Project } from './model';
import { budget } from './memory';
import { SOUND_RATE } from './mixer';
import { soundFiles, soundMix, soundParts, specialSound } from './sound';
import { Sources } from './sources';

/** Export Pipeline: frames → video stream → sound → file. */

export const MOVIE_FORMATS = ['mp4', 'mov', 'webm', 'gif'] as const;
export type MovieFormat = (typeof MOVIE_FORMATS)[number];

export interface ExportSettings {
  format: MovieFormat;
  /** Size of the result, % of the composition. */
  size: number;
  /** 0 = as in the composition. */
  fps: number;
  /** 1..100 */
  quality: number;
  /** WebM only: empty places stay transparent. */
  alpha?: boolean;
  /** Seconds; `to` 0 = to the end. */
  from: number;
  to: number;
  sound: boolean;
  /** kbit/s */
  soundRate: number;
}

/** GIF counts in hundredths of a second, two at least. */
export const GIF_MAX_FPS = 50;
/** A finished file is put together in the memory of FFmpeg. */
const MAX_BYTES = 1.4 * 1024 ** 3;

const MIME: Record<MovieFormat, string> = { mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', gif: 'image/gif' };

/** Everything that follows from the settings; the panel shows it before the start. */
export function planExport(comp: Composition, s: ExportSettings) {
  const own = exactFps(comp.fps);
  const speed = s.fps || comp.fps;
  const fps = s.format === 'gif' ? Math.min(GIF_MAX_FPS, speed) : speed;
  const total = comp.length / own;
  const from = Math.min(s.from, total);
  const to = s.to ? Math.min(s.to, total) : total;
  const frames = Math.max(0, Math.round((to - from) * exactFps(fps)));
  // Video codecs need even sides.
  const side = (v: number) => (s.format === 'gif' ? Math.max(1, Math.round((v * s.size) / 100)) : Math.max(2, Math.round((v * s.size) / 200) * 2));
  const width = side(comp.width);
  const height = side(comp.height);
  // Bits for one pixel: 0.02 is rough, 0.3 is hard to tell from the original.
  const perPixel = 0.02 + 0.28 * (s.quality / 100) ** 2;
  // Twice as many frames do not need twice as many bits.
  const bitrate = Math.round(Math.max(150_000, width * height * 30 * (exactFps(fps) / 30) ** 0.7 * perPixel));
  const seconds = frames / exactFps(fps);
  const bytes = s.format === 'gif' ? null : ((bitrate + (s.sound ? s.soundRate * 1000 : 0)) * seconds) / 8;
  return { fps, from, to, frames, width, height, bitrate, seconds, bytes, tooBig: bytes !== null && bytes > MAX_BYTES };
}

/** Whether the file will be transparent where the composition is. */
export const keepsAlpha = (comp: Composition, s: ExportSettings) => s.format === 'webm' && !!s.alpha && comp.background === null;

export interface Exported {
  blob: Blob;
  format: MovieFormat;
  width: number;
  height: number;
  fps: number;
  frames: number;
  seconds: number;
  sound: boolean;
  by: VideoStream['by'];
  /** How long it took, ms. */
  took: number;
}

export interface ExportEvents {
  /** Frames that are drawn and packed. */
  frames: (done: number, all: number) => void;
  /** FFmpeg is being fetched, started or puts the file together. */
  ffmpeg: (stage: Stage, value: number | null) => void;
}

/** Finished effects kept while a film is made: enough for layers that stand still. */
const KEPT_BYTES = budget(128);

/** A frame that effects may still be working on. */
type Coming = Slot & { done: Promise<void> };

/** Pictures of fractals and backgrounds are begun so many frames ahead, if they are not too big, px. */
const EXPECTED = 4;
const EXPECTED_PIXELS = 34e6;

/** Draws any moment of a composition in full quality. */
export class FrameMaker {
  /** Frames worth beginning before the first of them is done. */
  readonly ahead: number;
  private readonly sources = new Sources();
  private readonly slots: FrameSlots;
  private made = 0;
  constructor(
    private readonly p: Project,
    private readonly comp: Composition,
    private readonly width: number,
    private readonly height: number,
    /** The pixels will be read back rather than handed to an encoder. */
    reading: boolean,
    /** Frames made while nothing else is to do leave some workers alone. */
    idle = false,
  ) {
    const most = idle ? Math.max(1, laneCount() - 2) : Infinity;
    this.ahead = p.comps.some((c) => c.layers.some(hasEffects)) ? Math.min(most, slotCount(width, height)) : 1;
    this.slots = new FrameSlots(this.sources, this.ahead, { reading, effects: new EffectCache(KEPT_BYTES, true) });
    Object.assign(this.sources.computed, { scale: width / comp.width, strict: true, idle });
  }
  /**
   * Ends when the players may go on to the next frame. Frames are begun one after another; each is given back in the end.
   * `next` = the moments that come after it, the nearest first.
   */
  async begin(at: number, next: readonly number[] = []): Promise<Coming> {
    const slot = await this.slots.take();
    const { canvas, ctx, composer } = slot;
    if (canvas.width !== this.width || canvas.height !== this.height) Object.assign(canvas, { width: this.width, height: this.height });
    const near = layersAt(this.p, this.comp, at);
    const ready = this.sources.prepare(near.filter((w) => w.seen && w.layer.kind !== 'audio'));
    for (const moment of next.slice(0, Math.floor(EXPECTED_PIXELS / (this.width * this.height))))
      for (const { path, seen, shot } of layersAt(this.p, this.comp, moment)) if (seen && shot) this.sources.computed.expect(path, shot);
    await ready;
    const done = composer.draw(ctx, this.p, this.comp, at, this.width / this.comp.width);
    // Whoever waits for the frame hears of it.
    done.catch(() => {});
    if (!usesEffects(this.p, this.comp, at)) await done;
    if (++this.made % 30 === 0) this.sources.keepOnly(near);
    return { ...slot, done };
  }
  give({ canvas, ctx, composer }: Coming): void {
    this.slots.give({ canvas, ctx, composer });
  }
  close(): void {
    this.sources.close();
    this.slots.close();
  }
}

export async function exportComp(
  p: Project,
  comp: Composition,
  s: ExportSettings,
  signal: AbortSignal,
  on: ExportEvents,
  avoidBrowser = false,
): Promise<Exported> {
  const started = performance.now();
  const plan = planExport(comp, s);
  const { width, height, fps, frames } = plan;
  if (!frames) throw new Error('empty');
  const check = () => {
    if (signal.aborted) throw new Cancelled();
  };
  /** The frame of the composition shown in frame i of the result. */
  const place = (i: number) => (plan.from + i / exactFps(fps)) * exactFps(comp.fps) + 1e-6;
  const after = (i: number) => Array.from({ length: Math.max(0, Math.min(EXPECTED, frames - 1 - i)) }, (_, k) => place(i + 1 + k));
  const info = { format: s.format, width, height, fps, frames, seconds: plan.seconds };
  const took = () => performance.now() - started;

  if (s.format === 'gif') {
    const maker = new FrameMaker(p, comp, width, height, true);
    let turn: Promise<unknown> = Promise.resolve();
    // Several frames are asked for at a time, but the players show one after another.
    const read = async (i: number) => {
      const mine = turn.then(() => {
        check();
        return maker.begin(place(i), after(i));
      });
      turn = mine.catch(() => {});
      const frame = await mine;
      try {
        await frame.done;
        return { img: frame.ctx.getImageData(0, 0, width, height), ms: 1000 / fps };
      } finally {
        maker.give(frame);
      }
    };
    const film: Film = { frames, repeats: Infinity, time: () => 1000 / exactFps(fps), read };
    let done = 0;
    try {
      const options = { width, height, fill: null, quality: s.quality, lossless: false };
      const bytes = await writeAnimation(film, 'gif', options, signal, () => on.frames(++done, frames));
      check();
      return { ...info, blob: new Blob([bytes!], { type: MIME.gif }), sound: false, by: 'browser', took: took() };
    } finally {
      maker.close();
    }
  }

  const codec = s.format === 'webm' ? 'vp9' : 'h264';
  // Without transparency in these files the empty places are black.
  const alpha = keepsAlpha(comp, s);
  const solid: Composition = alpha ? comp : { ...comp, background: comp.background ?? '#000000' };
  const make = async (avoid: boolean): Promise<VideoStream> => {
    const writer = await openWriter({ codec, width, height, fps, bitrate: plan.bitrate, alpha }, signal, { progress: on.ffmpeg }, avoid);
    const maker = new FrameMaker(p, solid, width, height, avoid || alpha);
    const coming: Coming[] = [];
    try {
      for (let i = 0, next = 0; i < frames; i++) {
        check();
        while (next < frames && coming.length < maker.ahead) coming.push(await maker.begin(place(next), after(next++)));
        const frame = coming.shift()!;
        await frame.done;
        await writer.add(frame.canvas);
        maker.give(frame);
        on.frames(i + 1, frames);
      }
      return await writer.finish();
    } finally {
      writer.close();
      maker.close();
    }
  };
  // An encoder may promise and then fail; FFmpeg is slower but always there.
  const stream = await make(avoidBrowser).catch((err) => {
    if (signal.aborted || avoidBrowser || alpha) throw signal.aborted ? new Cancelled() : err;
    return make(true);
  });
  check();

  const { parts, special } = s.sound ? soundParts(p, comp, plan.from, plan.to) : { parts: [], special: [] };
  const made = await specialSound(p, comp, plan.from, plan.to, special, signal, (share) => on.ffmpeg('work', share));
  check();
  const files = soundFiles(parts);
  const pieces = stream.pieces?.map((data, i) => ({ name: `piece${i}`, data }));
  const video = pieces
    ? [...pieces, { name: 'video', data: new Blob([pieces.map((x) => `file '${IN_PLACE}/${x.name}'\n`).join('')]) }]
    : [{ name: 'video', data: stream.data }];
  const output = `out.${s.format}`;
  const [rate, scale] = fpsParts(fps);
  const tick = `${scale}/(${rate}*TB)`;
  let sound = false;
  const [file] = await runFfmpeg(
    {
      inputs: [],
      inPlace: [...video, ...files.map(({ name, data }) => ({ name, data })), ...(made ? [{ name: 'made', data: made }] : [])],
      output,
      args: async (soundOf) => {
        const about = new Map<string, string>();
        for (const { id, name } of files) about.set(id, (await soundOf(`${IN_PLACE}/${name}`)) ?? '');
        const heard = parts.filter((x) => about.get(x.assetId));
        const mono = new Set([...about].filter(([, text]) => /, mono\b/.test(text)).map(([id]) => id));
        sound = heard.length > 0 || !!made;
        const mix = soundMix(heard, mono, 1, plan.seconds, !!made);
        const madeInput = made ? ['-f', 'f32le', '-ar', String(SOUND_RATE), '-ac', '2', '-i', `${IN_PLACE}/made`] : [];
        return [
          ...(pieces ? ['-f', 'concat', '-safe', '0'] : ['-f', codec === 'h264' ? 'h264' : 'ivf']),
          ...['-i', `${IN_PLACE}/video`],
          ...(sound ? [...mix.inputs, ...madeInput, '-filter_complex', mix.filter] : []),
          // The stream may carry any times or none, so every frame gets its own.
          ...['-map', '0:v', '-c:v', 'copy', '-bsf:v', `setts=ts=N*${tick}:duration=${tick}`],
          ...(pieces ? ['-metadata:s:v:0', 'alpha_mode=1'] : []),
          ...(sound ? ['-map', '[sound]', '-c:a', s.format === 'webm' ? 'libopus' : 'aac', '-b:a', `${s.soundRate}k`] : []),
          ...(s.format === 'webm' ? [] : ['-movflags', '+faststart']),
          output,
        ];
      },
    },
    signal,
    { progress: on.ffmpeg },
  );
  return { ...info, blob: new Blob([file.data], { type: MIME[s.format] }), sound, by: stream.by, took: took() };
}
