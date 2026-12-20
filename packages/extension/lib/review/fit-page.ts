/**
 * SRS-02, page side: reads the review log from the background, fits in a worker, and hands the
 * result back to be kept. Used by the cards page ("Fit to my reviews") and by the review page, which
 * re-fits by itself once a month when there are enough reviews (`FitInput.wants`).
 */
import type { FittedParameters } from '@mitaii/engine/optimise';
import { browser } from 'wxt/browser';
import { callReviews } from './messages.ts';
import type { FitOutcome } from './fit.ts';
import type { LanguageParameters } from './parameters.ts';

export interface FitRun {
  outcome: FitOutcome;
  entry?: LanguageParameters;
  /** Time the fit itself took in the worker. */
  ms?: number;
}

/** Fits in a worker; rejects when the worker fails. */
export function fitInWorker(job: { histories: unknown[]; current: number[] }): Promise<{ fitted: FittedParameters; ms: number }> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./optimise.worker.ts', import.meta.url), { type: 'module' });
    const done = () => worker.terminate();
    worker.onmessage = (event: MessageEvent<{ fitted?: FittedParameters; ms?: number; error?: string }>) => {
      done();
      if (event.data.fitted) resolve({ fitted: event.data.fitted, ms: event.data.ms ?? 0 });
      else reject(new Error(event.data.error ?? 'the optimiser stopped'));
    };
    worker.onerror = (event) => {
      done();
      reject(new Error(event.message || 'the optimiser could not start'));
    };
    worker.postMessage({ wasm: (browser.runtime.getURL as (path: string) => string)('/optimise.wasm'), ...job });
  });
}

/** Fits the language's parameters now. `auto`: the monthly re-fit, which only runs when wanted. */
export async function runFit(lang: string, auto = false): Promise<FitRun | undefined> {
  const input = await callReviews({ type: 'reviews:fitInput', lang });
  if (auto && !input.wants) return undefined;
  if (input.reviews < input.min) return { outcome: 'notEnough', entry: input.entry };
  const { fitted, ms } = await fitInWorker({ histories: input.histories, current: input.current });
  const saved = await callReviews({ type: 'reviews:fitSave', lang, fitted, auto });
  return { ...saved, ms };
}
