import { runTask, type TaskRequest } from './job';
import type { Reply } from './pool';

interface Scope {
  onmessage: ((ev: MessageEvent<TaskRequest & { id: number }>) => void) | null;
  postMessage: (msg: Reply, transfer?: Transferable[]) => void;
}
const scope = self as unknown as Scope;

scope.onmessage = ({ data }) => {
  try {
    const { answer, transfer } = runTask(data, (part) => scope.postMessage({ id: data.id, part }));
    scope.postMessage({ id: data.id, answer }, transfer);
  } catch (err) {
    scope.postMessage({ id: data.id, error: err instanceof Error ? err.message : String(err) });
  }
};
