/**
 * W59: the volumes being read from their pictures in the background, one at a time, for the whole
 * manga page: the library starts them when pages are read as they are imported (opt-in per import)
 * or when a volume's language changed, the reading screen when the learner asks; either screen
 * shows the progress and can pause. A job is stored after every page (reading.ts), so one left
 * running when the page closed goes on the next time the manga page opens, where it stopped.
 */
import type { MangaVolume, ReadJob, ReadJobMode } from './library.ts';
import { ocrAvailability, runVolumeJob } from './reading.ts';
import { getJob, getVolume, listJobs, putJob } from './store.ts';
import type { MangaPageText } from './types.ts';

export type JobEvent = { type: 'job'; job: ReadJob } | { type: 'page'; volume: string; index: number; text: MangaPageText };

export interface JobDeps {
  getVolume(id: string): Promise<MangaVolume | undefined>;
  ready(lang: string): Promise<boolean>;
  run: typeof runVolumeJob;
  getJob(volume: string): Promise<ReadJob | undefined>;
  putJob(job: ReadJob): Promise<void>;
  listJobs(): Promise<ReadJob[]>;
}

const DEFAULT_DEPS: JobDeps = {
  getVolume,
  ready: async (lang) => (await ocrAvailability(lang)).kind === 'ready',
  run: runVolumeJob,
  getJob,
  putJob,
  listJobs,
};

export class VolumeJobs {
  private readonly deps: JobDeps;
  private readonly waiting: { volume: string; mode?: ReadJobMode }[] = [];
  private current: { volume: string; controller: AbortController } | undefined;
  private readonly listeners = new Set<(event: JobEvent) => void>();
  private loop: Promise<void> | undefined;

  constructor(deps: Partial<JobDeps> = {}) {
    this.deps = { ...DEFAULT_DEPS, ...deps };
  }

  /** Called with every job change and every page read. Returns the unsubscribe. */
  subscribe(listener: (event: JobEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** The volume being read now, if any. */
  get running(): string | undefined {
    return this.current?.volume;
  }

  /** Whether a volume is being read or waits its turn. */
  has(volume: string): boolean {
    return (this.current?.volume === volume && !this.current.controller.signal.aborted) || this.waiting.some((w) => w.volume === volume);
  }

  /** Reads a volume (after those already waiting); `mode` starts a new job of that kind. */
  start(volume: string, mode?: ReadJobMode): Promise<void> {
    if (!this.has(volume)) this.waiting.push({ volume, ...(mode && { mode }) });
    return (this.loop ??= this.drain().finally(() => (this.loop = undefined)));
  }

  /** Stops reading a volume; its job stays, paused, to go on later. */
  async pause(volume: string): Promise<void> {
    const i = this.waiting.findIndex((w) => w.volume === volume);
    if (i >= 0) {
      this.waiting.splice(i, 1);
      const job = await this.deps.getJob(volume);
      if (job && job.state === 'running') {
        const paused: ReadJob = { ...job, state: 'paused', at: Date.now() };
        await this.deps.putJob(paused);
        this.emit({ type: 'job', job: paused });
      }
    }
    if (this.current?.volume === volume) this.current.controller.abort();
  }

  /** The jobs left running when the page closed go on (when their language can be read now). */
  async resumeStored(): Promise<void> {
    const jobs = (await this.deps.listJobs()).filter((j) => j.state === 'running').sort((a, b) => a.at - b.at);
    for (const job of jobs) void this.start(job.volume);
  }

  private emit(event: JobEvent): void {
    for (const l of this.listeners) l(event);
  }

  private async drain(): Promise<void> {
    for (let next = this.waiting.shift(); next; next = this.waiting.shift()) {
      // the volume counts as being read from now on (a second start while it loads is not queued)
      const controller = new AbortController();
      this.current = { volume: next.volume, controller };
      try {
        const volume = await this.deps.getVolume(next.volume);
        if (!volume || volume.missing || controller.signal.aborted) continue;
        if (!(await this.deps.ready(volume.lang))) {
          // the models are not downloaded (or not for this language): the job waits, paused
          const job = await this.deps.getJob(volume.id);
          if (job && job.state === 'running') {
            const paused: ReadJob = { ...job, state: 'paused', at: Date.now() };
            await this.deps.putJob(paused);
            this.emit({ type: 'job', job: paused });
          }
          continue;
        }
        await this.deps.run(volume, {
          signal: controller.signal,
          ...(next.mode && { mode: next.mode }),
          onJob: (job) => this.emit({ type: 'job', job }),
          onPage: (_, index, text) => this.emit({ type: 'page', volume: volume.id, index, text }),
        });
      } catch (error) {
        console.error('[mitaii] reading a volume', error);
      } finally {
        this.current = undefined;
      }
    }
  }
}

/** The manga page's one queue of volumes being read. */
export const volumeJobs = new VolumeJobs();
