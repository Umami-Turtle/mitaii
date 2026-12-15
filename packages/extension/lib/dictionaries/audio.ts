/**
 * Word recordings on Wikimedia Commons (DICT-09), looked up from the background service.
 *
 * Two kinds of file hold most of them, under open licences each file states (mostly CC BY-SA, CC BY, CC0):
 * - **Wiktionary's** recordings, named `<Lang>-<word>.ogg` (`De-Stiefel.ogg`, `De-Hund2.ogg`, the Austrian
 *   `De-at-Hund.ogg`, Mandarin by pinyin: `Zh-xiānsheng.ogg`, `Zh nǐ hǎo.ogg`). The packs keep the names
 *   Wiktionary uses for each entry (`Entry.info.audio`, see `entryAudioFiles`), so those play with no search.
 * - **Lingua Libre's**, named `LL-Q<item> (<ISO 639-3>)-<speaker>-<word>.wav`, German nouns often with the
 *   article (`LL-Q188 (deu)-Natschoba-der Stiefel.wav`), Japanese in kanji or kana (`…-葵心-猫.wav`, `…-ねこ.wav`).
 *
 * Both are found by one search of file titles with a regular expression that only matches files of
 * exactly this word (**Tested** with curl on 2026-12-14: *Stiefel*, *der*, *Hund*, 猫, 先生, 你好 return
 * exactly their files, in 1–3 s; once 18 s), so the search runs with a time limit and falls back to a
 * plain title search, whose results are filtered the same way. Answers are remembered (`audio-cache.ts`).
 *
 * Requests are anonymous (`origin=*`): the Commons API answers any origin (`Access-Control-Allow-Origin: *`,
 * **Tested** with curl), so no host permission is needed; the learner's "Look recordings up online" switch is
 * the consent, since the word is sent.
 */
import { pinyinMarks, type Entry } from '@mitaii/engine/view';
import { cachedOr } from './audio-cache.ts';
import { commonsFileUrl, commonsName, commonsPageUrl } from './audio-commons.ts';
import type { AudioClip, CommonsCredit } from './audio-types.ts';
import type { Recording } from './types.ts';

/** Kept for the settings page of earlier versions; recordings no longer need a host permission. */
export const COMMONS_ORIGINS = ['https://commons.wikimedia.org/*', 'https://upload.wikimedia.org/*'];
const API = 'https://commons.wikimedia.org/w/api.php';
/** Wikimedia asks automated clients to name themselves (no personal details). */
const HEADERS = { 'Api-User-Agent': 'mitaii browser extension (https://github.com/Umami-Turtle/mitaii)' };
/** The regular-expression search is given this long before the plain one is tried. */
export const SEARCH_TIMEOUT_MS = 8000;

/** ISO 639-3 codes Lingua Libre puts in file names. */
export const ISO3: Record<string, string[]> = {
  de: ['deu'], ja: ['jpn'], zh: ['cmn', 'zho'], yue: ['yue'], en: ['eng'], fr: ['fra'], es: ['spa'], it: ['ita'], pt: ['por'],
  ru: ['rus'], ko: ['kor'], nl: ['nld'], pl: ['pol'], sv: ['swe'], uk: ['ukr'], cs: ['ces'], ar: ['ara'], tr: ['tur'],
  he: ['heb'], el: ['ell'], fi: ['fin'], da: ['dan'], nb: ['nob', 'nor'], no: ['nor', 'nob'], hu: ['hun'], ro: ['ron'],
  ca: ['cat'], eu: ['eus'], vi: ['vie'], th: ['tha'], id: ['ind'], hi: ['hin'], bn: ['ben'], fa: ['fas', 'pes'], eo: ['epo'],
};

/** Languages whose Wiktionary recordings are named by the word itself. Japanese ones use romaji and are not guessed. */
const WIKTIONARY_BY_WORD = new Set(['de', 'en', 'fr', 'es', 'it', 'pt', 'ru', 'nl', 'pl', 'sv', 'uk', 'cs', 'tr', 'fi', 'da', 'hu', 'ro', 'ca', 'eo', 'el']);

/** German nouns are often recorded with their article. */
const ARTICLES: Record<string, string[]> = { de: ['der', 'die', 'das'] };

const AUDIO_EXT = 'wav|ogg|oga|opus|mp3|flac|webm';

// -------------------------------------------------------------- bundled names

/** The Commons file names a pack entry keeps (`info.audio`; `~` stands for the headword, as the pack builder writes it). */
export function entryAudioFiles(entry: Pick<Entry, 'headword' | 'info'> | undefined): string[] {
  const raw = entry?.info?.audio;
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : [];
  return list.filter((f) => typeof f === 'string' && f).map((f) => f.replace('~', entry!.headword));
}

