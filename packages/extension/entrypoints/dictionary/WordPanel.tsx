/**
 * The word panel of the subtitles (lib/word-popup.ts), drawn on the dictionary page for the word the
 * learner chose: the same entries, imported dictionaries, usage chips, links out and nested lookup as
 * while watching. It lives in a shadow root, as in a page, so its stylesheet stays its own.
 */
import type { KnowledgeState, Token } from '@mitaii/engine/view';
import { useEffect, useRef } from 'react';
import { WORD_POPUP_CSS, WordPopup } from '../../lib/word-popup.ts';

/** The panel sits in the page, not over a video: the overlay's drawer rule, without the drawer's place. */
const PAGE_CSS = `
:host { display: block; }
.drawer { position: relative; display: flex; flex-direction: column; }
.drawer .popup {
  position: static !important;
  max-width: none !important;
  max-height: none !important;
  width: 100% !important;
  box-sizing: border-box;
  pointer-events: auto;
}
`;

const darkScheme = () => matchMedia('(prefers-color-scheme: dark)').matches;

export function WordPanel({ lang, token, state, onStateChange }: { lang: string; token: Token; state: KnowledgeState; onStateChange?: (key: string, state: KnowledgeState) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const popup = useRef<WordPopup | null>(null);
  const changed = useRef(onStateChange);
  changed.current = onStateChange;

  useEffect(() => {
    const el = host.current!;
    const shadow = el.shadowRoot ?? el.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = WORD_POPUP_CSS + PAGE_CSS;
    const drawer = document.createElement('div');
    drawer.className = 'drawer';
    shadow.replaceChildren(style, drawer);
    const panel = new WordPopup(lang, drawer, { avoidFace: false, onDictionaryPage: true, onStateChange: (key, s) => changed.current?.(key, s) });
    const scheme = matchMedia('(prefers-color-scheme: dark)');
    const theme = () => panel.setTheme(darkScheme() ? 'dark' : 'light');
    theme();
    scheme.addEventListener('change', theme);
    drawer.append(panel.el);
    popup.current = panel;
    return () => {
      scheme.removeEventListener('change', theme);
      panel.destroy();
      popup.current = null;
      shadow.replaceChildren();
    };
  }, [lang]);

  useEffect(() => {
    const panel = popup.current;
    const drawer = panel?.el.parentElement;
    if (!panel || !drawer) return;
    panel.show({ token, state, pinned: true, keys: '' }, drawer);
  }, [lang, token, state]);

  return <div className="word-panel" ref={host} data-word={token.lemma ?? token.text} />;
}
