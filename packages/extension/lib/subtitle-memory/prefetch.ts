/**
 * ACQ-21: fetching the next episode's subtitle file in advance, so it is there when the learner
 * gets to it. Only from the source the learner already used for this title, only the same
 * language, never a machine translation, and only while the source's daily limit leaves
 * `KEEP_FOR_LEARNER` downloads for the learner's own choices.
 */
import type { Cue } from '@mitaii/engine/view';
import type { SubtitleRole } from '../protocol.ts';
import type { SearchOutcome } from '../sources/search.ts';
import type { SubtitleQuery, SubtitleResult } from '../sources/types.ts';
import { nextEpisode, type TitleIds } from './keys.ts';
import { countDownload, getFile, getTitle, putFile, putTitle, quotaFor, type PrefetchOutcome, type QuotaDay } from './store.ts';

/** Downloads a day each source allows without a paid account (docs/subtitle-sources.md). Sources not listed only limit the rate. */
export const DAILY_LIMITS: Record<string, number> = { opensubtitles: 5, subdl: 50 };
/** Downloads always left for the learner's own choices. */
export const KEEP_FOR_LEARNER = 2;

/** Whether one more download in advance still leaves enough for the learner today. */
export function mayPrefetch(provider: string, quota: Pick<QuotaDay, 'used' | 'remaining'>): boolean {
  const limit = DAILY_LIMITS[provider];
  if (limit == null) return true;
  const left = quota.remaining ?? limit - quota.used;
  return left - 1 >= KEEP_FOR_LEARNER;
}

export interface PrefetchDeps {
  search(query: SubtitleQuery): Promise<SearchOutcome>;
  download(result: SubtitleResult, at: { season?: number; episode?: number }): Promise<{ cues: Cue[]; name: string; format?: string; lang?: string; remaining?: number }>;
  now?: () => number;
}

/** Fetches the episode after `ids` for one line, if its title has a source for that line. */
export async function prefetchNext(ids: TitleIds, role: SubtitleRole, deps: PrefetchDeps): Promise<PrefetchOutcome | undefined> {
  const now = deps.now ?? Date.now;
  const next = nextEpisode(ids);
  const title = await getTitle(ids.titleId);
  const source = title?.sources[role];
  if (!next || !title || !source) return undefined;
  const record = async (outcome: PrefetchOutcome) => {
    const latest = (await getTitle(ids.titleId)) ?? title;
    await putTitle({ ...latest, prefetch: { ...latest.prefetch, [role]: outcome } });
    return outcome;
  };
  const base = { episode: next.episode!, at: now() };
  if (await getFile(`${next.episodeId}|${role}`)) return record({ ...base, outcome: 'had' });
  if (!mayPrefetch(source.provider, await quotaFor(source.provider, now()))) return record({ ...base, outcome: 'limit' });
  let found: SearchOutcome;
  try {
    found = await deps.search({ ...source.query, season: source.query.season ?? (next.season || undefined), episode: next.episode, lang: source.lang, rank: { release: source.release, provider: source.provider } });
  } catch (error) {
    return record({ ...base, outcome: 'failed', detail: String(error instanceof Error ? error.message : error) });
  }
  if (found.needsConsent || found.skipped.some((s) => s.provider === source.provider && s.reason !== 'unsupported')) return record({ ...base, outcome: 'notAllowed' });
  const failed = found.errors.find((e) => e.provider === source.provider);
  if (failed) return record({ ...base, outcome: 'failed', detail: failed.error });
  const best = found.results.find((r) => r.provider === source.provider && !r.machineTranslated);
  if (!best) return record({ ...base, outcome: 'none' });
  try {
    const file = await deps.download(best, { season: source.query.season ?? (next.season || undefined), episode: next.episode });
    await countDownload(source.provider, file.remaining, now());
    await putFile({
      id: `${next.episodeId}|${role}`,
      episodeId: next.episodeId,
      titleId: next.titleId,
      role,
      label: best.name,
      origin: 'online',
      lang: best.lang ?? file.lang,
      result: best,
      provider: best.provider,
      cues: file.cues,
      format: file.format,
      season: next.season,
      episode: next.episode,
      savedAt: now(),
      usedAt: now(),
      prefetched: true,
    });
    return record({ ...base, outcome: 'saved', name: best.name });
  } catch (error) {
    return record({ ...base, outcome: 'failed', detail: String(error instanceof Error ? error.message : error) });
  }
}
