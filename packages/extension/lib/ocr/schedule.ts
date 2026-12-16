/**
 * Which band to read next (W38). The recogniser reads one band at a time; while it does, the video
 * goes on and more changes may settle. Never stale work first:
 *
 * - the newest change (the line on screen now) is read first, older ones after it;
 * - a change that was on screen only for a moment (shorter than `minKeep`, e.g. a frame between two
 *   lines) and is already gone is not read at all;
 * - at most `max` reads wait; beyond that the oldest are dropped;
 * - a check of a line read a while ago (recheck) waits behind every new line.
 *
 * Pure apart from the reads it starts: tested without a browser.
 */

export interface ReadJob {
  /** The timeline segment it reads. */
  segment: number;
  /** When the change began, and when the frame read was shown (seconds of video). */
  start: number;
  time: number;
  /** A check of a segment already read (lowest priority). */
  recheck?: boolean;
}

export interface QueueOptions {
  max?: number;
  minKeep?: number;
}

export class ReadQueue<J extends ReadJob> {
  private waiting: J[] = [];
  private running: J | undefined;
  private readonly max: number;
  private readonly minKeep: number;

  constructor(
    private readonly run: (job: J) => Promise<void>,
    /** How long a segment was on screen: undefined while it still is. */
    private readonly lasted: (segment: number) => number | undefined,
    private readonly dropped: (job: J) => void,
    options: QueueOptions = {},
  ) {
    this.max = options.max ?? 4;
    this.minKeep = options.minKeep ?? 0.25;
  }

  get busy(): boolean {
    return this.running !== undefined;
  }

  get size(): number {
    return this.waiting.length + (this.running ? 1 : 0);
  }

  add(job: J): void {
    // One read per segment waits: a new line's read replaces any other; a check waits behind it.
    if (this.waiting.some((j) => j.segment === job.segment)) {
      if (job.recheck) return;
      this.waiting = this.waiting.filter((j) => j.segment !== job.segment);
    }
    this.waiting.push(job);
    while (this.waiting.length > this.max) {
      const oldest = this.waiting.reduce((a, b) => (b.time < a.time ? b : a));
      this.waiting.splice(this.waiting.indexOf(oldest), 1);
      this.dropped(oldest);
    }
    this.next();
  }

  /** Forgets every waiting read (a seek, the end): the one under way finishes. */
  clear(): void {
    for (const j of this.waiting) this.dropped(j);
    this.waiting = [];
  }

  private pick(): J | undefined {
    // Gone after a moment: not worth reading.
    this.waiting = this.waiting.filter((j) => {
      const d = this.lasted(j.segment);
      if (d !== undefined && d < this.minKeep && !j.recheck) {
        this.dropped(j);
        return false;
      }
      return true;
    });
    const lines = this.waiting.filter((j) => !j.recheck);
    const pool = lines.length ? lines : this.waiting;
    if (!pool.length) return undefined;
    const job = pool.reduce((a, b) => (b.time > a.time ? b : a));
    this.waiting.splice(this.waiting.indexOf(job), 1);
    return job;
  }

  private next(): void {
    if (this.running) return;
    const job = this.pick();
    if (!job) return;
    this.running = job;
    void this.run(job)
      .catch(() => undefined)
      .finally(() => {
        this.running = undefined;
        this.next();
      });
  }
}
