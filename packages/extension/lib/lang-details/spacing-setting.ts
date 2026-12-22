/**
 * W61 (LANG-54): the word spacing setting for a page that stays open (the reader, the manga page): the
 * saved choice as soon as it is read, and every change made in Settings afterwards. Returns the way to stop.
 */
import { browser } from 'wxt/browser';
import { loadOverlayWords, normalizeOverlayWords, OVERLAY_WORDS_KEY } from '../overlay/settings.ts';
import type { SpacingMode } from './spacing.ts';

export function followWordSpacing(apply: (mode: SpacingMode) => void): () => void {
  let live = true;
  let last: SpacingMode | undefined;
  const take = (mode: SpacingMode) => {
    if (!live || mode === last) return;
    last = mode;
    apply(mode);
  };
  const onChanged = (changes: Record<string, { newValue?: unknown }>, area: string) => {
    const change = area === 'local' ? changes[OVERLAY_WORDS_KEY] : undefined;
    if (change) take(normalizeOverlayWords(change.newValue as never).wordSpacing);
  };
  browser.storage.onChanged.addListener(onChanged);
  // A change that arrives while the saved choice is still being read is newer than it.
  void loadOverlayWords().then((w) => last === undefined && take(w.wordSpacing), () => {});
  return () => {
    live = false;
    browser.storage.onChanged.removeListener(onChanged);
  };
}
