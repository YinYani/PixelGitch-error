import { Cancelled, runFfmpeg, type FfmpegEvents } from '../media/ffmpeg';
import { fpsParts } from './model';

/**
 * Turns drawn frames into a video stream without a file around it. The browser's
 * own encoder is used where there is one, for it is many times faster; otherwise
 * FFmpeg does it. FFmpeg then puts either stream into a file.
 */

export type VideoCodec = 'h264' | 'vp9';

export interface VideoSettings {
  codec: VideoCodec;
  width: number;
  height: number;
  fps: number;
  /** bit/s */
  bitrate: number;
  /** Keeps transparency: VP9 made by FFmpeg, for browsers cannot write it. */
  alpha?: boolean;
}

export interface VideoStream {
  data: Blob;
  /** With transparency: whole WebM files that follow each other, instead of `data`. */
  pieces?: Blob[];
  codec: VideoCodec;
  frames: number;
  by: 'browser' | 'ffmpeg';
}

export interface FrameWriter {
  /** Takes the canvas as it is now. */
  add(canvas: HTMLCanvasElement): Promise<void>;
  finish(): Promise<VideoStream>;
  close(): void;
}

const KEY_SECONDS = 2;
/** Frames waiting for the encoder, at most. */
const QUEUE = 4;
/** Memory for the raw frames FFmpeg gets at once. */
const RAW_BYTES = 160 * 1024 * 1024;

const H264_LEVELS = ['28', '29', '2a', '32', '33', '34', '3c', '3d', '3e'];
const VP9_LEVELS = ['40', '41', '50', '51', '52', '60', '61', '62'];
const codecNames = (codec: VideoCodec) =>
  codec === 'h264' ? H264_LEVELS.map((l) => `avc1.6400${l}`) : VP9_LEVELS.map((l) => `vp09.00.${l}.08`);

/** The first setting this browser accepts, or null. */
async function browserConfig(s: VideoSettings): Promise<VideoEncoderConfig | null> {
  if (typeof VideoEncoder === 'undefined') return null;
  for (const codec of codecNames(s.codec)) {
    const config: VideoEncoderConfig = {
      codec,
      width: s.width,
      height: s.height,
      bitrate: s.bitrate,
      framerate: fpsParts(s.fps)[0] / fpsParts(s.fps)[1],
      latencyMode: 'quality',
      ...(s.codec === 'h264' ? { avc: { format: 'annexb' as const } } : {}),
    };
    const { supported } = await VideoEncoder.isConfigSupported(config).catch(() => ({ supported: false }));
    if (supported) return config;
  }
  return null;
}

class BrowserWriter implements FrameWriter {
  private readonly parts: Uint8Array<ArrayBuffer>[] = [];
  private readonly encoder: VideoEncoder;
  private count = 0;
  private made = 0;
  private last = -1;
  private failed: Error | null = null;
  constructor(
    private readonly s: VideoSettings,
    config: VideoEncoderConfig,
  ) {
    this.encoder = new VideoEncoder({
      output: (chunk) => {
        // The streams below carry no times, so the frames must come in their order.
        if (chunk.timestamp <= this.last) this.failed = new Error('encoder order');
        this.last = chunk.timestamp;
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        if (s.codec === 'vp9') this.parts.push(ivfFrameHeader(data.length, this.made));
        this.parts.push(data);
        this.made++;
      },
      error: (err) => (this.failed = err),
    });
    this.encoder.configure(config);
  }
  async add(canvas: HTMLCanvasElement): Promise<void> {
    const [rate, scale] = fpsParts(this.s.fps);
    const time = (i: number) => Math.round((i * scale * 1e6) / rate);
    const frame = new VideoFrame(canvas, { timestamp: time(this.count), duration: time(1), alpha: 'discard' });
    try {
      if (this.failed) throw this.failed;
      this.encoder.encode(frame, { keyFrame: this.count % Math.round(KEY_SECONDS * this.s.fps) === 0 });
      this.count++;
    } finally {
      frame.close();
    }
    while (this.encoder.encodeQueueSize > QUEUE && !this.failed) await new Promise((r) => setTimeout(r, 1));
  }
  async finish(): Promise<VideoStream> {
    await this.encoder.flush().catch((err: Error) => {
      throw this.failed ?? err;
    });
    if (this.failed) throw this.failed;
    if (this.made !== this.count) throw new Error(`${this.made} / ${this.count} frames`);
    const { codec } = this.s;
    const head = codec === 'vp9' ? [ivfHeader(this.s, this.made)] : [];
    return { data: new Blob([...head, ...this.parts]), codec, frames: this.made, by: 'browser' };
  }
  close(): void {
    if (this.encoder.state !== 'closed') this.encoder.close();
  }
}

