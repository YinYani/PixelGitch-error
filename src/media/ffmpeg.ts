import type { FFFSType, FFmpeg } from '@ffmpeg/ffmpeg';
import coreUrl from '@ffmpeg/core?url';
import wasmUrl from '@ffmpeg/core/wasm?url';

/**
 * FFmpeg in its own worker. Nothing of it is downloaded until the first
 * operation. Cancelling ends the worker, which also frees all its memory.
 */

const CORE_BYTES = 34_716_119;
/** Files go into the 32-bit memory of WebAssembly together with the result. */
const FFMPEG_MAX_INPUT = 1024 ** 3;
const IDLE_MS = 90000;
/** Where files that are read in place appear. */
export const IN_PLACE = '/media';

export type Stage = 'download' | 'start' | 'work';

export interface FfmpegEvents {
  /** value: 0..1, or null when it cannot be known. */
  progress?: (stage: Stage, value: number | null) => void;
  log?: (line: string) => void;
}

/** How long the first load took, shown in Advanced Mode. */
interface LoadTiming {
  downloadMs: number;
  startMs: number;
}
export let lastLoad: LoadTiming | null = null;

let engine: FFmpeg | null = null;
let wasmBlobUrl: string | null = null;
let idle: ReturnType<typeof setTimeout> | undefined;
let chain: Promise<unknown> = Promise.resolve();
let jobs = 0;

export class Cancelled extends Error {}

function shutDown(): void {
  engine?.terminate();
  engine = null;
}

async function download(signal: AbortSignal, on: FfmpegEvents): Promise<string> {
  if (wasmBlobUrl) return wasmBlobUrl;
  const res = await fetch(wasmUrl, { signal });
  if (!res.ok || !res.body) throw new Error('ffmpeg-load');
  const parts: BlobPart[] = [];
  let got = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    // Counted after unpacking, so compared with the real size, not Content-Length.
    on.progress?.('download', Math.min(1, (got += value.length) / CORE_BYTES));
  }
  return (wasmBlobUrl = URL.createObjectURL(new Blob(parts, { type: 'application/wasm' })));
}

async function load(signal: AbortSignal, on: FfmpegEvents): Promise<FFmpeg> {
  if (engine) return engine;
  const t0 = performance.now();
  on.progress?.('download', 0);
  const [{ FFmpeg }, wasm] = await Promise.all([import('@ffmpeg/ffmpeg'), download(signal, on)]);
  const t1 = performance.now();
  on.progress?.('start', null);
  const next = new FFmpeg();
  const stop = () => next.terminate();
  signal.addEventListener('abort', stop);
  try {
    await next.load({ coreURL: new URL(coreUrl, location.href).href, wasmURL: wasm });
  } finally {
    signal.removeEventListener('abort', stop);
  }
  lastLoad = { downloadMs: t1 - t0, startMs: performance.now() - t1 };
  return (engine = next);
}

interface FfmpegJob {
  inputs: { name: string; data: Blob }[];
  /** Files read from the disk piece by piece, however big; FFmpeg sees them as /media/name. */
  inPlace?: { name: string; data: Blob }[];
  /** `sound` gives FFmpeg's own words about the sound of a file, or null when it has none. */
  args: string[] | ((sound: (name: string) => Promise<string | null>) => Promise<string[]>);
  /** Exact name, or a name with %05d for a numbered series. */
  output: string;
}

export interface OutputFile {
  name: string;
  data: Uint8Array<ArrayBuffer>;
}

async function perform(job: FfmpegJob, signal: AbortSignal, on: FfmpegEvents): Promise<OutputFile[]> {
  clearTimeout(idle);
  const check = () => {
    if (signal.aborted) throw new Cancelled();
  };
  check();
  const total = job.inputs.reduce((n, f) => n + f.data.size, 0);
  if (total > FFMPEG_MAX_INPUT) throw new Error('memory');
  const ff = await load(signal, on);
  check();
  const lines: string[] = [];
  const onLog = ({ message }: { message: string }) => {
    lines.push(message);
    if (lines.length > 400) lines.shift();
    on.log?.(message);
  };
  const onProgress = ({ progress }: { progress: number }) => on.progress?.('work', progress >= 0 && progress <= 1 ? progress : null);
  const stop = () => shutDown();
  signal.addEventListener('abort', stop);
  ff.on('log', onLog);
  const before = new Set((await ff.listDir('/')).map((f) => f.name));
  let mounted = false;
  try {
    if (job.inPlace?.length) {
      if (!before.has(IN_PLACE.slice(1))) await ff.createDir(IN_PLACE);
      await ff.mount('WORKERFS' as FFFSType, { blobs: job.inPlace }, IN_PLACE);
      mounted = true;
    }
    for (const f of job.inputs) await ff.writeFile(f.name, new Uint8Array(await f.data.arrayBuffer()), { transfer: true });
    check();
    const sound = async (name: string) => {
      let found: string | null = null;
      const look = ({ message }: { message: string }) => (found ??= /Stream #.*Audio:/.test(message) ? message : null);
      ff.on('log', look);
      await ff.exec(['-hide_banner', '-i', name]);
      ff.off('log', look);
      return found;
    };
    const args = typeof job.args === 'function' ? await job.args(sound) : job.args;
    on.progress?.('work', 0);
    ff.on('progress', onProgress);
    const code = await ff.exec(['-hide_banner', '-y', ...args]);
    check();
    const [head, tail] = job.output.split('%05d');
    const made = (await ff.listDir('/')).filter((f) => !f.isDir && !before.has(f.name));
    const wanted = made
      .map((f) => f.name)
      .filter((n) => (tail === undefined ? n === job.output : n.startsWith(head) && n.endsWith(tail)))
      .sort();
    if (code !== 0 || !wanted.length)
      throw new Error(
        `ffmpeg: ${
          lines
            .filter((l) => /error|invalid|unknown|unable|not |no such/i.test(l))
            .slice(-3)
            .join(' · ') || `code ${code}`
        }`,
      );
    const out: OutputFile[] = [];
    for (const name of wanted) {
      out.push({ name, data: (await ff.readFile(name)) as Uint8Array<ArrayBuffer> });
      await ff.deleteFile(name);
    }
    if (out.some((f) => !f.data.length)) throw new Error('ffmpeg: empty result');
    return out;
  } catch (err) {
    if (signal.aborted) throw new Cancelled();
    // After a crash the memory of this engine cannot be trusted.
    if (!(err instanceof Error && err.message.startsWith('ffmpeg:'))) shutDown();
    throw err;
  } finally {
    signal.removeEventListener('abort', stop);
    if (engine === ff) {
      ff.off('log', onLog);
      ff.off('progress', onProgress);
      if (mounted) await ff.unmount(IN_PLACE).catch(shutDown);
      for (const f of await ff.listDir('/').catch(() => []))
        if (!f.isDir && !before.has(f.name)) await ff.deleteFile(f.name).catch(() => {});
    }
  }
}

/** Operations run one after another: the engine has a single thread. */
export function runFfmpeg(job: FfmpegJob, signal: AbortSignal, on: FfmpegEvents = {}): Promise<OutputFile[]> {
  jobs++;
  const result = chain
    .then(() => perform(job, signal, on))
    .catch((err) => {
      throw signal.aborted ? new Cancelled() : err;
    });
  chain = result
    .catch(() => {})
    .finally(() => {
      if (--jobs) return;
      clearTimeout(idle);
      idle = setTimeout(shutDown, IDLE_MS);
    });
  return result;
}
