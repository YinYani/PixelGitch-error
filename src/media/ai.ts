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

export async function runAi(
  id: string,
  img: Img,
  scale: 1 | 2 | 4,
  signal: AbortSignal,
  on: (stage: 'download' | 'work', value: number) => void,
): Promise<{ img: Img; engine: string }> {
  const model = AI_MODELS.find((m) => m.id === id);
  if (!model) throw new Error('ai-load');
  if (img.width * img.height * scale * scale > MAX_OUTPUT_PIXELS) throw new Error('memory');
  const data = await fetchModel(model, signal, (v) => on('download', v)).catch((err) => {
    throw signal.aborted ? new Cancelled() : err;
  });
  if (signal.aborted) throw new Cancelled();
  on('work', 0);
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./aiWorker.ts', import.meta.url), { type: 'module' });
    const end = () => {
      worker.terminate();
      signal.removeEventListener('abort', stop);
    };
    const stop = () => {
      end();
      reject(new Cancelled());
    };
    signal.addEventListener('abort', stop);
    worker.onmessage = ({ data: msg }: MessageEvent<AiReply>) => {
      if (msg.type === 'progress') on('work', msg.value);
      else {
        end();
        if (msg.type === 'done') resolve(msg);
        else reject(new Error(msg.message));
      }
    };
    worker.onerror = (ev) => {
      end();
      reject(new Error(ev.message || 'ai'));
    };
    const request: AiRequest = { model: data, img, scale, gpu: 'gpu' in navigator };
    worker.postMessage(request);
  });
}
