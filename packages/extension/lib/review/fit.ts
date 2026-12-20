/**
 * SRS-02, background side: the review log as the optimiser's input, and keeping a fit with the
 * workload it plans compared with the default curve's. The fit itself runs in a page's worker
 * (`fit-page.ts`, `optimise.worker.ts`), so the background is never busy for seconds.
 */
import { createScheduler, type CardMemory } from '@mitaii/engine';
import type { FittedParameters, ReviewHistory } from '@mitaii/engine/optimise';
import { DAY_MS, type ReviewLogEntry } from '../cards.ts';
import { answersSince, cardsOf } from '../cards-db.ts';
import { engineReady } from '../languages.ts';
import { cardsChanged } from './changes.ts';
import { currentDay } from './day.ts';
import { loadParameters, MIN_REVIEWS, REFIT_DAYS, saveParameters, wantsRefit, type LanguageParameters, type WorkloadComparison } from './parameters.ts';
import { loadReviewSettings } from './settings.ts';
import { recentPace } from './workload.ts';

/** Days the two curves are compared over. */
export const COMPARE_DAYS = 30;

/** Each card's answers from its first one; cards whose first answer is not in the log are left out. */
export function histories(log: readonly ReviewLogEntry[]): { histories: ReviewHistory[]; reviews: number } {
  const byCard = new Map<string, ReviewLogEntry[]>();
  for (const entry of log) {
    const list = byCard.get(entry.cardId);
    if (list) list.push(entry);
    else byCard.set(entry.cardId, [entry]);
  }
  const out: ReviewHistory[] = [];
  let reviews = 0;
  for (const entries of byCard.values()) {
    entries.sort((a, b) => a.at - b.at);
    // An Anki import or a log that starts later: the card's first answer is missing.
    if (entries[0]!.before.memory) continue;
    out.push({ reviews: entries.map((e) => ({ at: e.at, rating: e.rating })) });
    reviews += entries.length - 1;
  }
  return { histories: out, reviews };
}

export interface FitInput {
  histories: ReviewHistory[];
  /** Parameters in use now (empty: the defaults). */
  current: number[];
  /** Reviews the optimiser can learn from. */
  reviews: number;
  min: number;
  entry?: LanguageParameters;
  /** The page should fit again by itself (enough reviews, a month since the last fit, not declined). */
  wants: boolean;
}

/**
 * The optimiser's input. `quick` (the review page, on each visit): when no re-fit can be due (fitted
 * less than a month ago, or declined), the log is not read and `reviews` is the last fit's count.
 */
export async function fitInput(lang: string, withHistories = true, now = Date.now(), quick = false): Promise<FitInput> {
  const store = await loadParameters();
  const entry = store[lang];
  if (quick && entry && (entry.declined || now - Math.max(entry.at, entry.checked ?? 0) < REFIT_DAYS * DAY_MS)) {
    return { histories: [], current: entry.active ? entry.parameters : [], reviews: entry.reviews, min: MIN_REVIEWS, entry, wants: false };
  }
  const found = histories(await answersSince(lang, 0));
  return {
    histories: withHistories ? found.histories : [],
    current: entry?.active ? entry.parameters : [],
    reviews: found.reviews,
    min: MIN_REVIEWS,
    entry,
    wants: wantsRefit(entry, found.reviews, now),
  };
}

/** Average planned reviews a day over the coming month, with the default curve and with `parameters`. */
export async function compareWorkload(lang: string, parameters: number[], now = Date.now()): Promise<WorkloadComparison> {
  await engineReady();
  const [{ retention }, cards, log, day] = await Promise.all([loadReviewSettings(), cardsOf(lang), answersSince(lang, now - 30 * DAY_MS), currentDay(now)]);
  const reviewing = cards.filter((c) => c.status === 'review' && c.memory);
  const pace = recentPace(log.filter((e) => !e.before.memory).map((e) => e.at), day.start);
  const plan = {
    cards: reviewing.map((c) => ({ ...(c.memory as CardMemory), due: Math.max(c.due, c.buriedUntil ?? 0) })),
    todayStart: day.start,
    days: COMPARE_DAYS,
    newPerDay: pace,
    newAvailable: cards.filter((c) => c.status === 'new').length + Math.ceil(pace * COMPARE_DAYS),
    seed: 2,
  };
  const average = (p: number[]) => {
    const days = createScheduler(retention, p).simulate(plan);
    return Math.round((days.reduce((n, d) => n + d.reviews, 0) / COMPARE_DAYS) * 10) / 10;
  };
  return { before: average([]), after: average(parameters), days: COMPARE_DAYS, retention };
}

export type FitOutcome = 'fitted' | 'notEnough' | 'notBetter';

/** Keeps the result of a fit: used straight away when it predicts the learner's answers better. */
export async function saveFit(lang: string, fitted: FittedParameters, auto = false, now = Date.now()): Promise<{ outcome: FitOutcome; entry?: LanguageParameters }> {
  const previous = (await loadParameters())[lang];
  if (!fitted.enough) return { outcome: 'notEnough', entry: previous };
  const base = { at: now, reviews: fitted.reviews, cards: fitted.cards, before: fitted.before ?? null, after: fitted.after ?? null, ...(auto && { auto: true }) };
  if (!fitted.better) {
    // Nothing better found: the curve in use and its comparison with the standard one stay as they
    // were, and the month starts again. A first fit that is not better is kept for its comparison.
    const entry: LanguageParameters = previous?.parameters.length ? { ...previous, checked: now } : { active: false, parameters: [], ...base };
    await saveParameters(lang, entry);
    return { outcome: 'notBetter', entry };
  }
  const workload = await compareWorkload(lang, fitted.parameters, now);
  const entry: LanguageParameters = { active: true, parameters: fitted.parameters, workload, ...base, ...(auto && { unseen: true }) };
  await saveParameters(lang, entry);
  cardsChanged(lang);
  return { outcome: 'fitted', entry };
}

/** Back to the default curve (and no monthly re-fit), or the learner's own again. */
export async function useFit(lang: string, active: boolean): Promise<LanguageParameters | undefined> {
  const entry = (await loadParameters())[lang];
  if (!entry) return undefined;
  const next: LanguageParameters = { ...entry, active: active && entry.parameters.length > 0, declined: !active };
  delete next.unseen;
  await saveParameters(lang, next);
  cardsChanged(lang);
  return next;
}

/** The note about an automatic fit was seen. */
export async function fitSeen(lang: string): Promise<null> {
  const entry = (await loadParameters())[lang];
  if (entry?.unseen) {
    const next = { ...entry };
    delete next.unseen;
    await saveParameters(lang, next);
  }
  return null;
}
