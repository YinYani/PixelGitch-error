import { generateBackground } from '../../engine/background';
import { HYBRID_DEFAULTS, hybridTransform } from '../../engine/hybrid';
import { filmRows } from '../../fractals/film';
import { bestAttempt, type FractalChoice } from '../../fractals/scene';
import type { BackgroundAsk, FractalAsk, GenAsk } from './ask';

/** Draws the frames of fractal and background layers. */

type Task =
  | { kind: 'attempt'; seed: number; fractal: FractalChoice; aspect: number }
  | { kind: 'rows'; body: BackgroundAsk | (FractalAsk & { attempts: number[] }); width: number; height: number; y0: number; y1: number }
  | { kind: 'hybrid'; hybrid: NonNullable<GenAsk['hybrid']>; width: number; height: number; data: Uint8ClampedArray<ArrayBuffer> };
export type GenTask = Task;
export type GenAnswer<K extends Task['kind']> = K extends 'attempt' ? number : Uint8ClampedArray<ArrayBuffer>;
export type GenReply = { answer: number | Uint8ClampedArray<ArrayBuffer> } | { error: string };

function run(task: Task): number | Uint8ClampedArray<ArrayBuffer> {
  if (task.kind === 'attempt') return bestAttempt(task);
  const { width, height } = task;
  if (task.kind === 'hybrid') {
    const { amount, seed, turns } = task.hybrid;
    const anim = { turns, amount: 0.5, freq: 1, scale: 1 };
    const { data } = hybridTransform(task, { ...HYBRID_DEFAULTS }, { h: amount, seed, g: 1, scale: Math.max(width, height) / 1000, anim });
    return data as Uint8ClampedArray<ArrayBuffer>;
  }
  const { body, y0, y1 } = task;
  if (body.kind === 'background')
    return generateBackground(width, height, body.params, body.anim, [y0, y1], body.view).data as Uint8ClampedArray<ArrayBuffer>;
  const { from, to, attempts, view, aspect } = body;
  const scenes = { from: { ...from, attempt: attempts[0] }, to: to && { ...to, attempt: attempts[1] } };
  return filmRows({ ...view, ...scenes }, aspect, width, height, y0, y1, true);
}

const scope = self as unknown as {
  onmessage: ((ev: MessageEvent<Task>) => void) | null;
  postMessage: (msg: GenReply, transfer?: Transferable[]) => void;
};
scope.onmessage = ({ data }) => {
  try {
    const answer = run(data);
    scope.postMessage({ answer }, typeof answer === 'number' ? [] : [answer.buffer]);
  } catch (err) {
    scope.postMessage({ error: err instanceof Error ? err.message : String(err) });
  }
};
