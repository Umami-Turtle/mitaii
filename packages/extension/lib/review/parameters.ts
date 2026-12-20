/**
 * SRS-02: the learner's own FSRS parameters, one set per language, under
 * `storage.local.srsParameters`. Fitting runs in a worker on a page (optimise.worker.ts) with the
 * optimiser's own WebAssembly module; the background compares the planned workload and keeps the
 * result. Using them is one switch: "back to the default curve" keeps the fit so it can be taken
 * up again, and stops the monthly re-fit until the learner asks for one.
 */
import type { FitEvaluation } from '@mitaii/engine/optimise';
import { browser } from 'wxt/browser';

export const PARAMETERS_KEY = 'srsParameters';
/** Re-fitted this long after the last fit, when the review page is opened. */
export const REFIT_DAYS = 30;
/** Reviews FSRS's optimiser learns from before a fit is offered (the Rust `MIN_REVIEWS`). */
export const MIN_REVIEWS = 400;

/** The planned reviews a day under each curve, over the same days and cards. */
export interface WorkloadComparison {
  /** Average reviews a day planned with the default curve. */
  before: number;
  /** With the learner's own curve. */
  after: number;
  days: number;
  /** The target retention both were planned for. */
  retention: number;
}

export interface LanguageParameters {
  /** True while reviews are planned with `parameters`; false: the default curve. */
  active: boolean;
  parameters: number[];
  /** When they were fitted. */
  at: number;
  /** Reviews and cards the fit learnt from. */
  reviews: number;
  cards: number;
  before?: FitEvaluation | null;
  after?: FitEvaluation | null;
  workload?: WorkloadComparison;
  /** Fitted by itself (the monthly re-fit) rather than at the learner's request. */
  auto?: boolean;
  /** The learner went back to the defaults: no re-fit until asked. */
  declined?: boolean;
  /** Set when an automatic fit was made and the learner has not seen the note about it yet. */
  unseen?: boolean;
  /** The last fit that found nothing better (the parameters and comparison above stay those of `at`). */
  checked?: number;
}

export type ParameterStore = Record<string, LanguageParameters>;

export async function loadParameters(): Promise<ParameterStore> {
  try {
    const stored = (await browser.storage.local.get(PARAMETERS_KEY))[PARAMETERS_KEY] as ParameterStore | undefined;
    return stored && typeof stored === 'object' ? stored : {};
  } catch {
    return {};
  }
}

export async function parametersFor(lang: string): Promise<number[]> {
  const entry = (await loadParameters())[lang];
  return entry?.active && Array.isArray(entry.parameters) && entry.parameters.length ? entry.parameters : [];
}

export async function saveParameters(lang: string, entry: LanguageParameters | undefined): Promise<ParameterStore> {
  const store = await loadParameters();
  if (entry) store[lang] = entry;
  else delete store[lang];
  await browser.storage.local.set({ [PARAMETERS_KEY]: store });
  return store;
}

/** Whether the page should fit again by itself: enough new reviews, a month since, not declined. */
export function wantsRefit(entry: LanguageParameters | undefined, reviews: number, now: number): boolean {
  if (reviews < MIN_REVIEWS) return false;
  if (!entry) return true;
  if (entry.declined) return false;
  return now - Math.max(entry.at, entry.checked ?? 0) >= REFIT_DAYS * 86_400_000;
}
