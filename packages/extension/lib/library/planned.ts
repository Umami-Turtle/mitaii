/**
 * W73 (MINE-27): how often words come up in what the learner plans to watch and read: titles on their
 * list, episodes fetched ahead, books and volumes not finished yet. A word's value score (lib/mining/value.ts)
 * counts them, so a word worth learning is one that will be met again.
 */
import type { SourceIndex } from './corpus.ts';

/** A title counts at most this often for one word, so one long book does not decide everything. **Assumed.** */
export const MAX_PER_TITLE = 10;

/** Sources still ahead of the learner: `finished` says which books and volumes are done, by index id. */
export function plannedSources(indexes: readonly SourceIndex[], finished: ReadonlySet<string>): SourceIndex[] {
  const watched = new Set(indexes.filter((i) => i.kind === 'episode' && i.episode != null).map((i) => `${i.series}|${i.season ?? 0}|${i.episode}`));
  return indexes.filter((i) => {
    if (i.kind === 'episode') return false;
    if (i.kind === 'subtitles') return Boolean(i.upcoming) && !(i.episode != null && watched.has(`${i.series}|${i.season ?? 0}|${i.episode}`));
    return !finished.has(i.id);
  });
}

/** Times each word comes up in them, words of only the ones asked for. */
export function plannedCounts(sources: readonly Pick<SourceIndex, 'counts'>[], keys: Iterable<string>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const key of new Set(keys)) {
    let n = 0;
    for (const s of sources) n += Math.min(MAX_PER_TITLE, Object.hasOwn(s.counts, key) ? s.counts[key]! : 0);
    if (n) out[key] = n;
  }
  return out;
}
