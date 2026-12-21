/**
 * W58 (AI-15): the spend meter. Every request to the AI service is counted per calendar month, service
 * and model (`storage.local` key `aiSpend`), next to the daily request count (`aiUsage`, settings.ts).
 * The learner sets a monthly limit in US dollars; from 80 % of it the meter warns, and at it requests
 * stop until the month ends (or the limit is raised). Only requests whose price is known add to the
 * total; the others are counted apart, so the meter never claims more than it knows.
 *
 * Kept on this device only; it travels with backups (snapshot extras) and nowhere else.
 */
import { browser } from 'wxt/browser';
import type { ProviderId, SpendRow, SpendSummary } from './types.ts';

export const SPEND_KEY = 'aiSpend';
/** Months kept: this one and a year back. */
const MONTHS_KEPT = 13;
/** From this share of the limit the meter warns. */
export const NEAR_SHARE = 0.8;

interface SpendStore {
  /** By month ("2026-12"), then by `${provider}\u0000${model}`. */
  months: Record<string, Record<string, SpendRow>>;
}

export function monthOf(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

export function previousMonth(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return m === 1 ? `${y! - 1}-12` : `${y}-${String(m! - 1).padStart(2, '0')}`;
}

async function load(): Promise<SpendStore> {
  const stored = (await browser.storage.local.get(SPEND_KEY))[SPEND_KEY] as Partial<SpendStore> | undefined;
  return { months: stored?.months && typeof stored.months === 'object' ? stored.months : {} };
}

let writing: Promise<unknown> = Promise.resolve();

/** Count one request. `costUsd` undefined: the price is unknown. */
export function recordSpend(provider: ProviderId, model: string, inputTokens: number, outputTokens: number, costUsd: number | undefined, now = new Date()): Promise<void> {
  const run = writing.then(async () => {
    const store = await load();
    const month = monthOf(now);
    const rows = (store.months[month] ??= {});
    const key = `${provider}\u0000${model}`;
    const row = (rows[key] ??= { provider, model, requests: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, unpriced: 0 });
    row.requests++;
    row.inputTokens += Math.max(0, inputTokens);
    row.outputTokens += Math.max(0, outputTokens);
    if (costUsd === undefined || !Number.isFinite(costUsd)) row.unpriced++;
    else row.costUsd += Math.max(0, costUsd);
    const keep = Object.keys(store.months).sort().slice(-MONTHS_KEPT);
    store.months = Object.fromEntries(keep.map((m) => [m, store.months[m]!]));
    await browser.storage.local.set({ [SPEND_KEY]: store });
  });
  writing = run.catch(() => {});
  return run;
}

const total = (rows: SpendRow[]) => rows.reduce((sum, r) => sum + r.costUsd, 0);
const sorted = (rows: Record<string, SpendRow> | undefined) => Object.values(rows ?? {}).sort((a, b) => b.costUsd - a.costUsd || b.requests - a.requests || a.model.localeCompare(b.model));

/** What was spent this month and last, against the limit (0: none). */
export function summarize(store: SpendStore, capUsd: number, now = new Date()): SpendSummary {
  const month = monthOf(now);
  const lastMonth = previousMonth(month);
  const thisMonth = sorted(store.months[month]);
  const last = sorted(store.months[lastMonth]);
  const totalUsd = total(thisMonth);
  const cap = Number.isFinite(capUsd) && capUsd > 0 ? capUsd : 0;
  const share = cap ? totalUsd / cap : undefined;
  return {
    month,
    lastMonth,
    thisMonth,
    last,
    totalUsd,
    lastTotalUsd: total(last),
    capUsd: cap,
    ...(share !== undefined && { share }),
    level: share === undefined ? 'ok' : share >= 1 ? 'over' : share >= NEAR_SHARE ? 'near' : 'ok',
    unpriced: thisMonth.reduce((n, r) => n + r.unpriced, 0),
  };
}

export async function loadSpend(capUsd: number, now = new Date()): Promise<SpendSummary> {
  await writing;
  return summarize(await load(), capUsd, now);
}

/** Whether this month's limit is reached: no more requests. */
export async function capReached(capUsd: number, now = new Date()): Promise<boolean> {
  if (!(capUsd > 0)) return false;
  return (await loadSpend(capUsd, now)).totalUsd >= capUsd;
}

// ----- backups (snapshot extras) -----

export async function dumpSpend(): Promise<SpendStore> {
  await writing;
  return load();
}

export async function restoreSpend(data: unknown): Promise<number> {
  const months = (data as Partial<SpendStore> | undefined)?.months;
  if (!months || typeof months !== 'object') return 0;
  await browser.storage.local.set({ [SPEND_KEY]: { months } });
  return Object.values(months).reduce((n, rows) => n + Object.keys(rows ?? {}).length, 0);
}
