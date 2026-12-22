/**
 * W73 (DISC-17): which of the articles in the learner's feeds to offer. Pure.
 *
 * - Topic words: words that come up often in one text the learner chose and in few of the others (term
 *   frequency by inverse document frequency). They need at least `MIN_TEXTS` texts to compare.
 * - An article is offered when at least nine words in ten of its title and first lines are known (the
 *   comfortable and "a stretch" bands of difficulty.ts), it is not in the library yet and at most `MAX_AGE`
 *   old; those at the best share come first, lifted by up to 30 % for topic words, newest first on a tie.
 *   The weights are **Assumed**.
 */
import type { SourceIndex } from './corpus.ts';
import { STRETCH_AT } from './difficulty.ts';
import { fitOf } from './next.ts';

export const MIN_TEXTS = 3;
const TOPIC_WORDS = 400;
export const MAX_AGE = 21 * 86_400_000;

export function topicsOf(indexes: readonly Pick<SourceIndex, 'counts' | 'auto' | 'tokens'>[]): Record<string, number> {
  if (indexes.length < MIN_TEXTS) return {};
  const texts = new Map<string, number>();
  for (const i of indexes) for (const key of Object.keys(i.counts)) texts.set(key, (texts.get(key) ?? 0) + 1);
  const weight = new Map<string, number>();
  for (const i of indexes) {
    const auto = new Set(i.auto);
    for (const [key, n] of Object.entries(i.counts)) {
      if (n < 2 || auto.has(key)) continue;
      const w = (n / Math.max(200, i.tokens)) * Math.log(indexes.length / texts.get(key)!);
      if (w > 0) weight.set(key, Math.max(weight.get(key) ?? 0, w));
    }
  }
  const top = [...weight].sort((a, b) => b[1] - a[1]).slice(0, TOPIC_WORDS);
  const max = top[0]?.[1] ?? 1;
  return Object.fromEntries(top.map(([key, w]) => [key, Math.round((w / max) * 1000) / 1000]));
}

export interface ArticleFacts {
  known?: number;
  keys: readonly string[];
  at?: number;
}

/** How much of an article's words are topic words, 0–1: a few of them are enough. */
export function topicShare(keys: readonly string[], topics: Readonly<Record<string, number>>): number {
  let sum = 0;
  for (const key of new Set(keys)) sum += Object.hasOwn(topics, key) ? topics[key]! : 0;
  return Math.min(1, sum);
}

/** The articles to offer, best first. */
export function pickArticles<T extends ArticleFacts>(articles: readonly T[], topics: Readonly<Record<string, number>>, now = Date.now(), limit = 3): T[] {
  return articles
    .filter((a) => a.known !== undefined && a.known >= STRETCH_AT && (a.at === undefined || now - a.at <= MAX_AGE))
    .map((a) => ({ a, score: fitOf(a.known!) * (1 + 0.3 * topicShare(a.keys, topics)) }))
    .sort((x, y) => y.score - x.score || (y.a.at ?? 0) - (x.a.at ?? 0))
    .slice(0, limit)
    .map(({ a }) => a);
}
