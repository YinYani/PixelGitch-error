import { runJob, type JobEvent, type JobRequest } from './job';

/** One job per worker: cancelling is simply terminating it. */
interface Scope {
  onmessage: ((ev: MessageEvent<JobRequest>) => void) | null;
  postMessage: (msg: JobEvent, transfer?: Transferable[]) => void;
}
const scope = self as unknown as Scope;

scope.onmessage = (ev) => {
  void runJob(ev.data, (e) => {
    const transfer = e.type === 'frame' ? [e.img.data.buffer as ArrayBuffer] : e.type === 'gif' ? [e.bytes.buffer] : [];
    scope.postMessage(e, transfer);
  }).catch((err: unknown) => {
    scope.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  });
};
