import type { Img } from '../effects/types';
import { runChain, type Chain } from '../video/chain';
import { decodeGif } from './decode';
import { encodeFrame, frameColors, GIF_TRAILER, gifHeader, type GifOptions, type RGB } from './encode';
import type { Layer } from './layers';
import { checkLayer, LayerCache, renderFrame, type LayerCheck } from './render';

interface Moment {
  base: Img;
  layers: Layer[];
  seed: number;
  /** Loop time, 0..1. */
  t: number;
}

/** Work small enough to be shared between several workers. */
export interface Tasks {
  /** `key` names the base picture; with it the layers are kept for the next time. */
  frame: { ask: Moment & { key?: string }; answer: Img };
  check: { ask: { base: Img; layer: Layer; seed: number }; answer: LayerCheck | null };
  colors: { ask: Moment & { matte: GifOptions['matte'] }; answer: ReturnType<typeof frameColors> };
  /** Effects of a video layer, one after another. */
  chain: { ask: Chain; answer: { img: Img; broken: [string, string][] } };
  gif: {
    ask: Moment & { options: Pick<GifOptions, 'quality' | 'matte'>; delay: number; palette: RGB[] | null };
    /** `broken`: layers that could not be drawn, uid → reason. */
    answer: { bytes: Uint8Array<ArrayBuffer>; hash: number; broken: [string, string][] };
  };
}
export type TaskKind = keyof Tasks;
export type TaskRequest = { [K in TaskKind]: { kind: K; ask: Tasks[K]['ask'] } }[TaskKind];

const cache = new LayerCache(48 * 1024 * 1024);

/** Reads the frame back and sums up what is really in it. */
function verify(frame: Uint8Array, width: number, height: number): number {
  const head = gifHeader(width, height, { loop: false, loopCount: 0 });
  const file = new Uint8Array(head.length + frame.length + 1);
  file.set(head);
  file.set(frame, head.length);
  file.set(GIF_TRAILER, head.length + frame.length);
  const { frames } = decodeGif(file);
  if (frames.length !== 1) throw new Error('a frame could not be read back');
  let hash = 2166136261;
  for (const v of frames[0].data) hash = Math.imul(hash ^ v, 16777619);
  return hash >>> 0;
}

/** `part` hears how much of the task is done, 0..1. */
export function runTask(req: TaskRequest, part?: (share: number) => void): { answer: Tasks[TaskKind]['answer']; transfer: Transferable[] } {
  if (req.kind === 'check') {
    const { base, layer, seed } = req.ask;
    return { answer: checkLayer(base, layer, seed), transfer: [] };
  }
  if (req.kind === 'chain') {
    const done = runChain(req.ask);
    return { answer: done, transfer: [done.img.data.buffer as ArrayBuffer] };
  }
  const { base, layers, seed, t } = req.ask;
  const key = req.kind === 'frame' ? req.ask.key : undefined;
  const broken: [string, string][] = [];
  const img = renderFrame(base, layers, t, seed, {
    kept: key === undefined ? undefined : { cache, base: key },
    onLayer: part,
    onBroken: (l, reason) => broken.push([l.uid, reason]),
  });
  if (req.kind === 'frame') return { answer: img, transfer: [img.data.buffer as ArrayBuffer] };
  if (req.kind === 'colors') {
    const found = frameColors(img, req.ask.matte);
    return { answer: found, transfer: [found.count.buffer, found.sums.buffer] };
  }
  const bytes = encodeFrame(img, req.ask.options, req.ask.delay, req.ask.palette);
  return { answer: { bytes, hash: verify(bytes, img.width, img.height), broken }, transfer: [bytes.buffer] };
}
