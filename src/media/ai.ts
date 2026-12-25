import type { Img } from '../effects/types';
import type { TextKey } from '../i18n';
import type { AiReply, AiRequest } from './aiWorker';
import { MAX_OUTPUT_PIXELS } from './enhance';
import { Cancelled } from './ffmpeg';

/**
 * Neural networks, separate from the ordinary algorithms. To add one, put its
 * file into public/models and describe it here: 3 colour planes in, 4× out.
 */
interface AiModel {
  id: string;
  label: TextKey;
  about: TextKey;
  file: string;
  bytes: number;
  licence: string;
}

export const AI_MODELS: AiModel[] = [
  {
    id: 'super',
    label: 'AI Super Resolution',
    about: 'Draws the missing detail when a picture is enlarged.',
    file: 'super-resolution-x4.onnx',
    bytes: 4_866_371,
    licence: 'Real-ESRGAN, BSD-3-Clause',
  },
  {
    id: 'restore',
    label: 'AI Restoration',
    about: 'Removes strong noise and traces of compression.',
    file: 'restoration-x4.onnx',
    bytes: 4_866_371,
    licence: 'Real-ESRGAN, BSD-3-Clause',
  },
];

const loaded = new Map<string, ArrayBuffer>();

async function fetchModel(model: AiModel, signal: AbortSignal, progress: (v: number) => void): Promise<ArrayBuffer> {
  const known = loaded.get(model.id);
  if (known) return known;
  const res = await fetch(`${import.meta.env.BASE_URL}models/${model.file}`, { signal });
  if (!res.ok || !res.body) throw new Error('ai-load');
  const parts: BlobPart[] = [];
  let got = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    progress(Math.min(1, (got += value.length) / model.bytes));
  }
  if (got !== model.bytes) throw new Error('ai-load');
  const data = await new Blob(parts).arrayBuffer();
  loaded.set(model.id, data);
  return data;
}

export interface Net {
  /** One picture at a time; the others wait. */
  run: (img: Img, scale: 1 | 2 | 4, progress?: (v: number) => void) => Promise<{ img: Img; engine: string; ms: number }>;
  close: () => void;
}

/** Loads a network once for any number of pictures. */
export async function openAi(id: string, signal: AbortSignal, download: (v: number) => void): Promise<Net> {
  const model = AI_MODELS.find((m) => m.id === id);
  if (!model) throw new Error('ai-load');
  const data = await fetchModel(model, signal, download).catch((err) => {
    throw signal.aborted ? new Cancelled() : err;
  });
  if (signal.aborted) throw new Cancelled();
  const worker = new Worker(new URL('./aiWorker.ts', import.meta.url), { type: 'module' });
  let fail: ((err: Error) => void) | null = null;
  let sent = false;
  let ended: Error | null = null;
  const end = (reason: Error) => {
    if (ended) return;
    ended = reason;
    worker.terminate();
    signal.removeEventListener('abort', stop);
    fail?.(reason);
  };
  const stop = () => end(new Cancelled());
  signal.addEventListener('abort', stop);
  const one = (img: Img, scale: 1 | 2 | 4, progress?: (v: number) => void) =>
    new Promise<{ img: Img; engine: string; ms: number }>((resolve, reject) => {
      if (ended) return reject(ended);
      fail = reject;
      worker.onmessage = ({ data: msg }: MessageEvent<AiReply>) => {
        if (msg.type === 'progress') progress?.(msg.value);
        else if (msg.type === 'done') {
          fail = null;
          resolve(msg);
        } else end(new Error(msg.message));
      };
      worker.onerror = (ev) => end(new Error(ev.message || 'ai'));
      const request: AiRequest = { model: sent ? null : data, img, scale, gpu: 'gpu' in navigator };
      sent = true;
      worker.postMessage(request);
    });
  let last: Promise<unknown> = Promise.resolve();
  return {
    run: (img, scale, progress) => {
      if (img.width * img.height * scale * scale > MAX_OUTPUT_PIXELS) return Promise.reject(new Error('memory'));
      const mine = last.then(() => one(img, scale, progress));
      last = mine.catch(() => {});
      return mine;
    },
    close: () => end(new Cancelled()),
  };
}

/** One picture. */
export async function runAi(
  id: string,
  img: Img,
  scale: 1 | 2 | 4,
  signal: AbortSignal,
  on: (stage: 'download' | 'work', value: number) => void,
): Promise<{ img: Img; engine: string; ms: number }> {
  const net = await openAi(id, signal, (v) => on('download', v));
  try {
    on('work', 0);
    return await net.run(img, scale, (v) => on('work', v));
  } finally {
    net.close();
  }
}
