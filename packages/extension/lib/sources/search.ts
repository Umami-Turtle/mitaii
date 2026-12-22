/**
 * Searching every usable subtitle source at once, from the background service.
 *
 * A source is used only when the learner has allowed mitaii to reach its hosts (asked
 * on their first search, never at install) and, for sources that need one, has a key.
 */
import { browser } from 'wxt/browser';
import { t } from '../i18n/index.ts';
import { searchConsented } from './consent.ts';
import { identify } from './identify.ts'; // W71 (ACQ-27)
import { PROVIDERS } from './providers.ts';
import { rankResults, type RankContext, type RankedResult } from './rank.ts';
import { endSession, loadAccount, noteLeft, signedIn } from './account.ts'; // W63 (ACQ-25)
import { DownloadsUsedUp, SessionEnded, USER_AGENT, type Download, type ProviderContext, type SubtitleProvider, type SubtitleQuery, type SubtitleResult } from './types.ts';

export type SourceKeys = Partial<Record<string, string>>;

export interface SearchOutcome {
  /** Best first, each with the reasons for its place (ACQ-20). */
  results: (SubtitleResult & Partial<Pick<RankedResult, 'score' | 'reasons'>>)[];
  /** Sources that answered with an error. */
  errors: { provider: string; error: string }[];
  /** Sources not asked, and why. */
  skipped: { provider: string; reason: 'key' | 'permission' | 'unsupported' }[];
  /** Nothing was searched: the learner has not agreed to send titles to subtitle sites (Firefox). */
  needsConsent?: boolean;
}

const SEARCH_TIMEOUT_MS = 15000;
const CACHE_MS = 10 * 60 * 1000;
const cache = new Map<string, { at: number; outcome: SearchOutcome }>();

declare const __MITAII_OPENSUBTITLES_KEY__: string | undefined;

/** Keys built into mitaii (application keys, from the build's environment: see wxt.config.ts). */
export const BUILT_IN_KEYS: SourceKeys = {
  opensubtitles: (typeof __MITAII_OPENSUBTITLES_KEY__ === 'string' && __MITAII_OPENSUBTITLES_KEY__) || undefined,
};

/** The learner's own keys, falling back to the built-in ones. */
export async function sourceKeys(): Promise<SourceKeys> {
  const { sourceKeys } = (await browser.storage.local.get('sourceKeys')) as { sourceKeys?: SourceKeys };
  const own = Object.fromEntries(Object.entries(sourceKeys ?? {}).filter(([, v]) => v));
  return { ...Object.fromEntries(Object.entries(BUILT_IN_KEYS).filter(([, v]) => v)), ...own };
}

/** Origins to ask for so these sources can be reached. */
export const originsFor = (providers: SubtitleProvider[]) => [...new Set(providers.flatMap((p) => p.hosts.map((h) => `https://${h}/*`)))];

async function allowed(provider: SubtitleProvider): Promise<boolean> {
  return browser.permissions.contains({ origins: originsFor([provider]) });
}

function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  return Promise.race([promise, new Promise<T>((_, reject) => setTimeout(() => reject(new Error(t('errors.source.slow', { source: what }))), ms))]);
}

/** Best first, with the reasons (ACQ-20, `rank.ts`). */
function rank(results: SubtitleResult[], ctx?: RankContext, title?: string): RankedResult[] {
  return rankResults(results, { title, ...ctx });
}

/**
 * W63 (ACQ-25): runs a request with the learner's session where the source has one. When the source says the
 * session is over, it is forgotten and the request goes out without it: a day-old sign-in is no reason to fail.
 */
async function withAccount<T>(provider: SubtitleProvider, key: string | undefined, run: (ctx: ProviderContext) => Promise<T>): Promise<T> {
  const ctx: ProviderContext = { key, fetch: globalThis.fetch.bind(globalThis) };
  const account = provider.id === 'opensubtitles' ? await loadAccount() : undefined;
  if (!signedIn(account)) return run(ctx);
  try {
    return await run({ ...ctx, account });
  } catch (error) {
    if (!(error instanceof SessionEnded)) throw error;
    await endSession();
    return run(ctx);
  }
}