/** Frames go to FFmpeg in portions; every portion becomes a piece of the stream that starts with a whole picture. */
class FfmpegWriter implements FrameWriter {
  private readonly parts: BlobPart[] = [];
  private waiting: Uint8ClampedArray<ArrayBuffer>[] = [];
  private count = 0;
  private readonly portion: number;
  constructor(
    private readonly s: VideoSettings,
    private readonly signal: AbortSignal,
    private readonly on: FfmpegEvents,
  ) {
    this.portion = Math.max(1, Math.min(Math.round(KEY_SECONDS * s.fps), Math.floor(RAW_BYTES / (s.width * s.height * 4))));
  }
  async add(canvas: HTMLCanvasElement): Promise<void> {
    const { width, height } = this.s;
    this.waiting.push(canvas.getContext('2d')!.getImageData(0, 0, width, height).data as Uint8ClampedArray<ArrayBuffer>);
    if (this.waiting.length >= this.portion) await this.send();
  }
  private async send(): Promise<void> {
    if (!this.waiting.length) return;
    const { codec, width, height, fps, bitrate } = this.s;
    const raw = new Blob(this.waiting);
    const frames = this.waiting.length;
    this.waiting = [];
    const rate = ['-b:v', String(bitrate), '-maxrate', String(bitrate * 2), '-bufsize', String(bitrate * 2)];
    const { alpha } = this.s;
    // Without them in the filter the encoder writes “unknown”, and browsers guess other colours for small pictures.
    const tags = 'setparams=color_primaries=bt709:color_trc=bt709';
    const how =
      codec === 'h264'
        ? ['-c:v', 'libx264', '-preset', 'veryfast', '-bf', '0', ...rate, '-f', 'h264']
        : ['-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '7', '-lag-in-frames', '0', '-auto-alt-ref', '0', ...rate, '-f', alpha ? 'webm' : 'ivf'];
    const [{ data }] = await runFfmpeg(
      {
        inputs: [],
        inPlace: [{ name: 'raw', data: raw }],
        args: [
          ...['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width}x${height}`, '-framerate', fpsParts(fps).join('/'), '-i', '/media/raw'],
          ...['-vf', `scale=out_color_matrix=bt709:out_range=tv,format=${alpha ? 'yuva420p' : 'yuv420p'},${tags}`, '-colorspace', 'bt709', '-color_range', 'tv'],
          ...['-color_primaries', 'bt709', '-color_trc', 'bt709', '-g', String(frames), ...how, 'part'],
        ],
        output: 'part',
      },
      this.signal,
      // Its own progress would jump from 0 to 100 for every portion.
      { progress: (stage, value) => stage !== 'work' && this.on.progress?.(stage, value) },
    );
    if (codec === 'h264' || alpha) this.parts.push(data);
    else this.parts.push(...renumberIvf(data, this.count));
    this.count += frames;
  }
  async finish(): Promise<VideoStream> {
    await this.send();
    const { codec, alpha } = this.s;
    if (alpha) return { data: new Blob(), pieces: this.parts.map((x) => new Blob([x])), codec, frames: this.count, by: 'ffmpeg' };
    const head = codec === 'vp9' ? [ivfHeader(this.s, this.count)] : [];
    return { data: new Blob([...head, ...this.parts]), codec, frames: this.count, by: 'ffmpeg' };
  }
  close(): void {
    this.waiting = [];
  }
}

const IVF_HEAD = 32;
const IVF_FRAME = 12;

function ivfHeader({ width, height, fps }: VideoSettings, frames: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(IVF_HEAD);
  const v = new DataView(out.buffer);
  const [rate, scale] = fpsParts(fps);
  out.set(new TextEncoder().encode('DKIF'));
  v.setUint16(6, IVF_HEAD, true);
  out.set(new TextEncoder().encode('VP90'), 8);
  v.setUint16(12, width, true);
  v.setUint16(14, height, true);
  v.setUint32(16, rate, true);
  v.setUint32(20, scale, true);
  v.setUint32(24, frames, true);
  return out;
}

function ivfFrameHeader(bytes: number, index: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(IVF_FRAME);
  const v = new DataView(out.buffer);
  v.setUint32(0, bytes, true);
  v.setUint32(4, index, true);
  return out;
}

/** The frames of a stream of its own, counted on from `first`. */
function renumberIvf(data: Uint8Array<ArrayBuffer>, first: number): Uint8Array<ArrayBuffer>[] {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const out: Uint8Array<ArrayBuffer>[] = [];
  for (let at = IVF_HEAD, i = first; at + IVF_FRAME <= data.length; i++) {
    const size = v.getUint32(at, true);
    out.push(ivfFrameHeader(size, i), data.subarray(at + IVF_FRAME, at + IVF_FRAME + size));
    at += IVF_FRAME + size;
  }
  return out;
}

export async function openWriter(s: VideoSettings, signal: AbortSignal, on: FfmpegEvents, avoidBrowser = false): Promise<FrameWriter> {
  if (signal.aborted) throw new Cancelled();
  const config = avoidBrowser || s.alpha ? null : await browserConfig(s);
  return config ? new BrowserWriter(s, config) : new FfmpegWriter(s, signal, on);
}
