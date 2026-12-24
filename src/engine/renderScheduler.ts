/**
 * Latest-wins job queue: while a (worker) render is running, newer requests
 * replace any waiting request and superseded callers receive `null`, so rapid
 * slider drags never build a backlog and stale frames are never painted.
 */
export class LatestWinsQueue<P, R> {
  private pending: { payload: P; resolve: (r: R | null) => void; reject: (e: unknown) => void } | null = null;
  private running = false;

  constructor(private readonly run: (payload: P) => Promise<R>) {}

  submit(payload: P): Promise<R | null> {
    return new Promise<R | null>((resolve, reject) => {
      if (this.pending) {
        const old = this.pending;
        old.resolve(null);
      }
      this.pending = { payload, resolve, reject };
      if (!this.running) void this.pump();
    });
  }

  private async pump(): Promise<void> {
    this.running = true;
    try {
      while (this.pending) {
        const job = this.pending;
        this.pending = null;
        try {
          const result = await this.run(job.payload);
          job.resolve(result);
        } catch (err) {
          job.reject(err);
        }
      }
    } finally {
      this.running = false;
      // Handle a submission that raced with going idle.
      if (this.pending) void this.pump();
    }
  }
}
