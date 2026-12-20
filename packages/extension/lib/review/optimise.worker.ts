/**
 * SRS-02: fits the learner's FSRS parameters off the page's main thread, with the optimiser's own
 * WebAssembly module (`optimise.wasm`), loaded only here.
 */
import { initOptimiser, optimiseParameters, type ReviewHistory } from '@mitaii/engine/optimise';

interface Job {
  wasm: string;
  histories: ReviewHistory[];
  current: number[];
}

self.onmessage = async (event: MessageEvent<Job>) => {
  const { wasm, histories, current } = event.data;
  try {
    await initOptimiser(wasm);
    const started = performance.now();
    const fitted = optimiseParameters(histories, current);
    self.postMessage({ fitted, ms: Math.round(performance.now() - started) });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};
