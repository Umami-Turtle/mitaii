/**
 * Requests to the model wait their turn here: a few at a time, the line on screen first, and the
 * oldest precomputed work dropped when playback outruns the model (after a seek, say), so a
 * backlog never turns into a bill for lines nobody will watch.
 */
export class Skipped extends Error {
  constructor() {
    super('skipped: the queue was full');
    this.name = 'Skipped';
  }
}

interface Job {
  run: () => Promise<unknown>;
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
  urgent: boolean;
}

export class Queue {
  private waiting: Job[] = [];
  private running = 0;

  constructor(
    readonly concurrency = 2,
    readonly maxWaiting = 16,
  ) {}

  /** Jobs not started yet. */
  get pending(): number {
    return this.waiting.length;
  }

  /** Run `task` when a slot is free. Urgent work goes before precomputed work. */
  run<T>(task: () => Promise<T>, urgent = false): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const job: Job = { run: task, resolve: resolve as (v: unknown) => void, reject, urgent };
      if (urgent) {
        const firstLater = this.waiting.findIndex((j) => !j.urgent);
        this.waiting.splice(firstLater < 0 ? this.waiting.length : firstLater, 0, job);
      } else {
        this.waiting.push(job);
      }
      while (this.waiting.length > this.maxWaiting) {
        // Drop the oldest precomputed job; urgent ones are only dropped if nothing else is left.
        const oldest = this.waiting.findIndex((j) => !j.urgent);
        const [dropped] = this.waiting.splice(oldest < 0 ? 0 : oldest, 1);
        dropped!.reject(new Skipped());
      }
      this.next();
    });
  }

  private next(): void {
    while (this.running < this.concurrency && this.waiting.length) {
      const job = this.waiting.shift()!;
      this.running++;
      job
        .run()
        .then(job.resolve, job.reject)
        .finally(() => {
          this.running--;
          this.next();
        });
    }
  }
}
