/**
 * SRS-02: the FSRS optimiser, a WebAssembly module of its own (`crates/mitaii-optimise`) so the
 * engine every page loads stays small. Load it with `initOptimiser` (in a worker: fitting takes a
 * second or more on a large log), then `optimiseParameters`.
 */
import init, * as wasm from '../pkg/optimise/mitaii_optimise.js';
import type { Rating } from './index.ts';

let ready: Promise<unknown> | undefined;

/** Loads the optimiser's WebAssembly module. Safe to call more than once. */
export function initOptimiser(source: string | URL | Request | Response | BufferSource | WebAssembly.Module): Promise<unknown> {
  ready ??= init({ module_or_path: source });
  return ready;
}

/** One card's answers, from its very first one. */
export interface ReviewHistory {
  reviews: { at: number; rating: Rating }[];
}

/** How well parameters predict the learner's answers: lower is better for both. */
export interface FitEvaluation {
  logLoss: number;
  rmse: number;
}

export interface FittedParameters {
  /** The learner's parameters; the ones passed in when nothing better was found. */
  parameters: number[];
  /** Reviews the fit learnt from (answers with an earlier answer of the same card). */
  reviews: number;
  cards: number;
  /** At least `minReviews()` reviews. */
  enough: boolean;
  before?: FitEvaluation | null;
  after?: FitEvaluation | null;
  /** The fitted parameters predict the log better than the ones passed in. */
  better: boolean;
}

/** Fits FSRS's parameters to the learner's review histories; `current` are the ones in use (empty: the defaults). */
export function optimiseParameters(histories: ReviewHistory[], current: number[] = []): FittedParameters {
  return JSON.parse(wasm.optimiseParameters(JSON.stringify(histories), new Float32Array(current))) as FittedParameters;
}

/** Reviews needed before the fit is offered. */
export function minReviews(): number {
  return wasm.minReviews();
}
