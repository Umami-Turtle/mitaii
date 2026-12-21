/**
 * DICT-08 and DICT-11 (W55) in the word panel: how often the word appears in what the learner watched
 * and read ("appears 37 times in this series"), and the lines they met it in ("you heard this in
 * episode 4"), shown before the dictionary's own examples. Framework-free (the panel is drawn in a
 * content script's shadow root); the panel (W57's `word-popup.ts`) loads `loadWordUses` once per pinned
 * word and draws `wordUsesBody` as a section of its own, only when the word occurs in the library.
 */
import { h, type Child } from '../dom.ts';
import { t } from '../i18n/core.ts';
import { library } from './client.ts';
import type { UnitView, WordUses } from './service.ts';

/** The word's uses, with the page it is looked up on, so the series being watched or read counts first. */
export function loadWordUses(lang: string, key: string, url = typeof location === 'undefined' ? undefined : location.href): Promise<WordUses> {
  return library.wordUses(lang, key, { url });
}

const clock = (ms: number) => {
  const s = Math.floor(ms / 1000);
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return hh ? `${hh}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
};

/** Where the learner met the word, in words. */
export function whereText(view: Pick<UnitView, 'place'>): string {
  const p = view.place;
  const title = p.seriesTitle || p.title;
  let text: string;
  if (p.kind === 'episode' || p.kind === 'subtitles') text = p.episode != null ? t('libraryPanel.heardEpisode', { episode: p.episode, title }) : t('libraryPanel.heard', { title: p.title || title });
  else if (p.kind === 'manga') text = t('libraryPanel.readPage', { title: p.title || title, page: (p.page ?? 0) + 1 });
  else text = t('libraryPanel.read', { title: p.title || title });
  return p.atMs != null && (p.kind === 'episode' || p.kind === 'subtitles') ? `${text} · ${clock(p.atMs)}` : text;
}

/** A line with the word marked. */
export function markedText(text: string, marks: readonly [number, number][]): Child[] {
  const out: Child[] = [];
  let at = 0;
  for (const [start, end] of [...marks].sort((a, b) => a[0] - b[0])) {
    if (start < at || end > text.length) continue;
    if (start > at) out.push(text.slice(at, start));
    out.push(h('mark', undefined, text.slice(start, end)));
    at = end;
  }
  out.push(text.slice(at));
  return out;
}

/** The section's body; empty when the word is nowhere in the library. */
export function wordUsesBody(uses: WordUses | undefined, lang: string): Node[] {
  if (!uses || !uses.count.total) return [];
  const out: Node[] = [];
  const counts: string[] = [t('libraryPanel.count', { count: uses.count.total })];
  if (uses.count.series) counts.push(t('libraryPanel.series', { count: uses.count.series.count, title: uses.count.series.title }));
  out.push(h('div', 'wp-library-count', counts.join(' · ')));
  if (uses.examples.length) {
    const list = h('div', 'examples wp-library-examples');
    for (const ex of uses.examples) {
      const line = h('div', 'example', ...markedText(ex.text, ex.marks));
      line.lang = lang;
      list.append(h('div', 'wp-library-example', line, h('small', undefined, whereText(ex))));
    }
    out.push(list);
  }
  return out;
}
