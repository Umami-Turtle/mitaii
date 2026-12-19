/**
 * W45 (DICT-20): links out to other dictionaries and to a picture search, per language, shown in the word
 * panel and on the dictionary page. The learner edits the list in Settings → Dictionaries (add, edit,
 * reorder, remove); `{word}` and `{reading}` in an address stand for the word and its reading.
 *
 * Until the learner changes anything the built-in list (`DEFAULT_LINKS`) is used, so a better default
 * reaches everyone who never edited it. The edited list is kept under `storage.local.dictionaryLinks`.
 *
 * A link opens in a new tab and does nothing else: the video is not paused for it (principle 1).
 */
import { browser } from 'wxt/browser';
import { t } from '../i18n/core.ts';

export interface LinkOut {
  id: string;
  /** Shown as the link's text; empty for the built-in picture search, which is named in the interface language. */
  name: string;
  /** Address with `{word}` and optionally `{reading}`. */
  url: string;
  /** The language whose words it looks up, or `*` for every language. */
  lang: string;
}

export const ALL_LANGUAGES = '*';

/** The built-in list: per language the dictionaries learners use most, then Wiktionary and pictures for all. */
export const DEFAULT_LINKS: readonly LinkOut[] = [
  { id: 'jisho', name: 'Jisho', url: 'https://jisho.org/search/{word}', lang: 'ja' },
  { id: 'weblio', name: 'Weblio', url: 'https://www.weblio.jp/content/{word}', lang: 'ja' },
  { id: 'mdbg', name: 'MDBG', url: 'https://www.mdbg.net/chinese/dictionary?page=worddict&wdqb={word}', lang: 'zh' },
  { id: 'zdic', name: '汉典', url: 'https://www.zdic.net/hans/{word}', lang: 'zh' },
  { id: 'duden', name: 'Duden', url: 'https://www.duden.de/suchen/dudenonline/{word}', lang: 'de' },
  { id: 'dwds', name: 'DWDS', url: 'https://www.dwds.de/wb/{word}', lang: 'de' },
  { id: 'dewiktionary', name: 'Wiktionary (Deutsch)', url: 'https://de.wiktionary.org/wiki/{word}', lang: 'de' },
  { id: 'wiktionary', name: 'Wiktionary', url: 'https://en.wiktionary.org/wiki/{word}', lang: ALL_LANGUAGES },
  { id: 'images', name: '', url: 'https://duckduckgo.com/?q={word}&iax=images&ia=images', lang: ALL_LANGUAGES },
];

const KEY = 'dictionaryLinks';

/** The name a link is shown with. */
export function linkName(link: LinkOut): string {
  return link.name.trim() || t('dictPanel.link.images');
}

/** An address the learner typed is usable: http(s), and it has `{word}` somewhere. */
export function validLinkUrl(url: string): boolean {
  const text = url.trim();
  if (!text.includes('{word}')) return false;
  try {
    const parsed = new URL(text.replaceAll('{word}', 'x').replaceAll('{reading}', 'x'));
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/** The address for a word: `{word}` and `{reading}` filled in, each made safe for an address. */
export function fillLink(url: string, word: string, reading?: string): string {
  return url.replaceAll('{word}', encodeURIComponent(word)).replaceAll('{reading}', encodeURIComponent(reading || word));
}

/** The links for a language, in the learner's order. */
export function linksFor(links: readonly LinkOut[], lang: string): LinkOut[] {
  return links.filter((l) => l.lang === lang || l.lang === ALL_LANGUAGES);
}

export async function loadLinks(): Promise<LinkOut[]> {
  try {
    const stored = (await browser.storage.local.get(KEY))[KEY] as { links?: unknown } | undefined;
    const links = Array.isArray(stored?.links) ? stored.links.filter(isLink) : undefined;
    return links ?? [...DEFAULT_LINKS];
  } catch {
    return [...DEFAULT_LINKS];
  }
}

const isLink = (v: unknown): v is LinkOut => {
  const l = v as Partial<LinkOut> | null;
  return Boolean(l) && typeof l!.id === 'string' && typeof l!.name === 'string' && typeof l!.url === 'string' && typeof l!.lang === 'string';
};

/** Saves the learner's list (from then on the built-in one is no longer used). */
export async function saveLinks(links: LinkOut[]): Promise<void> {
  await browser.storage.local.set({ [KEY]: { links } });
}

/** Goes back to the built-in list. */
export async function resetLinks(): Promise<void> {
  await browser.storage.local.remove(KEY);
}

/** Calls back with the list whenever it changes (in any page or tab). Returns a function that stops it. */
export function watchLinks(onChange: (links: LinkOut[]) => void): () => void {
  const listener = (changes: Record<string, { newValue?: unknown }>, area: string) => {
    if (area !== 'local' || !(KEY in changes)) return;
    const value = changes[KEY]!.newValue as { links?: unknown } | undefined;
    onChange(Array.isArray(value?.links) ? value.links.filter(isLink) : [...DEFAULT_LINKS]);
  };
  browser.storage.onChanged.addListener(listener);
  return () => browser.storage.onChanged.removeListener(listener);
}

/** Moves a link one place up (-1) or down (+1) among those of `visible` ids, keeping the others where they are. */
export function moveLink(links: LinkOut[], id: string, delta: -1 | 1, visible: string[] = links.map((l) => l.id)): LinkOut[] {
  const from = visible.indexOf(id);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= visible.length) return links;
  const a = links.findIndex((l) => l.id === visible[from]);
  const b = links.findIndex((l) => l.id === visible[to]);
  const out = [...links];
  [out[a], out[b]] = [out[b]!, out[a]!];
  return out;
}

/** A new link's id. */
export const newLinkId = (): string => `link-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
