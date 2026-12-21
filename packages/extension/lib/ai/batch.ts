/**
 * W58 (AI-14): preparing a whole video (or chapter) ahead, at the learner's request. The work is cut
 * into jobs of a few dozen lines, each an ordinary `ai:senses`, `ai:translateLines` or `ai:literal`
 * request marked `batch` (the background then asks about twice as many lines per request as while
 * watching, so instructions and context are paid for less often). Before anything runs, `ai:estimate`
 * works out the requests, tokens and money for the chosen model; lines already answered are left out.
 * Jobs run one after another, so live lookups still go first; Stop lets the job in progress finish
 * (its answers are kept) and sends nothing more. Answers land in the background's cache, so lookups
 * while watching are instant.
 *
 * Spoiler rule: each job carries the lines up to its own last line and a few before its first, never
 * later ones.
 */
import type { AiLine, AiUnavailable, BatchJob, EstimateRequest, EstimateResponse, LiteralResponse, SensesResponse, SenseTarget, TranslateLinesResponse } from './types.ts';

/** Lines per job: about two requests, so progress moves and Stop is quick. */
export const JOB_LINES = 16;
/** Lines of context before a job's first line. */
const CONTEXT = 4;

export interface BatchInput {
  lang: string;
  /** Every line's text, in order. */
  texts: string[];
  /** Words to choose meanings for, per job (from the dictionary); absent: no meanings asked. */
  senses?: (indexes: number[]) => Promise<SenseTarget[]>;
  /** Lines translated by the AI service (no translation track): the video's title. */
  translate?: { title: string };
  /** Literal translations: the official translation of a line, if any. */
  literal?: { official: (index: number) => string | undefined };
  learnerLang?: string;
}

const context = (texts: string[], first: number, last: number): AiLine[] => {
  const lines: AiLine[] = [];
  for (let i = Math.max(0, first - CONTEXT); i <= last; i++) if (texts[i] !== undefined) lines.push({ index: i, text: texts[i]!.replace(/\n/g, ' ') });
  return lines;
};

/** The lines a job prepares. */
export function jobLines(job: BatchJob): number {
  if (job.type === 'ai:senses') return job.targets.length;
  if (job.type === 'ai:translateLines') return job.targets.length;
  return job.targets.length;
}

/** The jobs for a whole video, in the order of its lines. */
export async function buildJobs(input: BatchInput, size = JOB_LINES): Promise<BatchJob[]> {
  const jobs: BatchJob[] = [];
  const learner = input.learnerLang ? { learnerLang: input.learnerLang } : {};
  for (let first = 0; first < input.texts.length; first += size) {
    const last = Math.min(input.texts.length, first + size) - 1;
    const indexes: number[] = [];
    for (let i = first; i <= last; i++) if (input.texts[i]?.trim()) indexes.push(i);
    if (!indexes.length) continue;
    const lines = context(input.texts, first, last);
    if (input.senses) {
      const targets = (await input.senses(indexes)).filter((t) => t.words.length);
      if (targets.length) jobs.push({ type: 'ai:senses', lang: input.lang, lines: context(input.texts, Math.min(...targets.map((t) => t.line)), Math.max(...targets.map((t) => t.line))), targets, batch: true, ...learner });
    }
    if (input.translate) jobs.push({ type: 'ai:translateLines', lang: input.lang, lines, targets: indexes, title: input.translate.title, batch: true, ...learner });
    if (input.literal) {
      const official = input.literal.official;
      jobs.push({ type: 'ai:literal', lang: input.lang, lines, targets: indexes.map((line) => ({ line, ...(official(line) && { official: official(line) }) })), batch: true, ...learner });
    }
  }
  return jobs;
}

export interface BatchDeps {
  estimate(request: EstimateRequest): Promise<EstimateResponse>;
  run(job: BatchJob): Promise<SensesResponse | TranslateLinesResponse | LiteralResponse>;
}

export type BatchOutcome = { outcome: 'done'; lines: number } | { outcome: 'stopped'; lines: number } | { outcome: 'failed'; lines: number; reason: AiUnavailable };

/** Whether an answer means "go on": everything asked came back, or some lines were left for later. */
function failure(answer: SensesResponse | TranslateLinesResponse | LiteralResponse): AiUnavailable | 'retry' | undefined {
  if (answer.state !== 'ok') return answer;
  // A line dropped from a full queue (live lookups went first) is asked once more.
  if ('lines' in answer && answer.lines.some((l) => 'missing' in l && l.missing === 'skipped')) return 'retry';
  return undefined;
}

export class BatchRun {
  private stopped = false;
  private running = false;

  constructor(
    readonly jobs: BatchJob[],
    private readonly deps: BatchDeps,
  ) {}

  /** Lines the jobs cover (some may be answered already). */
  get total(): number {
    return this.jobs.reduce((n, j) => n + jobLines(j), 0);
  }

  get isRunning(): boolean {
    return this.running;
  }

  estimate(): Promise<EstimateResponse> {
    return this.deps.estimate({ type: 'ai:estimate', jobs: this.jobs });
  }

  /** Send nothing more; the job in progress finishes and its answers are kept. */
  stop(): void {
    this.stopped = true;
  }

  /** Run every job in turn; `onProgress` gets the lines done so far. */
  async run(onProgress: (done: number, total: number) => void = () => {}): Promise<BatchOutcome> {
    this.running = true;
    let done = 0;
    try {
      onProgress(0, this.total);
      for (const job of this.jobs) {
        if (this.stopped) return { outcome: 'stopped', lines: done };
        let answer = await this.deps.run(job).catch((e: unknown): AiUnavailable => ({ state: 'error', error: e instanceof Error ? e.message : String(e) }));
        let problem = failure(answer);
        // One more try for a passing problem (a full queue, the service busy for a moment).
        if (problem === 'retry' || (problem && problem.state === 'error')) {
          if (this.stopped) return { outcome: 'stopped', lines: done };
          answer = await this.deps.run(job).catch((e: unknown): AiUnavailable => ({ state: 'error', error: e instanceof Error ? e.message : String(e) }));
          problem = failure(answer);
        }
        if (problem && problem !== 'retry') return { outcome: 'failed', lines: done, reason: problem };
        done += jobLines(job);
        onProgress(done, this.total);
      }
      return { outcome: this.stopped ? 'stopped' : 'done', lines: done };
    } finally {
      this.running = false;
    }
  }
}
