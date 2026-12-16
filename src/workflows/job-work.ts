/** What the analysis is doing for each job right now: one step at a time for each, and Chris's newest word stops it. */
export class JobWork {
  private readonly running = new Map<string, AbortController>();

  /** Reserves a job for one step, or returns false when another step has it. */
  start(jobId: string): boolean {
    if (this.running.has(jobId)) return false;
    this.running.set(jobId, new AbortController());
    return true;
  }

  end(jobId: string): void {
    this.running.delete(jobId);
  }

  signal(jobId: string): AbortSignal | undefined {
    return this.running.get(jobId)?.signal;
  }

  stop(jobId: string): void {
    this.running.get(jobId)?.abort();
  }
}
