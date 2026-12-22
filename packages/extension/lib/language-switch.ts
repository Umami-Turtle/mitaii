/**
 * LANG-12: learning several languages at once. Knowledge, cards and stats are already kept per
 * language; this is the switch of the active language:
 *
 * - "Your languages": the languages the learner has switched to before, or has cards in, plus the
 *   active one, most recent first. The toolbar popup lists them first, in its header, with what is due
 *   in each, and the `switch-language` shortcut (Alt+Shift+L) moves to the next of them.
 * - The offer: when what is on screen is in another language mitaii offers ("This looks like
 *   Spanish: switch?"), the popup offers the switch; declining it is remembered for that tab only.
 *
 * Switching changes `settings.targetLang` (the same as choosing in the popup's list), so every page
 * and content script follows through the settings they already watch. One gesture, undone the same
 * way: switch back.
 */
import { browser } from 'wxt/browser';
import { LANGUAGES, loadSettings, saveSettings } from './protocol.ts';
import type { DueCounts } from './review/badge.ts';

/** The languages switched to, most recent first. */
export const RECENT_KEY = 'languages:recent';
const MAX_RECENT = 8;

/** The languages the learner uses: the active one, then recent ones, then any with cards due or new. */
export function yourLanguages(active: string, recent: readonly string[], due: DueCounts = {}): string[] {
  const out: string[] = [];
  const add = (lang: string) => lang && !out.includes(lang) && out.push(lang);
  add(active);
  recent.forEach(add);
  for (const [lang, d] of Object.entries(due)) if (d && (d.due > 0 || d.fresh > 0)) add(lang);
  return out;
}

/** The language the shortcut moves to: the next of the learner's languages, in a fixed order, after `active`. */
export function nextLanguage(active: string, languages: readonly string[]): string | undefined {
  const order = [...new Set(languages)].sort((a, b) => LANGUAGES.findIndex((l) => l.code === a) - LANGUAGES.findIndex((l) => l.code === b) || a.localeCompare(b));
  if (order.length < 2) return undefined;
  const at = order.indexOf(active);
  return order[(at + 1) % order.length];
}

/** `lang` moved to the front of the recent list. */
export function withRecent(recent: readonly string[], lang: string): string[] {
  return [lang, ...recent.filter((l) => l !== lang)].slice(0, MAX_RECENT);
}

export async function loadRecent(): Promise<string[]> {
  try {
    const value = (await browser.storage.local.get(RECENT_KEY))[RECENT_KEY];
    return Array.isArray(value) ? value.filter((l): l is string => typeof l === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * Makes `lang` the language being learned, and remembers the one before it as one of the learner's.
 * `from` is that language when the caller knows it: a page may already have saved the new choice.
 */
export async function switchLanguage(lang: string, from?: string): Promise<string[]> {
  const { targetLang } = await loadSettings();
  const recent = withRecent(withRecent(await loadRecent(), from ?? targetLang), lang);
  await browser.storage.local.set({ [RECENT_KEY]: recent });
  if (lang !== targetLang) await saveSettings({ targetLang: lang });
  return recent;
}

/** The shortcut: the next of the learner's languages. Returns the new language, if there was one to move to. */
export async function switchToNext(due: DueCounts = {}): Promise<string | undefined> {
  const { targetLang } = await loadSettings();
  const next = nextLanguage(targetLang, yourLanguages(targetLang, await loadRecent(), due));
  if (next) await switchLanguage(next);
  return next;
}

// ------------------------------------------------------------------ the offer, per tab

const declinedKey = (tabId: number) => `languages:declined:${tabId}`;

/** Languages the learner said no to in this tab (session storage: forgotten when the browser closes). */
export async function declinedIn(tabId: number): Promise<string[]> {
  try {
    const value = (await browser.storage.session.get(declinedKey(tabId)))[declinedKey(tabId)];
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

export async function decline(tabId: number, lang: string): Promise<void> {
  const list = await declinedIn(tabId);
  if (!list.includes(lang)) await browser.storage.session.set({ [declinedKey(tabId)]: [...list, lang] }).catch(() => {});
}
