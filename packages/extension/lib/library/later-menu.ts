/**
 * W73 (DISC-06): "Watch or read later with mitaii" in the right-click menu of a page or a link, in the
 * background: puts it on the learner's list. A video open with mitaii's subtitles gives its lines too, so
 * the library can say at once how much of it the learner would understand. The page shows a short note;
 * nothing is fetched and no tab opens.
 */
import { browser, type Browser } from 'wxt/browser';
import { ensureI18n, t } from '../i18n/index.ts';
import { loadSettings } from '../protocol.ts';
import { sessionsKey, type FrameSession } from '../session-registry.ts';
import type { TrackLines } from '../session.ts';
import type { Plan } from './plans.ts';
import { savePlan } from './service.ts';

export const MENU_LATER = 'mitaii-later';

const primary = (tag: string | undefined) => tag?.toLowerCase().split(/[-_]/)[0];

/** Run in the tab: what a link is called there. */
function nameOfLink(url: string): string {
  const links = [...document.querySelectorAll<HTMLAnchorElement>('a[href]')].filter((a) => a.href === url);
  const names = links.map((a) => (a.getAttribute('title') || a.getAttribute('aria-label') || a.textContent || '').replace(/\s+/g, ' ').trim());
  // A thumbnail's link says only its length ("12:03"); the longest name is the title.
  return names.filter((n) => /\p{L}/u.test(n)).sort((a, b) => b.length - a.length)[0]?.slice(0, 200) ?? '';
}

/** Run in the tab: a note that goes by itself. */
function showNote(text: string): void {
  const note = document.createElement('div');
  note.setAttribute('role', 'status');
  note.textContent = text;
  note.style.cssText = 'all:initial;position:fixed;inset-block-end:24px;inset-inline-start:24px;z-index:2147483647;padding:10px 14px;border-radius:8px;background:#1b1d21;color:#fff;font:14px/1.4 system-ui,sans-serif;box-shadow:0 4px 18px #0006';
  document.documentElement.append(note);
  setTimeout(() => note.remove(), 4000);
}

async function run<A extends unknown[], R>(tab: number, func: (...args: A) => R, args: A): Promise<R | undefined> {
  const [result] = await browser.scripting.executeScript({ target: { tabId: tab }, func, args }).catch(() => []);
  return result?.result as R | undefined;
}

/** The lines of the video playing in the tab, when mitaii shows them in the language learned. */
async function linesIn(tab: number, lang: string): Promise<string[]> {
  const key = sessionsKey(tab);
  const frames = ((await browser.storage.session.get(key))[key] as FrameSession[] | undefined) ?? [];
  for (const frame of frames.filter((f) => f.state.subtitles)) {
    const reply = (await browser.tabs.sendMessage(tab, { type: 'track:lines' }, { frameId: frame.frameId }).catch(() => undefined)) as { ok: boolean; value: TrackLines | null } | undefined;
    if (reply?.ok && reply.value?.lines.length && primary(reply.value.lang ?? lang) === primary(lang)) return reply.value.lines;
  }
  return [];
}

export async function saveForLater(info: { linkUrl?: string; pageUrl?: string }, tab: Pick<Browser.tabs.Tab, 'id' | 'url' | 'title'> | undefined): Promise<Plan | undefined> {
  const { targetLang } = await loadSettings();
  const url = info.linkUrl ?? tab?.url ?? info.pageUrl;
  if (!url) return undefined;
  const named = info.linkUrl ? tab?.id != null && (await run(tab.id, nameOfLink, [info.linkUrl])) : tab?.title;
  const lines = !info.linkUrl && tab?.id != null ? await linesIn(tab.id, targetLang) : [];
  // A tab's title often ends with the site's name.
  const title = (named || new URL(url).hostname).replace(/^\(\d+\)\s*/, '').replace(/\s+[-|–—]\s+(YouTube|Netflix|bilibili|哔哩哔哩|Vimeo|Dailymotion)\s*$/i, '');
  const plan = await savePlan({ lang: primary(targetLang), title, url }, { lines: lines.map((text) => ({ text })) });
  if (plan && tab?.id != null) {
    await ensureI18n();
    await run(tab.id, showNote, [t('next.menu.saved')]);
  }
  return plan;
}