/** A clip for a Commons file, before its credit is known. Exported for the panel, which plays bundled names at once. */
export function commonsClip(file: string, source: AudioClip['source']): AudioClip {
  const name = commonsName(file);
  const region = /^[A-Z][a-z]{1,2}-([a-z]{2})-/.exec(name)?.[1];
  const speaker = /^LL-Q\d+ \([^)]*\)-(.+)-[^-]+\.[a-z0-9]+$/i.exec(name)?.[1];
  return { source, kind: 'word', url: commonsFileUrl(name), file: name, page: commonsPageUrl(name), ...(region && { region }), ...(speaker && { author: speaker }) };
}

// ------------------------------------------------------------------ matching

/** Escapes text for a JavaScript regular expression. */
const escapeJs = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Escapes text for the search engine's (Lucene's) regular expressions, which reserve more characters. */
const escapeLucene = (s: string) => s.replace(/[.?+*|{}[\]()"\\#@&<>~/]/g, '\\$&');

/** The spellings a file name may use for the word: itself, and for Mandarin its pinyin with and without spaces. */
export function spellings(lang: string, term: string, reading?: string): string[] {
  const out = [term];
  if (reading && reading !== term) {
    if (lang === 'zh') {
      const marks = /\d/.test(reading) ? pinyinMarks(reading) : reading;
      out.push(marks, marks.replace(/\s+/g, ''));
    } else if (lang === 'ja') {
      out.push(reading);
    }
  }
  return [...new Set(out.filter(Boolean))];
}

/** Wiktionary's file-name prefix for a language: `De`, `Zh`. */
const prefixOf = (lang: string) => lang.charAt(0).toUpperCase() + lang.slice(1);

/** The search sent to Commons: one regular expression over file titles. Exported for tests. */
export function searchQuery(lang: string, words: string[]): string | null {
  const codes = ISO3[lang];
  if (!codes) return null;
  const word = `(${words.map(escapeLucene).join('|')})`;
  const articles = ARTICLES[lang] ? `((${ARTICLES[lang].join('|')}) )?` : '';
  const ll = `LL-Q[0-9]+ \\((${codes.join('|')})\\)-.+-${articles}`;
  const wikt = WIKTIONARY_BY_WORD.has(lang) || lang === 'zh' ? `|${prefixOf(lang)}(-[a-z][a-z])?[- ]` : '';
  const digits = wikt ? '[0-9]?' : '';
  return `intitle:/(${ll}${wikt})${word}${digits}\\.(${AUDIO_EXT})/i`;
}

interface ApiPage {
  title: string;
  missing?: string;
  imageinfo?: { url: string; descriptionurl: string; user: string; extmetadata?: Record<string, { value: string }> }[];
}

/** Text of an HTML snippet (Commons' `Artist` field), one line. */
export function plainText(html: string): string {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function creditOf(page: ApiPage): Omit<CommonsCredit, 'file' | 'page'> {
  const info = page.imageinfo?.[0];
  const meta = info?.extmetadata ?? {};
  const artist = meta.Artist?.value ? plainText(meta.Artist.value).replace(/^Speaker:\s*/i, '') : '';
  return {
    author: artist && artist.length <= 80 ? artist : info?.user,
    license: meta.LicenseShortName?.value,
    licenseUrl: meta.LicenseUrl?.value,
  };
}

/**
 * The recordings among the API's results that are exactly this word, best first: Wiktionary's by name
 * (plain before numbered before regional), then Lingua Libre's (the bare word before "der Hund"). A file
 * spelled with other capitals is kept only when none has the word's own: in German they are other words
 * (`De-stiefel.ogg` is the verb's "stiefel!", not the noun *Stiefel*), while a word met at the start of a
 * sentence still finds its lower-case file. Exported for tests.
 */
export function pickClips(lang: string, words: string[], pages: ApiPage[]): AudioClip[] {
  const codes = ISO3[lang] ?? [];
  if (!codes.length || !words.length) return [];
  const word = `(${words.map(escapeJs).join('|')})`;
  const articles = (ARTICLES[lang] ?? []).join('|');
  const ll = new RegExp(`^(?:File:)?LL-Q\\d+ \\((?:${codes.join('|')})\\)-(.+)-(${articles ? `(?:${articles}) ` : ''})?${word}\\.(?:${AUDIO_EXT})$`, 'i');
  const wikt = WIKTIONARY_BY_WORD.has(lang) || lang === 'zh' ? new RegExp(`^(?:File:)?${prefixOf(lang)}(?:-([a-z]{2}))?[- ]${word}(\\d?)\\.(?:${AUDIO_EXT})$`, 'i') : null;
  const scored: { clip: AudioClip; score: number; exact: boolean }[] = [];
  for (const page of pages) {
    if (page.missing !== undefined || !page.imageinfo?.[0]) continue;
    const title = page.title.replace(/^File:/, '');
    const exactCase = (w: string) => words.includes(w);
    const w = wikt?.exec(title);
    if (w) {
      const clip = commonsClip(title, 'wiktionary');
      scored.push({ clip: { ...clip, ...creditOf(page) }, score: (w[3] ? 2 : 0) + (w[1] ? 4 : 0), exact: exactCase(w[2]!) });
      continue;
    }
    const l = ll.exec(title);
    if (l) {
      const clip = commonsClip(title, 'lingualibre');
      scored.push({ clip: { ...clip, ...creditOf(page), author: l[1] }, score: l[2] ? 2 : 0, exact: exactCase(l[3]!) });
    }
  }
  const group = (c: AudioClip) => (c.source === 'wiktionary' ? 0 : 1);
  const exact = scored.some((s) => s.exact);
  return scored
    .filter((s) => s.exact || !exact)
    .sort((a, b) => group(a.clip) - group(b.clip) || a.score - b.score || a.clip.file!.localeCompare(b.clip.file!)).map((s) => s.clip);
}

// ------------------------------------------------------------------ requests

async function api(params: Record<string, string>, fetchImpl: typeof fetch, timeoutMs?: number): Promise<ApiPage[]> {
  const query = new URLSearchParams({ action: 'query', format: 'json', origin: '*', ...params });
  const controller = timeoutMs ? new AbortController() : undefined;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : undefined;
  try {
    const res = await fetchImpl(`${API}?${query}`, { headers: HEADERS, signal: controller?.signal });
    if (!res.ok) throw new Error(`Wikimedia Commons answered ${res.status}`);
    const body = (await res.json()) as { error?: { info?: string }; query?: { pages?: Record<string, ApiPage> | ApiPage[] } };
    if (body.error) throw new Error(body.error.info ?? 'Wikimedia Commons could not search');
    return Object.values(body.query?.pages ?? {});
  } finally {
    if (timer) clearTimeout(timer);
  }
}

const IMAGEINFO = { prop: 'imageinfo', iiprop: 'url|user|extmetadata', iiextmetadatafilter: 'LicenseShortName|LicenseUrl|Artist' };

/** Searches Commons for recordings of exactly this word (uncached). */
export async function searchCommons(lang: string, term: string, reading: string | undefined, fetchImpl: typeof fetch = fetch): Promise<AudioClip[]> {
  const words = spellings(lang, term.trim(), reading?.trim());
  const query = searchQuery(lang, words);
  if (!query || !term.trim() || term.length > 80) return [];
  const search = (gsrsearch: string, timeout?: number) => api({ generator: 'search', gsrnamespace: '6', gsrlimit: '50', gsrsearch, ...IMAGEINFO }, fetchImpl, timeout);
  let pages: ApiPage[];
  try {
    pages = await search(query, SEARCH_TIMEOUT_MS);
  } catch {
    // Too slow or refused: title words instead, the exact match checked here.
    const codes = ISO3[lang]!;
    pages = await search(`intitle:"${term.replace(/"/g, '')}" intitle:"(${codes[0]})"`);
  }
  return pickClips(lang, words, pages);
}

/** Recordings of a word on Commons, remembered for days (`audio-cache.ts`). */
export function findCommons(lang: string, term: string, reading?: string, fetchImpl: typeof fetch = fetch): Promise<AudioClip[]> {
  return cachedOr(`commons\u0000${lang}\u0000${term}\u0000${reading ?? ''}`, () => searchCommons(lang, term, reading, fetchImpl));
}

/** Who made each file and under what licence, read from Commons in one request (at most 50 files), remembered. */
export async function commonsCredits(files: string[], fetchImpl: typeof fetch = fetch): Promise<CommonsCredit[]> {
  const names = [...new Set(files.map(commonsName))].slice(0, 50);
  if (!names.length) return [];
  return cachedOr(`credit\u0000${names.join('|')}`, async () => {
    const pages = await api({ titles: names.map((n) => `File:${n}`).join('|'), ...IMAGEINFO }, fetchImpl);
    return names.map((file) => {
      const page = pages.find((p) => commonsName(p.title) === file);
      return { file, page: commonsPageUrl(file), ...(page && page.missing === undefined ? creditOf(page) : {}) };
    });
  });
}

/** The first recording of a word, in the older shape `dict:audio` answers with. */
export async function findRecording(lang: string, term: string, fetchImpl: typeof fetch = fetch): Promise<Recording | null> {
  const clip = (await findCommons(lang, term, undefined, fetchImpl))[0];
  if (!clip) return null;
  return { url: clip.url, page: clip.page ?? '', author: clip.author ?? '', license: clip.license ?? 'see the file page', licenseUrl: clip.licenseUrl, title: clip.file ?? '' };
}
