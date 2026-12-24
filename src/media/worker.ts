import { runMediaTask, type MediaTask } from './tasks';

interface Scope {
  onmessage: ((ev: MessageEvent<MediaTask>) => void) | null;
  postMessage: (msg: unknown, transfer?: Transferable[]) => void;
}
const scope = self as unknown as Scope;

scope.onmessage = async ({ data: task }) => {
  try {
    const result = await runMediaTask(task, (value) => scope.postMessage({ type: 'progress', value }));
    const transfer = result instanceof Uint8Array ? [result.buffer] : typeof result === 'object' ? [result.data.buffer as ArrayBuffer] : [];
    scope.postMessage({ type: 'done', result }, transfer);
  } catch (err) {
    scope.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};
