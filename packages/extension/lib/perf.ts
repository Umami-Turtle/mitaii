/**
 * Timings against the performance budget (PLAT-13): the quick popup under 100 ms, a line
 * coloured in under 16 ms, a card saved in under 100 ms. The overlay records them; the
 * latest figures are kept on the page's root element as `data-mitaii-perf` so the browser
 * tests can read them from outside the extension's isolated world.
 */
export const BUDGET_MS = { popup: 100, line: 16, mine: 100 } as const;
export type Metric = keyof typeof BUDGET_MS;

const KEEP = 50;
const samples: Record<Metric, number[]> = { popup: [], line: [], mine: [] };
let writeTimer = 0;

export interface PerfSummary {
  count: number;
  median: number;
  p95: number;
  max: number;
  /** Samples over budget. */
  over: number;
}

export function summarize(values: number[], budget: number): PerfSummary {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0;
  const round = (n: number) => Math.round(n * 10) / 10;
  return { count: sorted.length, median: round(at(0.5)), p95: round(at(0.95)), max: round(sorted[sorted.length - 1] ?? 0), over: sorted.filter((v) => v > budget).length };
}

export const perf = {
  record(metric: Metric, ms: number): void {
    const list = samples[metric];
    list.push(ms);
    if (list.length > KEEP) list.shift();
    if (ms > BUDGET_MS[metric] * 2) console.debug(`[mitaii] ${metric} took ${ms.toFixed(1)} ms (budget ${BUDGET_MS[metric]} ms)`);
    if (typeof document === 'undefined' || writeTimer) return;
    writeTimer = window.setTimeout(() => {
      writeTimer = 0;
      document.documentElement.dataset.mitaiiPerf = JSON.stringify(perf.summary());
    }, 500);
  },
  summary(): Record<Metric, PerfSummary> {
    return Object.fromEntries((Object.keys(BUDGET_MS) as Metric[]).map((m) => [m, summarize(samples[m], BUDGET_MS[m])])) as Record<Metric, PerfSummary>;
  },
};
