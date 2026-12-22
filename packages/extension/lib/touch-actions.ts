/**
 * W70 (UX-06): the word panel's buttons after it was opened with a finger, which has no K, I, U, E or Esc.
 * The same row over a video, in the reader, in manga and on ordinary pages.
 *
 * Framework-free: it runs in video pages.
 */
import type { KnowledgeState } from '@mitaii/engine/view';
import { t } from './i18n/core.ts';
import type { PanelAction } from './word-popup.ts';

export interface WordActions {
  state: KnowledgeState;
  /** Left out for something that is not a word of the learner's (a name, a phrase without an entry). */
  mark?: (to: 'known' | 'ignored' | 'new') => void;
  /** Saves a card; `text` names the expression when it saves more than the word. */
  save?: { text?: string; run: () => void };
  close: () => void;
}

export function wordActions({ state, mark, save, close }: WordActions): PanelAction[] {
  const out: PanelAction[] = [];
  if (save) out.push({ label: save.text ? t('comfort.touch.saveExpression', { text: save.text }) : t('comfort.touch.save'), primary: true, run: save.run });
  if (mark) {
    if (state === 'known' || state === 'ignored') out.push({ label: t('comfort.touch.unknown'), run: () => mark('new') });
    if (state !== 'known') out.push({ label: t('comfort.touch.known'), run: () => mark('known') });
    if (state !== 'ignored') out.push({ label: t('comfort.touch.ignore'), run: () => mark('ignored') });
  }
  out.push({ label: t('comfort.touch.close'), run: close });
  return out;
}

/** What a tap means to the page itself: links, buttons, fields, players. Those taps are never ours. */
export function pageUsesTap(target: EventTarget | null): boolean {
  const el = target instanceof Element ? target : target instanceof Node ? target.parentElement : null;
  if (!el) return true;
  if (el.closest('a[href], button, input, textarea, select, label, summary, video, audio, canvas, [contenteditable=""], [contenteditable="true"], [onclick], [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="option"], [role="switch"], [role="checkbox"]')) return true;
  return getComputedStyle(el).cursor === 'pointer';
}
