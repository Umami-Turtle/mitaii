/**
 * W45: the word panel's line of links out (DICT-20) and its "Open in dictionary" button (DICT-18), drawn
 * framework-free like the rest of the panel. The links come from the learner's list (links.ts), loaded once
 * per popup and kept current; each opens in a new tab and nothing else happens (the video keeps playing or
 * stays paused as it was: principle 1).
 */
import { h } from '../dom.ts';
import { t } from '../i18n/core.ts';
import { openDictionary, openReport } from './history-client.ts';
import { fillLink, linkName, linksFor, type LinkOut } from './links.ts';

/** "Look up elsewhere: Jisho · Weblio · Wiktionary · Pictures", or null when the language has no links. */
export function linksLine(links: readonly LinkOut[], lang: string, word: string, reading?: string): HTMLElement | null {
  const mine = linksFor(links, lang);
  if (!mine.length || !word) return null;
  const items = mine.map((link) => {
    const a = h('a', 'link-out', linkName(link));
    a.href = fillLink(link.url, word, reading);
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.setAttribute('aria-label', t('dictPanel.linkLabel', { word, site: linkName(link) }));
    // The panel's own click handling (pinning, the video's play/pause) is not for links.
    a.addEventListener('click', (event) => event.stopPropagation());
    return a;
  });
  const list = h('span', 'links-out-list', ...items.flatMap((a, i) => (i ? [h('span', 'sep', ' · '), a] : [a])));
  return h('div', 'links-out', h('small', undefined, `${t('dictPanel.links')}: `), list);
}

/** The button that opens the word on the dictionary page, in a new tab. */
export function openInDictionaryButton(lang: string, word: string): HTMLElement {
  const b = h('button', 'text-button open-dictionary', t('dictPanel.openDictionary'));
  b.type = 'button';
  b.setAttribute('aria-label', t('dictPanel.openDictionaryLabel', { text: t('dictPanel.openDictionary'), word }));
  b.addEventListener('click', (event) => {
    event.stopPropagation();
    void openDictionary(lang, word).catch(() => {});
  });
  return b;
}

/** W75 (DICT-25): the quiet button at the panel's end that opens the report page for this entry. */
export function reportButton(lang: string, id: number, word: string): HTMLElement {
  const b = h('button', 'text-button report-mistake', t('dictPanel.report'));
  b.type = 'button';
  b.setAttribute('aria-label', t('dictPanel.openDictionaryLabel', { text: t('dictPanel.report'), word }));
  b.addEventListener('click', (event) => {
    event.stopPropagation();
    void openReport(lang, id, word).catch(() => {});
  });
  return b;
}
