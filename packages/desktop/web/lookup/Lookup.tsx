/**
 * DICT-15: what the text selected in another program means, in a small window (src-tauri/src/anywhere.rs
 * opens it). One word shows its entry at once; more text is shown to point at, with the same popup as
 * on websites. Esc closes the window.
 */
import { invoke } from '@tauri-apps/api/core';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';
import { Field, FieldLabel } from '@ui-sdk/react/field';
import { useEffect, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import { WordPanel } from '../../../extension/entrypoints/dictionary/WordPanel.tsx';
import type { PageLookup as Found } from '../../../extension/lib/dictionaries/handler.ts';
import { recordLookup } from '../../../extension/lib/dictionaries/history-client.ts';
import { PageLookup } from '../../../extension/lib/dictionaries/page-lookup.ts';
import { useT } from '../../../extension/lib/i18n/react.tsx';
import { loadRecent, yourLanguages } from '../../../extension/lib/language-switch.ts';
import { callModule } from '../../../extension/lib/modules/types.ts';
import { loadSettings } from '../../../extension/lib/protocol.ts';
import { isWhole, languageOf } from './language.ts';

interface Shown {
  text: string;
  lang: string;
  word?: Found;
}

async function find(): Promise<Shown | null> {
  const text = await invoke<string | null>('lookup_text');
  if (!text) return null;
  const { targetLang } = await loadSettings();
  const lang = languageOf(text, targetLang, yourLanguages(targetLang, await loadRecent()));
  if (text.length > 60) return { text, lang };
  const at = text.search(/[\p{L}\p{N}]/u);
  const word = at < 0 ? null : await callModule<Found | null>({ type: 'dict:lookupAt', lang, text, offset: at }).catch(() => null);
  return { text, lang, ...(word?.token.entryIds?.length && isWhole(text, word.ranges) && { word }) };
}

function Text({ text, lang }: { text: string; lang: string }) {
  const lookup = useRef<PageLookup | null>(null);
  useEffect(() => {
    const made = new PageLookup({ lang, modifier: 'Shift', alwaysOn: true });
    lookup.current = made;
    // (Esc closes an open word: the page's own listener does not hear that one.)
    return () => made.destroy();
  }, [lang, text]);
  return (
    <p className="found-text" lang={lang}>
      {text}
    </p>
  );
}

export function Lookup() {
  const t = useT();
  const [shown, setShown] = useState<Shown | null>();
  const [follow, setFollow] = useState(false);
  const [deaf, setDeaf] = useState(false);

  useEffect(() => {
    let latest = 0;
    const load = () => {
      const mine = ++latest;
      void find().then((s) => {
        if (mine !== latest) return;
        setShown(s);
        if (!s?.word) return;
        const { lemma, text, reading, itemKey } = s.word.token;
        recordLookup({ lang: s.lang, word: lemma ?? text, text, reading, key: itemKey, sentence: '', title: '', url: '' });
      }, () => mine === latest && setShown(null));
    };
    load();
    addEventListener('mitaii:lookup', load);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) void browser.tabs.getCurrent().then((tab) => browser.tabs.remove(tab!.id!));
    };
    addEventListener('keydown', onKey);
    return () => {
      removeEventListener('mitaii:lookup', load);
      removeEventListener('keydown', onKey);
    };
  }, []);

  return (
    <main className="lookup" aria-busy={shown === undefined}>
      {shown === null && <p className="muted">{t('desktop.lookup.nothing')}</p>}
      {shown?.word && <WordPanel lang={shown.lang} token={shown.word.token} state={shown.word.state} />}
      {shown && !shown.word && <Text text={shown.text} lang={shown.lang} />}
      <footer>
        <Field>
          <div className="follow">
            <FieldLabel>{t('desktop.lookup.follow')}</FieldLabel>
            <Switch
              checked={follow}
              onCheckedChange={(on) =>
                void invoke<boolean>('follow_clipboard', { on: Boolean(on) }).then((works) => {
                  setFollow(works);
                  setDeaf(Boolean(on) && !works);
                })
              }
            >
              <SwitchThumb />
            </Switch>
          </div>
        </Field>
        {deaf && <p role="alert">{t('desktop.lookup.deaf')}</p>}
      </footer>
    </main>
  );
}
