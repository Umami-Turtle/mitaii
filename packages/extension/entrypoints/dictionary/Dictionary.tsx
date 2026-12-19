/**
 * The dictionary page (W45): search the language pack and imported dictionaries by word, reading,
 * romaji, pinyin, wildcard or meaning (DICT-18), and the words looked up so far (DICT-16). Opened from
 * the toolbar popup, the settings, and the word panel's "Open in dictionary" (`?lang=ja&q=…`).
 */
import { Button } from '@ui-sdk/react/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui-sdk/react/select';
import { Tabs, TabsList, TabsPanel, TabsTab } from '@ui-sdk/react/tabs';
import { useEffect, useState } from 'react';
import { languageName } from '../../lib/i18n/format.ts';
import { useLocale, useT } from '../../lib/i18n/react.tsx';
import { LANGUAGES, loadSettings } from '../../lib/protocol.ts';
import { HistoryView } from './History.tsx';
import { SearchView } from './Search.tsx';

type View = 'search' | 'history';

const viewOf = (hash: string): View => (hash === '#history' ? 'history' : 'search');

/** A language and query the page was opened with, or that "Look up" in the history asked for. */
export interface Wanted {
  query: string;
  /** Changes each time, so the same word asked twice searches again. */
  at: number;
}

export function DictionaryPage() {
  const t = useT();
  const locale = useLocale();
  const [lang, setLang] = useState<string>();
  const [view, setView] = useState<View>(() => viewOf(location.hash));
  const [wanted, setWanted] = useState<Wanted>(() => ({ query: new URLSearchParams(location.search).get('q') ?? '', at: 0 }));

  useEffect(() => {
    const asked = new URLSearchParams(location.search).get('lang');
    void loadSettings().then((s) => setLang(asked && LANGUAGES.some((l) => l.code === asked) ? asked : s.targetLang));
  }, []);
  useEffect(() => {
    document.title = t('dictPage.documentTitle');
  }, [locale]);

  const show = (next: View) => {
    setView(next);
    history.replaceState(null, '', next === 'search' ? location.pathname + location.search : `#${next}`);
  };
  const lookUp = (wordLang: string, word: string) => {
    setLang(wordLang);
    setWanted({ query: word, at: Date.now() });
    show('search');
  };

  return (
    <div className="dictionary-page">
      <header>
        <h1>{t('dictPage.title')}</h1>
        {lang && (
          <Select value={lang} onValueChange={(value) => value && setLang(String(value))}>
            <SelectTrigger aria-label={t('dictPage.language')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {LANGUAGES.map((l) => (
                <SelectItem key={l.code} value={l.code}>
                  {languageName(l.code)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <Button className="to-settings" data-variant="ghost" render={<a href="options.html#dictionaries" />}>
          {t('dictPage.openSettings')}
        </Button>
      </header>
      <Tabs className="views" value={view} onValueChange={(v) => v && show(v as View)}>
        <TabsList aria-label={t('dictPage.views')}>
          <TabsTab value="search">{t('dictPage.tab.search')}</TabsTab>
          <TabsTab value="history">{t('dictPage.tab.history')}</TabsTab>
        </TabsList>
        <TabsPanel value="search">{lang && <SearchView key={lang} lang={lang} wanted={wanted} />}</TabsPanel>
        <TabsPanel value="history">{lang && view === 'history' && <HistoryView lang={lang} onLookUp={lookUp} />}</TabsPanel>
      </Tabs>
    </div>
  );
}
