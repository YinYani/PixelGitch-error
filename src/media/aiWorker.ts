import type { Img } from '../effects/types';
import { NET_SCALE, placeTile, tileInput, tilesFor } from './aiTiles';
import { resample, withPixels } from './resample';

export interface AiRequest {
  /** null = the network sent before. */
  model: ArrayBuffer | null;
  img: Img;
  scale: 1 | 2 | 4;
  gpu: boolean;
}
export type AiReply =
  | { type: 'progress'; value: number }
  | { type: 'done'; img: Img; engine: 'webgpu' | 'wasm'; /** Time of one picture without the start. */ ms: number }
  | { type: 'error'; message: string };

const scope = self as unknown as {
  onmessage: ((ev: MessageEvent<AiRequest>) => void) | null;
  postMessage: (msg: AiReply, transfer?: Transferable[]) => void;
};

async function open(model: ArrayBuffer, gpu: boolean) {
  if (gpu) {
    try {
      const ort = await import('onnxruntime-web/webgpu');
      ort.env.wasm.numThreads = 1;
      return {
        ort,
        session: await ort.InferenceSession.create(model.slice(0), { executionProviders: ['webgpu'] }),
        engine: 'webgpu' as const,
      };
    } catch {
      // No usable graphics card: the processor does the same, only slower.
    }
  }
  const ort = await import('onnxruntime-web/wasm');
  ort.env.wasm.numThreads = 1;
  return { ort, session: await ort.InferenceSession.create(model, { executionProviders: ['wasm'] }), engine: 'wasm' as const };
}

let opened: ReturnType<typeof open> | null = null;

scope.onmessage = async ({ data: { model, img, scale, gpu } }) => {
  try {
    const { ort, session, engine } = await (opened ??= open(model!, gpu));
    const width = img.width * scale;
    const height = img.height * scale;
    const out: Img = { width, height, data: new Uint8ClampedArray(width * height * 4), colorSpace: img.colorSpace };
    // The network knows nothing about transparency; it is resized separately.
    const mask = resample(
      withPixels(
        img,
        img.data.map((v, i) => (i % 4 === 3 ? v : 255)),
      ),
      width,
      height,
    );
    for (let i = 3; i < out.data.length; i += 4) out.data[i] = mask.data[i];
    const tiles = tilesFor(img.width, img.height);
    const times: number[] = [];
    let since = performance.now();
    for (const [n, tile] of tiles.entries()) {
      const { data, side } = tileInput(img, tile);
      const input = new ort.Tensor('float32', data, [1, 3, side, side]);
      const result = (await session.run({ input })).output;
      const net = (await result.getData()) as Float32Array;
      if (net.length !== 3 * (side * NET_SCALE) ** 2) throw new Error('ai');
      placeTile(out, net, side, tile, scale);
      result.dispose();
      input.dispose();
      times.push(performance.now() - since);
      since = performance.now();
      scope.postMessage({ type: 'progress', value: (n + 1) / tiles.length });
    }
    // The first tile also prepares the graphics card.
    const steady = times.length > 1 ? times.slice(1) : times;
    const ms = (steady.reduce((a, b) => a + b, 0) / steady.length) * tiles.length;
    scope.postMessage({ type: 'done', img: out, engine, ms }, [out.data.buffer as ArrayBuffer]);
  } catch (err) {
    scope.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};
