/**
 * W73 (DISC-07): the words of a Japanese title from Jiten (jiten.moe), a public database of word counts of
 * anime, books, manga and games. Only for a title the learner asks about, one at a time, with their click.
 *
 * Why this is allowed (read on 22 December 2026 in the site's own repository, github.com/Sirush/Jiten,
 * `Jiten.Web/content/guides/api-and-scraping.md`, `deck-licensing.md`, `using-the-api.md`, `pages/terms.vue`):
 * the API is public and needs no key, "tools that complement the learning experience" are welcome, bulk
 * downloading and mirroring are not; vocabulary lists and statistics are CC BY-SA 4.0, with attribution
 * (the row that uses them names Jiten and links to the title). Example sentences and descriptions are not
 * covered and are never read here. Limits: 120 requests a minute, 50 titles a day without an account.
 *
 * What is sent: the title typed (to search), then the number of the title chosen. No account, no known words.
 */
import type { EntryKind } from './catalog.ts';

export const JITEN_SITE = 'https://jiten.moe/';
export const JITEN_LICENCE = 'https://creativecommons.org/licenses/by-sa/4.0/';
const API = 'https://api.jiten.moe/api/media-deck';
/** The most frequent words of a title, 200 to a request: about nine tenths of the running words of a series. **Tested** on one title. */
export const PAGES = 10;
const PAGE_SIZE = 200;
const TIMEOUT_MS = 20_000;

export const jitenPage = (id: number) => `${JITEN_SITE}decks/media/${id}/detail`;

export interface JitenTitle {
  id: number;
  title: string;
  english?: string;
  kind: EntryKind;
  /** Running words in it. */
  words: number;
}

export type JitenProblem = 'access' | 'busy' | 'failed' | 'empty';
export class JitenError extends Error {
  readonly problem: JitenProblem;
  constructor(problem: JitenProblem) {
    super(`jiten: ${problem}`);
    this.problem = problem;
  }
}

/** Test build: a stand-in on the local site instead of the real service. */
const base = () => (import.meta.env.WXT_E2E_HOSTS && (globalThis as { __jiten?: string }).__jiten) || API;

/** The address whose permission is asked for in the click. */
export const jitenOrigin = base;

async function read(path: string, fetcher: typeof fetch): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetcher(`${base()}${path}`, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new JitenError('access');
  }
  if (response.status === 429) throw new JitenError('busy');
  if (!response.ok) throw new JitenError('failed');
  const value: unknown = await response.json().catch(() => undefined);
  if (!value || typeof value !== 'object') throw new JitenError('failed');
  return value as Record<string, unknown>;
}

const str = (v: unknown) => (typeof v === 'string' ? v.slice(0, 300) : '');
const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);
/** Jiten's kinds: anime, drama, film, sound and YouTube are watched; manga is manga; the rest is read. */
const kindOf = (type: unknown): EntryKind => (type === 9 ? 'manga' : [1, 2, 3, 10, 11].includes(type as number) ? 'video' : 'book');

export async function searchJiten(title: string, fetcher: typeof fetch = (...a) => fetch(...a)): Promise<JitenTitle[]> {
  const found = await read(`/get-media-decks?titleFilter=${encodeURIComponent(title.slice(0, 100))}`, fetcher);
  return (Array.isArray(found.data) ? found.data : [])
    .flatMap((d: Record<string, unknown>) => {
      const name = str(d?.originalTitle) || str(d?.romajiTitle);
      if (!Number.isInteger(d?.deckId) || !name) return [];
      const english = str(d.englishTitle) || str(d.romajiTitle);
      return [{ id: d.deckId as number, title: name, ...(english && english !== name && { english }), kind: kindOf(d.mediaType), words: count(d.wordCount) }];
    })
    .slice(0, 6);
}

/** "来[く]る" is written 来る. */
export const plainWord = (text: string) => text.replace(/\[[^\]]*\]/g, '');

export interface JitenWords {
  words: { text: string; count: number }[];
  /** Running words of the title beyond those listed. */
  rest: number;
}

export async function jitenWords(title: Pick<JitenTitle, 'id' | 'words'>, fetcher: typeof fetch = (...a) => fetch(...a)): Promise<JitenWords> {
  const words: JitenWords['words'] = [];
  let listed = 0;
  let running = title.words;
  for (let page = 0; page < PAGES; page++) {
    const got = await read(`/${title.id}/vocabulary?limit=${PAGE_SIZE}&offset=${page * PAGE_SIZE}&sortBy=deckFreq`, fetcher);
    const data = (got.data ?? {}) as { deck?: { wordCount?: unknown }; words?: unknown };
    running = count(data.deck?.wordCount) || running;
    const part = Array.isArray(data.words) ? data.words : [];
    for (const w of part as Record<string, unknown>[]) {
      const text = plainWord(str((w?.mainReading as { text?: unknown } | undefined)?.text));
      const n = count(w?.occurrences);
      if (!text || !n) continue;
      words.push({ text, count: n });
      listed += n;
    }
    if (part.length < PAGE_SIZE || (page + 1) * PAGE_SIZE >= count(got.totalItems)) break;
  }
  if (!words.length) throw new JitenError('empty');
  return { words, rest: Math.max(0, running - listed) };
}