export async function searchSubtitles(fullQuery: SubtitleQuery): Promise<SearchOutcome> {
  // The ranking context is not part of what the sources are asked.
  const { rank: rankContext, ...query } = fullQuery;
  const cacheKey = JSON.stringify(query);
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < CACHE_MS) return { ...hit.outcome, results: rank(hit.outcome.results, rankContext, query.title) };

  const outcome: SearchOutcome = { results: [], errors: [], skipped: [] };
  if (!(await searchConsented())) return { ...outcome, needsConsent: true };
  const keys = await sourceKeys();
  // W71 (ACQ-27): one question to Wikidata for all of them, and only when a source that can use the answer is asked.
  let ids: ReturnType<typeof identify> | undefined;
  await Promise.all(
    PROVIDERS.map(async (provider) => {
      if (Boolean(provider.songs) !== Boolean(query.song) || !provider.supports(query) || (provider.languages && !provider.languages.includes(query.lang))) return outcome.skipped.push({ provider: provider.id, reason: 'unsupported' });
      const key = keys[provider.id];
      if (provider.key !== 'none' && !key) return outcome.skipped.push({ provider: provider.id, reason: 'key' });
      if (!(await allowed(provider))) return outcome.skipped.push({ provider: provider.id, reason: 'permission' });
      try {
        const known = provider.ids ? await (ids ??= identify(query, globalThis.fetch.bind(globalThis))) : undefined;
        const asked = known ? { ...query, ids: known } : query;
        outcome.results.push(...(await withTimeout(withAccount(provider, key, (ctx) => provider.search(asked, ctx)), SEARCH_TIMEOUT_MS, provider.name)));
      } catch (error) {
        outcome.errors.push({ provider: provider.id, error: error instanceof Error ? error.message : String(error) });
      }
    }),
  );
  if (!outcome.errors.length) cache.set(cacheKey, { at: Date.now(), outcome: { ...outcome, results: [...outcome.results] } });
  outcome.results = rank(outcome.results, rankContext, query.title);
  return outcome;
}

export async function downloadSubtitle(result: SubtitleResult): Promise<Download> {
  const provider = PROVIDERS.find((p) => p.id === result.provider);
  if (!provider) throw new Error(t('errors.source.unknown', { source: result.provider }));
  const keys = await sourceKeys();
  // W63 (ACQ-25): what the source says is left of today's downloads is kept, to show.
  let account = false;
  const note = async (left: number, resetAt?: number) => {
    if (provider.id === 'opensubtitles') await noteLeft({ left, resetAt, account }).catch(() => {});
  };
  const run = (ctx: ProviderContext) => {
    account = Boolean(ctx.account);
    return provider.download(result, ctx);
  };
  try {
    const file = await withTimeout(withAccount(provider, keys[provider.id], run), 30000, provider.name);
    if (file.remaining !== undefined) await note(file.remaining, file.resetAt);
    return file;
  } catch (error) {
    if (error instanceof DownloadsUsedUp) await note(0, error.resetAt);
    throw error;
  }
}

/**
 * Chromium drops a User-Agent set on fetch; a network rule sets it instead, only for
 * requests the extension itself makes to the sources. Firefox honours both.
 */
export async function identifyToSources(): Promise<void> {
  const dnr = browser.declarativeNetRequest;
  if (!dnr?.updateSessionRules) return;
  const domains = [...new Set(PROVIDERS.flatMap((p) => p.hosts.map((h) => h.replace(/^\*\./, ''))))];
  await dnr.updateSessionRules({
    removeRuleIds: [1],
    addRules: [
      {
        id: 1,
        priority: 1,
        action: { type: 'modifyHeaders', requestHeaders: [{ header: 'user-agent', operation: 'set', value: USER_AGENT }] },
        condition: { requestDomains: domains, tabIds: [-1] },
      },
    ],
  });
}
