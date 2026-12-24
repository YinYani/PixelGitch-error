import { runJob, type JobEvent, type JobRequest } from './job';

export interface Job {
  cancel: () => void;
}

/** Runs a job in its own worker, or cooperatively on the main thread without one. */
export function startJob(request: JobRequest, onEvent: (e: JobEvent) => void): Job {
  let cancelled = false;
  let worker: Worker | null = null;
  const fail = (message: string) => !cancelled && onEvent({ type: 'error', message });

  const fallback = () => {
    void runJob(request, async (e) => {
      if (cancelled) throw new Error('cancelled');
      onEvent(e);
      await new Promise((r) => setTimeout(r, 0));
    }).catch((err: unknown) => fail(err instanceof Error ? err.message : String(err)));
  };

  if (typeof Worker === 'undefined') fallback();
  else {
    try {
      worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (ev: MessageEvent<JobEvent>) => {
        if (cancelled) return;
        onEvent(ev.data);
        if (ev.data.type === 'done' || ev.data.type === 'gif' || ev.data.type === 'error') worker?.terminate();
      };
      worker.onerror = (ev) => {
        worker?.terminate();
        fail(ev.message || 'Render worker failed');
      };
      worker.postMessage(request);
    } catch {
      fallback();
    }
  }
  return {
    cancel: () => {
      cancelled = true;
      worker?.terminate();
    },
  };
}
